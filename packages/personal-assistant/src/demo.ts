// Copyright (c) the project owner
import { FakeChannelAdapters, FakeExternalSender, FakeOwnerNotifier } from "./fakes.js";
import { PersonalAssistant, verifyRedactedAuditExport } from "./runtime.js";
import type { DailyBriefing, WakeOccurrence, WakeRecord } from "./types.js";

export interface FakeDemoResult {
  readonly conversationId: string;
  readonly inboundMessages: number;
  readonly todoId: string;
  readonly reportId: string;
  readonly approvalStatus: string;
  readonly fakeSendCalls: number;
  readonly approvalGateHeld: boolean;
  readonly duplicateEffectSuppressed: boolean;
  readonly followUpDeferredBeforeCompletion: boolean;
  readonly followUpNotifications: number;
  readonly proactiveOneShotCalls: number;
  readonly proactiveRecurringCalls: number;
  readonly quietHoursDeferred: boolean;
  readonly briefingUsesFakeMemory: boolean;
  readonly briefingIncludesOpenTask: boolean;
  readonly standingInstructionConflictDetected: boolean;
  readonly standingInstructionUseAudited: boolean;
  readonly expiredInstructionExcluded: boolean;
  readonly ownerMemoryKindsCovered: boolean;
  readonly ownerMemoryDeduplicated: boolean;
  readonly ownerMemoryProvenanceTracked: boolean;
  readonly ownerMemorySupersedeHistoryPreserved: boolean;
  readonly ownerMemoryRetrievalDeterministic: boolean;
  readonly standingInstructionMemoryLinked: boolean;
  readonly briefingUsesTypedMemory: boolean;
  readonly auditValid: boolean;
  readonly auditExportValid: boolean;
  readonly auditEvents: number;
}

/** Fake-only example: shared ingress -> approved effect -> follow-up, then proactive briefings and scoped-instruction checks. */
export async function runFakeEndToEndDemo(directory: string, nowMs: () => number = () => Date.UTC(2026, 10, 27, 12, 0, 0)): Promise<FakeDemoResult> {
  let currentMs = nowMs();
  const clock = () => currentMs;
  const assistant = new PersonalAssistant({ directory, ownerId: "fixture-owner", nowMs: clock });
  try {
    const channels = new FakeChannelAdapters(assistant);
    const external = new FakeExternalSender(nowMs);
    const notifier = new FakeOwnerNotifier();
    channels.receive({ channel: "email", messageId: "email-demo-1", text: "Prepare a short update for the synthetic vendor." });
    channels.receive({ channel: "chat", messageId: "chat-demo-1", text: "Use the same assistant state across channels." });
    const todo = assistant.createTodo({ id: "demo-vendor-update", title: "Prepare vendor update", request: "Draft a one-time update and retain a proof trail." });
    const agent = assistant.spawnTaskAgent({ id: "demo-writer", todoId: todo.id, scope: "Draft only the update; report only to main; do not send." });
    const report = assistant.reportFromAgent({
      agentId: agent.id,
      summary: "Draft reviewed locally; no real recipient was contacted.",
      evidence: [{ id: "draft-check", kind: "test_output", summary: "Fake draft fixture produced and checked." }],
    });
    const action = { kind: "owner_message", recipient: "vendor@example.test", exactWords: "The synthetic update is ready for your review." } as const;
    const approval = assistant.requestExternalAction(action, { id: "demo-send-approval" });
    const approvalGateHeld = approval.status === "pending" && external.calls.length === 0;
    if (!approvalGateHeld) throw new Error("Fake action bypassed explicit approval");
    assistant.approveAction(approval.id);
    await assistant.executeApprovedAction(approval.id, external);
    const callsAfterFirstExecution = external.calls.length;
    await assistant.executeApprovedAction(approval.id, external);
    const duplicateEffectSuppressed = callsAfterFirstExecution === 1 && external.calls.length === 1 && external.receipts.length === 1;
    if (!duplicateEffectSuppressed) throw new Error("Fake external action was not idempotent");
    const dueAtMs = currentMs + 60_000;
    assistant.scheduleFollowUp(todo.id, dueAtMs, "demo-follow-up");
    currentMs = dueAtMs;
    const early = await assistant.runDueWakes(dueAtMs, (wake, occurrence) => notifier.notify(wake.id, `Follow up on ${wake.todoId}.`, occurrence.idempotencyKey));
    const followUpDeferredBeforeCompletion = early.completed === 0 && notifier.notifications.length === 0;
    if (!followUpDeferredBeforeCompletion) throw new Error("Follow-up fired before its todo condition was true");
    const review = assistant.recordSelfReview({
      todoId: todo.id,
      asked: "Draft the exact vendor update and keep a verifiable audit.",
      done: ["The fake external sender recorded one idempotent delivery."],
      verifiedClaims: [{ claim: "The fake external sender recorded one idempotent delivery.", evidenceIds: ["send-proof"] }],
      unverified: ["No real vendor response was checked."],
      mistakes: [],
      evidence: [{ id: "send-proof", kind: "tool_receipt", summary: "One fake delivery receipt; repeated effect key did not duplicate." }],
    });
    assistant.completeTodo(todo.id, review.id);
    const followUp = await assistant.runDueWakes(dueAtMs, (wake, occurrence) => notifier.notify(wake.id, `Follow up on ${wake.todoId}.`, occurrence.idempotencyKey));

    assistant.setQuietHours({ timeZone: "UTC", startMinuteOfDay: 22 * 60, endMinuteOfDay: 7 * 60 });
    const featureTodo = assistant.createTodo({ id: "demo-round22-open-task", title: "Review the synthetic briefing fixture", request: "Remain open so the daily briefing can include it." });
    assistant.remember({
      key: "round22_briefing_preference", value: "Use concise summaries for daily briefings", category: "preference",
      source: "owner_explicit", speaker: "owner", conversationId: assistant.snapshot().conversationId, atMs: currentMs,
    });
    assistant.addOwnerMemoryEntry({
      id: "demo-memory-fact", kind: "fact", key: "fixture status", value: "Synthetic build is green", confidence: 0.9,
      provenance: { source: "fake_fixture", recordedAtMs: currentMs, reference: "demo-fixture-23" },
    });
    const duplicateMemory = assistant.addOwnerMemoryEntry({
      id: "demo-memory-fact-duplicate", kind: "fact", key: "Fixture Status", value: "synthetic build is green", confidence: 0.8,
      provenance: { source: "fake_fixture", recordedAtMs: currentMs, reference: "demo-duplicate-23" },
    });
    assistant.addOwnerMemoryEntry({
      id: "demo-memory-preference-old", kind: "preference", key: "briefing verbosity", value: "Short notes", confidence: 0.8,
      provenance: { source: "fake_fixture", recordedAtMs: currentMs },
    });
    assistant.addOwnerMemoryEntry({
      id: "demo-memory-preference-current", kind: "preference", key: "briefing verbosity", value: "Detailed notes", confidence: 0.95,
      provenance: { source: "owner_explicit", recordedAtMs: currentMs },
    });
    assistant.addOwnerMemoryEntry({
      id: "demo-memory-commitment", kind: "commitment", key: "fixture review", value: "Review the local digest", confidence: 0.9,
      provenance: { source: "fake_fixture", recordedAtMs: currentMs },
    });
    const memorySnapshot = assistant.snapshot();
    const ownerMemoryKindsCovered = (["fact", "preference", "commitment"] as const).every(kind => memorySnapshot.ownerMemory.some(entry => entry.kind === kind));
    const ownerMemoryDeduplicated = duplicateMemory.deduplicated && duplicateMemory.entry.id === "demo-memory-fact";
    const factProvenance = memorySnapshot.ownerMemory.find(entry => entry.id === "demo-memory-fact")?.provenance;
    const ownerMemoryProvenanceTracked = factProvenance?.source === "fake_fixture" && factProvenance.reference === "demo-fixture-23" && factProvenance.date === new Date(currentMs).toISOString();
    const ownerMemorySupersedeHistoryPreserved = memorySnapshot.ownerMemory.some(entry => entry.id === "demo-memory-preference-old" && entry.status === "superseded" && entry.supersededById === "demo-memory-preference-current");
    const retrievalOptions = { atMs: currentMs, limit: 20 } as const;
    const retrievalOne = assistant.retrieveOwnerMemory("Synthetic build status", retrievalOptions);
    const retrievalTwo = assistant.retrieveOwnerMemory("Synthetic build status", retrievalOptions);
    const ownerMemoryRetrievalDeterministic = JSON.stringify(retrievalOne.matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms }))) ===
      JSON.stringify(retrievalTwo.matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms })));
    const ruleExpiry = currentMs + 24 * 60 * 60_000;
    assistant.addStandingInstruction({ id: "demo-owner-briefing-style", key: "briefing.style", value: "concise", scope: { kind: "owner" }, expiresAtMs: ruleExpiry }, currentMs);
    assistant.addStandingInstruction({ id: "demo-task-briefing-style", key: "briefing.style", value: "detailed", scope: { kind: "todo", todoId: featureTodo.id }, expiresAtMs: ruleExpiry }, currentMs);
    assistant.addStandingInstruction({ id: "demo-expiring-format", key: "briefing.format", value: "markdown", scope: { kind: "channel", channel: "message" }, expiresAtMs: currentMs + 60_000 }, currentMs);
    const instructionSnapshot = assistant.snapshot();
    const standingInstructionMemoryLinked = instructionSnapshot.standingInstructions.some(instruction =>
      instruction.memoryEntryId !== undefined && instructionSnapshot.ownerMemory.some(entry => entry.id === instruction.memoryEntryId && entry.standingInstructionId === instruction.id),
    );
    const standingUse = assistant.useStandingInstructions({ context: { todoId: featureTodo.id, channel: "chat" }, atMs: currentMs });
    const standingInstructionConflictDetected = standingUse.status === "conflict" && standingUse.conflicts.some(conflict => conflict.key === "briefing.style" && conflict.rules.length === 2);
    const standingInstructionUseAudited = assistant.snapshot().audit.find(event => event.seq === standingUse.auditSeq)?.type === "standing_instruction.used";

    let proactiveOneShotCalls = 0;
    let proactiveRecurringCalls = 0;
    let briefingUsesFakeMemory = false;
    let briefingIncludesOpenTask = false;
    let briefingUsesTypedMemory = false;
    const deliverBriefing = (wake: WakeRecord, occurrence: WakeOccurrence, briefing?: DailyBriefing) => {
      if (wake.kind === "once") proactiveOneShotCalls += 1;
      if (wake.kind === "interval") proactiveRecurringCalls += 1;
      briefingUsesFakeMemory ||= briefing?.memoryHighlights.some(item => item.value === "Use concise summaries for daily briefings") ?? false;
      briefingIncludesOpenTask ||= briefing?.openTasks.some(task => task.id === featureTodo.id) ?? false;
      briefingUsesTypedMemory ||= briefing?.memoryHighlights.some(item => item.entryId.startsWith("legacy-memory-") && item.kind === "preference" && item.source === "owner_explicit" && item.date === new Date(dueAtMs).toISOString() && Number.isSafeInteger(item.score) && item.score > 0) ?? false;
      return { wakeId: wake.id, dueAtMs: occurrence.dueAtMs, briefing: briefing?.text ?? null };
    };
    assistant.scheduleDailyBriefing({ id: "demo-round22-once", kind: "once", dueAtMs: currentMs });
    assistant.scheduleDailyBriefing({ id: "demo-round22-recurring", kind: "interval", dueAtMs: currentMs, intervalMs: 60_000 });
    const firstProactive = await assistant.runDueProactiveWakes(currentMs, deliverBriefing);
    if (firstProactive.completed !== 2) throw new Error("Fake proactive one-shot or recurring wake did not complete");
    currentMs += 60_000;
    const recurringProactive = await assistant.runDueProactiveWakes(currentMs, deliverBriefing);
    if (recurringProactive.completed !== 1) throw new Error("Fake recurring proactive wake did not repeat");
    const expiryUse = assistant.useStandingInstructions({ context: { todoId: featureTodo.id, channel: "message" }, atMs: currentMs });
    const expiredInstructionExcluded = !expiryUse.instructions.some(instruction => instruction.id === "demo-expiring-format");
    if (!assistant.cancelWake("demo-round22-recurring")) throw new Error("Fake recurring wake could not be stopped after its assertions");

    const quietDate = new Date(currentMs);
    const quietCandidate = Date.UTC(quietDate.getUTCFullYear(), quietDate.getUTCMonth(), quietDate.getUTCDate(), 22, 30);
    const quietDue = quietCandidate > currentMs ? quietCandidate : quietCandidate + 24 * 60 * 60_000;
    const quietResume = quietDue + 8 * 60 * 60_000 + 30 * 60_000;
    assistant.scheduleDailyBriefing({ id: "demo-round22-quiet-once", kind: "once", dueAtMs: quietDue });
    currentMs = quietDue;
    const quietRun = await assistant.runDueProactiveWakes(quietDue, deliverBriefing);
    const deferredWake = assistant.snapshot().wakes.find(wake => wake.id === "demo-round22-quiet-once");
    const quietDeferred = quietRun.attempted === 0 && quietRun.completed === 0 && deferredWake?.nextAtMs === quietResume;
    currentMs = quietResume;
    const resumedProactive = await assistant.runDueProactiveWakes(quietResume, deliverBriefing);
    const quietHoursDeferred = quietDeferred && resumedProactive.completed === 1 && assistant.snapshot().wakes.find(wake => wake.id === "demo-round22-quiet-once")?.status === "completed";
    if (!briefingUsesFakeMemory || !briefingUsesTypedMemory || !briefingIncludesOpenTask || !standingInstructionConflictDetected || !standingInstructionUseAudited || !expiredInstructionExcluded || !standingInstructionMemoryLinked || !quietHoursDeferred ||
        !ownerMemoryKindsCovered || !ownerMemoryDeduplicated || !ownerMemoryProvenanceTracked || !ownerMemorySupersedeHistoryPreserved || !ownerMemoryRetrievalDeterministic) {
      throw new Error("Round 23 fake owner-memory, proactive briefing, or standing-instruction checks did not pass");
    }

    const audit = assistant.verifyAudit();
    const auditExportValid = verifyRedactedAuditExport(assistant.exportAudit()).valid;
    const snapshot = assistant.snapshot();
    if (!audit.valid || !auditExportValid || followUp.completed !== 1) throw new Error("Fake end-to-end audit or follow-up verification failed");
    return Object.freeze({
      conversationId: snapshot.conversationId,
      inboundMessages: snapshot.messages.filter(message => message.role === "owner").length,
      todoId: todo.id,
      reportId: report.id,
      approvalStatus: assistant.snapshot().approvals.find(item => item.id === approval.id)?.status ?? "missing",
      fakeSendCalls: external.calls.length,
      approvalGateHeld,
      duplicateEffectSuppressed,
      followUpDeferredBeforeCompletion,
      followUpNotifications: notifier.notifications.length,
      proactiveOneShotCalls,
      proactiveRecurringCalls,
      quietHoursDeferred,
      briefingUsesFakeMemory,
      briefingIncludesOpenTask,
      standingInstructionConflictDetected,
      standingInstructionUseAudited,
      expiredInstructionExcluded,
      ownerMemoryKindsCovered,
      ownerMemoryDeduplicated,
      ownerMemoryProvenanceTracked,
      ownerMemorySupersedeHistoryPreserved,
      ownerMemoryRetrievalDeterministic,
      standingInstructionMemoryLinked,
      briefingUsesTypedMemory,
      auditValid: audit.valid,
      auditExportValid,
      auditEvents: audit.eventCount,
    });
  } finally { assistant.close(); }
}
