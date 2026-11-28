import { appendFileSync, readFileSync, rmSync, statSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeChannelAdapters, FakeEventSource, FakeExternalSender, FakeOwnerNotifier, PersonalAssistant, nextCronTime, runFakeEndToEndDemo, verifyRedactedAuditExport } from "../src/index.js";

const directories: string[] = [];
function tempDir() { const path = mkdtempSync(join(tmpdir(), "oi-round18-")); directories.push(path); return path; }
afterEach(() => { for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true }); });

function create(path: string, clock: { value: number }, ownerId = "fixture-owner") {
  return new PersonalAssistant({ directory: path, ownerId, nowMs: () => clock.value, approvalTtlMs: 60_000 });
}

describe("shared owner assistant state and parent-only task agents", () => {
  it("routes fake chat and email adapters into one persistent main transcript", async () => {
    const dir = tempDir(); const clock = { value: 1_000 };
    const assistant = create(dir, clock);
    const channels = new FakeChannelAdapters(assistant);
    const email = channels.receive({ channel: "email", messageId: "mail-1", text: "Please prepare a note." });
    const chat = channels.receive({ channel: "chat", messageId: "chat-1", text: "Use the same context." });
    const sameIdChat = channels.receive({ channel: "chat", messageId: "mail-1", text: "Same ID, separate channel." });
    expect(email.assistantId).toBe("main");
    expect(chat.assistantId).toBe("main");
    expect(email.conversationId).toBe(chat.conversationId);
    expect(sameIdChat.conversationId).toBe(email.conversationId);
    expect(channels.receive({ channel: "chat", messageId: "chat-1", text: "duplicate" }).text).toBe("Use the same context.");
    await expect(channels.replyTo("mail-1", "Ambiguous without a channel.")).rejects.toThrow(/Ambiguous/);
    await channels.replyTo("mail-1", "I will prepare a draft.", "email");
    await channels.replyTo("mail-1", "Shared state confirmed.", "chat");
    expect(channels.deliveries).toEqual([
      { channel: "email", route: "fake:email:mail-1", text: "I will prepare a draft." },
      { channel: "chat", route: "fake:chat:mail-1", text: "Shared state confirmed." },
    ]);
    const count = assistant.snapshot().messages.length;
    assistant.close();

    const recovered = create(dir, clock);
    expect(recovered.snapshot()).toMatchObject({ assistantId: "main", conversationId: email.conversationId });
    expect(recovered.snapshot().messages).toHaveLength(count);
    expect(recovered.snapshot().messages.map(message => message.channel)).toEqual(["email", "chat", "chat", "email", "chat"]);
    expect(statSync(recovered.auditFilePath).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(() => create(dir, clock)).toThrow(/already open/);
    recovered.close();
  });

  it("enforces the parent-only spawn tree and evidence-backed self-review before completion", () => {
    const dir = tempDir();
    const assistant = create(dir, { value: 2_000 });
    const todo = assistant.createTodo({ id: "task-1", title: "Prepare report", request: "Prepare and verify a fixture report." });
    const child = assistant.spawnTaskAgent({ id: "child-1", todoId: todo.id, scope: "Read fixtures; report only to main." });
    expect(child).toMatchObject({ parentId: "main", canSpawnAgents: false, reportRecipient: "main" });
    expect(assistant.canAgentSpawn(child.id)).toBe(false);
    expect(() => assistant.spawnTaskAgent({ id: "grandchild", todoId: todo.id, scope: "nested", parentAgentId: child.id })).toThrow(/only be spawned by the parent/);
    expect(() => assistant.completeTodo(todo.id, "review-missing")).toThrow(/self-review/);
    expect(() => assistant.recordSelfReview({ todoId: todo.id, asked: "Prepare report", done: ["Unsupported result"], verifiedClaims: [{ claim: "Unsupported result", evidenceIds: [] }], evidence: [{ id: "evidence-1", kind: "test_output", summary: "fixture" }] })).toThrow(/cite existing evidence/);
    const report = assistant.reportFromAgent({ agentId: child.id, summary: "Fixture report ready.", evidence: [{ id: "report-proof", kind: "test_output", summary: "Local fixture output." }] });
    expect(report.recipient).toBe("main");
    expect(() => assistant.completeTodo(todo.id, "review-missing")).toThrow(/self-review/);
    const review = assistant.recordSelfReview({
      todoId: todo.id, asked: "Prepare and verify a fixture report.",
      done: ["The report fixture was produced and checked."],
      verifiedClaims: [{ claim: "The report fixture was produced and checked.", evidenceIds: ["review-proof"] }],
      unverified: ["No live source was contacted."], mistakes: [],
      evidence: [{ id: "review-proof", kind: "command_output", summary: "Fixture report assertions passed." }],
    });
    expect(assistant.completeTodo(todo.id, review.id).state).toBe("done");
    const roundReview = assistant.recordRoundReview({ roundId: "round-18", asked: "Review the completed round.", done: ["All local checks remain source-reviewed."], verifiedClaims: [{ claim: "All local checks remain source-reviewed.", evidenceIds: ["round-proof"] }], evidence: [{ id: "round-proof", kind: "command_output", summary: "Source review evidence recorded." }] });
    expect(roundReview.roundId).toBe("round-18");
    assistant.close();
    const reopened = create(dir, { value: 2_000 });
    expect(reopened.snapshot().todos[0]?.selfReview?.verifiedClaims[0]?.evidenceIds).toEqual(["review-proof"]);
    expect(reopened.snapshot().roundReviews[0]?.roundId).toBe("round-18");
    expect(reopened.pendingWork().activeAgentIds).toEqual([]);
    reopened.close();
  });
});

describe("private attributed memory", () => {
  it("searches natural questions locally and replays confidence decay with provenance", () => {
    const dir = tempDir(); const clock = { value: 0 };
    const assistant = create(dir, clock);
    const saved = assistant.remember({ key: "morning_drink", value: "I prefer mint tea", category: "preference", source: "owner_explicit", confidence: 0.8, halfLifeDays: 10, speaker: "owner", conversationId: assistant.snapshot().conversationId, excerpt: "I prefer mint tea." });
    const found = assistant.searchMemory("What tea do I prefer?");
    expect(found[0]).toMatchObject({ memory: { fact: { value: "I prefer mint tea", confidence: 0.8, source: "owner_explicit" } }, speaker: "owner" });
    expect(saved.id).toMatch(/^memory-/);
    clock.value = 20 * 24 * 60 * 60_000;
    const decay = assistant.decayMemory();
    expect(decay.decayedCount).toBe(1);
    expect(assistant.searchMemory("mint tea")[0]?.memory.effectiveConfidence).toBeCloseTo(0.2, 3);
    assistant.close();

    const reopened = create(dir, clock);
    expect(reopened.searchMemory("What is my preferred tea?")[0]).toMatchObject({ memory: { fact: { value: "I prefer mint tea", provenance: { speaker: "owner", conversationId: "owner:fixture-owner:main" } }, effectiveConfidence: 0.2 } });
    reopened.close();
  });
});

describe("typed owner memory, history and deterministic retrieval", () => {
  it("records provenance, deduplicates normalized entries, supersedes with history, and replays stable scores", () => {
    const dir = tempDir();
    const createdAt = Date.UTC(2026, 10, 27, 12, 0);
    const clock = { value: createdAt };
    const assistant = create(dir, clock);
    const fact = assistant.addOwnerMemoryEntry({
      id: "memory-mint-tea", kind: "fact", key: "Morning Drink", value: "Mint tea", confidence: 0.9,
      provenance: { source: "owner_explicit", recordedAtMs: createdAt, reference: "fake-conversation-1" },
    });
    expect(fact).toMatchObject({ deduplicated: false, entry: { kind: "fact", provenance: { source: "owner_explicit", date: "2026-11-27T12:00:00.000Z" } } });
    const duplicate = assistant.addOwnerMemoryEntry({
      id: "memory-mint-tea-duplicate", kind: "fact", key: "morning drink", value: "mint tea", confidence: 0.7,
      provenance: { source: "conversation_inferred", recordedAtMs: createdAt + 1_000, reference: "fake-conversation-2" },
    });
    expect(duplicate).toMatchObject({ deduplicated: true, entry: { id: "memory-mint-tea" }, supersededIds: [] });

    assistant.addOwnerMemoryEntry({
      id: "memory-briefing-short", kind: "preference", key: "Briefing tone", value: "Short summaries", confidence: 0.8,
      provenance: { source: "owner_explicit", recordedAtMs: createdAt },
    });
    clock.value = createdAt + 24 * 60 * 60_000;
    const replacement = assistant.addOwnerMemoryEntry({
      id: "memory-briefing-detailed", kind: "preference", key: "briefing tone", value: "Detailed summaries", confidence: 0.95,
      provenance: { source: "user_correction", recordedAtMs: clock.value },
    });
    expect(replacement.supersededIds).toEqual(["memory-briefing-short"]);
    assistant.addOwnerMemoryEntry({
      id: "memory-owner-commitment", kind: "commitment", key: "review_fixture", value: "Review the local digest",
      provenance: { source: "fake_fixture", recordedAtMs: clock.value },
    });

    const current = assistant.retrieveOwnerMemory("Briefing tone", { atMs: clock.value, limit: 10 });
    const currentShape = current.matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms }));
    expect(current.matches[0]?.entry.id).toBe("memory-briefing-detailed");
    expect(current.matches.some(match => match.entry.id === "memory-briefing-short")).toBe(false);
    expect(current.matches.find(match => match.entry.id === "memory-briefing-detailed")?.score).toBe(7_065);
    expect(current.matches.find(match => match.entry.id === "memory-briefing-detailed")?.matchedTerms).toEqual(["briefing", "tone"]);
    const repeated = assistant.retrieveOwnerMemory("Briefing tone", { atMs: clock.value, limit: 10 });
    expect(repeated.matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms }))).toEqual(currentShape);
    const history = assistant.retrieveOwnerMemory("Briefing tone", { atMs: clock.value, limit: 10, includeSuperseded: true });
    expect(history.matches.some(match => match.entry.id === "memory-briefing-short" && match.entry.status === "superseded")).toBe(true);
    expect(assistant.snapshot().ownerMemory.find(entry => entry.id === "memory-briefing-short")).toMatchObject({ status: "superseded", supersededById: "memory-briefing-detailed" });
    expect(assistant.revokeOwnerMemoryEntry("memory-owner-commitment")).toBe(true);
    expect(assistant.revokeOwnerMemoryEntry("memory-owner-commitment")).toBe(false);
    expect(assistant.snapshot().ownerMemory.find(entry => entry.id === "memory-owner-commitment")?.status).toBe("revoked");
    expect(assistant.retrieveOwnerMemory("Review the local digest", { atMs: clock.value }).matches.some(match => match.entry.id === "memory-owner-commitment")).toBe(false);
    const expectedAfterRevocation = assistant.retrieveOwnerMemory("Briefing tone", { atMs: clock.value, limit: 10 }).matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms }));
    expect(assistant.snapshot().ownerMemory.find(entry => entry.id === "memory-mint-tea")?.provenance).toMatchObject({ source: "owner_explicit", date: "2026-11-27T12:00:00.000Z" });
    expect(assistant.snapshot().ownerMemory).toHaveLength(4);
    const exported = assistant.exportAudit();
    expect(exported).not.toContain("Mint tea");
    expect(exported).not.toContain("Detailed summaries");
    expect(exported).not.toContain("memory-briefing-short");
    expect(exported).not.toContain("memory-briefing-detailed");
    expect(verifyRedactedAuditExport(exported).valid).toBe(true);
    assistant.close();

    const reopened = create(dir, clock);
    expect(reopened.snapshot().ownerMemory.find(entry => entry.id === "memory-briefing-short")).toMatchObject({ status: "superseded", supersededById: "memory-briefing-detailed" });
    expect(reopened.snapshot().ownerMemory.find(entry => entry.id === "memory-owner-commitment")?.status).toBe("revoked");
    const afterReplay = reopened.retrieveOwnerMemory("Briefing tone", { atMs: clock.value, limit: 10 });
    expect(afterReplay.matches.map(match => ({ id: match.entry.id, score: match.score, matchedTerms: match.matchedTerms }))).toEqual(expectedAfterRevocation);
    expect(reopened.verifyAudit().valid).toBe(true);
    reopened.close();
  });
});

describe("durable wakes, fake event watchers and crash replay", () => {
  it("runs one-shot, interval and cron wakes without duplicating completed occurrences", async () => {
    const dir = tempDir(); const clock = { value: 10_000 };
    const assistant = create(dir, clock);
    const once = assistant.scheduleWake({ id: "once", kind: "once", dueAtMs: 10_000 });
    expect(once.nextAtMs).toBe(10_000);
    assistant.scheduleWake({ id: "interval", kind: "interval", dueAtMs: 10_000, intervalMs: 60_000 });
    expect(nextCronTime("*/5 * * * *", Date.UTC(2026, 10, 27, 12, 0, 0))).toBe(Date.UTC(2026, 10, 27, 12, 5, 0));
    assistant.scheduleWake({ id: "cron", kind: "cron", cron: "*/5 * * * *" }, Date.UTC(2026, 10, 27, 12, 0, 0));
    const seen: string[] = [];
    const first = await assistant.runDueWakes(clock.value, (_wake, occurrence) => { seen.push(occurrence.idempotencyKey); return { ok: true }; });
    expect(first.completed).toBe(2);
    expect(seen).toEqual(["wake:once:10000", "wake:interval:10000"]);
    expect(assistant.snapshot().wakes.find(wake => wake.id === "once")?.status).toBe("completed");
    expect(assistant.snapshot().wakes.find(wake => wake.id === "interval")?.nextAtMs).toBe(70_000);
    clock.value = 70_000;
    expect((await assistant.runDueWakes(clock.value, (_wake, occurrence) => { seen.push(occurrence.idempotencyKey); })).completed).toBe(1);
    expect(seen).toContain("wake:interval:70000");
    assistant.close();
  });

  it("finishes an interval at the representable date boundary before its handler can be replayed", async () => {
    const dir = tempDir(); const clock = { value: 8_640_000_000_000_000 };
    const assistant = create(dir, clock);
    assistant.scheduleWake({ id: "last-interval", kind: "interval", dueAtMs: clock.value, intervalMs: 60_000 });
    let calls = 0;
    const result = await assistant.runDueWakes(clock.value, () => { calls += 1; return "finished"; });
    expect(result.completed).toBe(1);
    expect(calls).toBe(1);
    expect(assistant.snapshot().wakes.find(wake => wake.id === "last-interval")?.status).toBe("completed");
    assistant.close();
  });

  it("fires a fake event watcher once and reconciles its durable wake after restart", async () => {
    const dir = tempDir(); const clock = { value: 5_000 };
    const assistant = create(dir, clock);
    const todo = assistant.createTodo({ id: "watched-task", title: "Watch fixture", request: "Respond to a fake event." });
    const source = new FakeEventSource(assistant);
    source.publish({ id: "event-before-watcher", name: "fixture.updated", payload: { status: "ready" } });
    assistant.registerWatcher({ id: "watcher-1", eventName: "fixture.updated", todoId: todo.id, fieldEquals: { field: "status", value: "ready" } });
    expect(assistant.snapshot().wakes).toHaveLength(0);
    expect(source.publish({ id: "event-wrong", name: "fixture.updated", payload: { status: "pending" } }).matchedWatchers).toBe(0);
    const matched = source.publish({ id: "event-ready", name: "fixture.updated", payload: { status: "ready" } });
    expect(matched.matchedWatchers).toBe(1);
    expect(source.publish({ id: "event-ready", name: "fixture.updated", payload: { status: "ready" } }).duplicate).toBe(true);
    const wakeId = assistant.snapshot().wakes.find(wake => wake.eventId === "event-ready")?.id;
    expect(wakeId).toMatch(/^watch-/);
    assistant.close();
    const reopened = create(dir, clock);
    expect(reopened.snapshot().wakes.filter(wake => wake.eventId === "event-ready")).toHaveLength(1);
    const handled: string[] = [];
    expect((await reopened.runDueWakes(clock.value, (_wake, occurrence) => { handled.push(occurrence.idempotencyKey); return "processed"; })).completed).toBe(1);
    expect(handled).toHaveLength(1);
    reopened.close();
  });

  it("replays a claimed wake and retries it with the same idempotency key", async () => {
    const dir = tempDir(); const clock = { value: 20_000 };
    const first = create(dir, clock);
    first.scheduleWake({ id: "recoverable", kind: "once", dueAtMs: clock.value });
    const failed = await first.runDueWakes(clock.value, () => { throw new Error("temporary fake failure"); });
    expect(failed.failures).toHaveLength(1);
    const pendingKey = first.pendingWork().pendingWakeKeys[0];
    expect(pendingKey).toBe("wake:recoverable:20000");
    first.close();
    const recovered = create(dir, clock);
    expect(recovered.pendingWork().pendingWakeKeys).toEqual([pendingKey]);
    const keys: string[] = [];
    expect((await recovered.runDueWakes(clock.value, (_wake, occurrence) => { keys.push(occurrence.idempotencyKey); return { resumed: true }; })).completed).toBe(1);
    expect(keys).toEqual([pendingKey]);
    expect((await recovered.runDueWakes(clock.value, (_wake, occurrence) => { keys.push(occurrence.idempotencyKey); })).attempted).toBe(0);
    expect(keys).toHaveLength(1);
    recovered.close();
  });

  it("holds a follow-up until its todo condition is verifiably true", async () => {
    const dir = tempDir(); const clock = { value: 30_000 };
    const assistant = create(dir, clock);
    const todo = assistant.createTodo({ id: "follow-task", title: "Follow up", request: "Complete then follow up." });
    const agent = assistant.spawnTaskAgent({ id: "follow-agent", todoId: todo.id, scope: "Report only." });
    assistant.reportFromAgent({ agentId: agent.id, summary: "Done.", evidence: [{ id: "report-e", kind: "test_output", summary: "Fake result." }] });
    assistant.scheduleFollowUp(todo.id, 90_000, "follow-up-once");
    clock.value = 90_000;
    expect((await assistant.runDueWakes(clock.value, () => "must not run")).completed).toBe(0);
    const review = assistant.recordSelfReview({ todoId: todo.id, asked: "Complete then follow up.", done: ["The fake task finished."], verifiedClaims: [{ claim: "The fake task finished.", evidenceIds: ["proof"] }], evidence: [{ id: "proof", kind: "tool_receipt", summary: "Fake task receipt." }] });
    assistant.completeTodo(todo.id, review.id);
    const notifier = new FakeOwnerNotifier();
    const delivery = await assistant.runDueWakes(clock.value, (wake, occurrence) => notifier.notify(wake.id, "Task follow-up is due.", occurrence.idempotencyKey));
    expect(delivery.completed).toBe(1);
    expect(notifier.notifications).toHaveLength(1);
    expect((await assistant.runDueWakes(clock.value, (wake, occurrence) => notifier.notify(wake.id, "Task follow-up is due.", occurrence.idempotencyKey))).attempted).toBe(0);
    assistant.close();
  });
});

describe("proactive wakes, owner quiet hours and local daily briefings", () => {
  it("requires an IANA timezone, applies half-open quiet-hour boundaries, defers and replays a one-shot briefing", async () => {
    const dir = tempDir();
    const clock = { value: Date.UTC(2026, 10, 27, 12, 0) };
    const assistant = create(dir, clock);
    const quietHours = { timeZone: "UTC", startMinuteOfDay: 22 * 60, endMinuteOfDay: 7 * 60 } as const;
    expect(assistant.setQuietHours(quietHours)).toEqual(quietHours);
    expect(assistant.isQuietHours(Date.UTC(2026, 10, 27, 21, 59))).toBe(false);
    expect(assistant.isQuietHours(Date.UTC(2026, 10, 27, 22, 0))).toBe(true);
    expect(assistant.isQuietHours(Date.UTC(2026, 10, 28, 6, 59))).toBe(true);
    expect(assistant.isQuietHours(Date.UTC(2026, 10, 28, 7, 0))).toBe(false);
    expect(() => assistant.setQuietHours({ timeZone: "+05:00", startMinuteOfDay: 1, endMinuteOfDay: 2 })).toThrow(/IANA timezone/);
    expect(() => assistant.setQuietHours({ startMinuteOfDay: 22 * 60, endMinuteOfDay: 7 * 60 } as never)).toThrow();
    expect(() => assistant.setQuietHours({ timeZone: "UTC", startMinuteOfDay: 7 * 60, endMinuteOfDay: 7 * 60 })).toThrow(/distinct integers/);

    assistant.remember({ key: "morning_drink", value: "mint tea", category: "preference", speaker: "owner", conversationId: assistant.snapshot().conversationId });
    const instruction = assistant.addStandingInstruction({ id: "briefing-owner-rule", key: "briefing.style", value: "Short bullets", scope: { kind: "owner" } });
    assistant.createTodo({ id: "briefing-task", title: "Review the local fixture", request: "Keep this open for the fake daily briefing." });
    const quietDue = Date.UTC(2026, 10, 27, 22, 30);
    const wake = assistant.scheduleDailyBriefing({ id: "briefing-once", kind: "once", dueAtMs: quietDue });
    expect(wake).toMatchObject({ purpose: "proactive", action: "daily_briefing", kind: "once" });
    expect(assistant.generateDailyBriefing(quietDue)).toMatchObject({ insideQuietHours: true, deliveryAllowed: false, quietHoursConfigured: true });

    clock.value = quietDue;
    const first = await assistant.runDueProactiveWakes(quietDue, () => "must be deferred");
    const resumeAt = Date.UTC(2026, 10, 28, 7, 0);
    expect(first).toMatchObject({ attempted: 0, completed: 0, failures: [] });
    expect(assistant.snapshot().wakes.find(item => item.id === wake.id)?.nextAtMs).toBe(resumeAt);
    expect(assistant.snapshot().audit.some(item => item.type === "wake.quiet_hours_deferred")).toBe(true);
    assistant.close();

    clock.value = resumeAt;
    const recovered = create(dir, clock);
    expect(recovered.snapshot().quietHours).toEqual(quietHours);
    expect(recovered.snapshot().wakes.find(item => item.id === wake.id)?.nextAtMs).toBe(resumeAt);
    const delivered: string[] = [];
    const second = await recovered.runDueProactiveWakes(resumeAt, (_scheduled, occurrence, briefing) => {
      expect(briefing).toMatchObject({
        generatedAtMs: occurrence.dueAtMs, insideQuietHours: false, deliveryAllowed: true, standingInstructionStatus: "ready",
        standingInstructions: [expect.objectContaining({ id: instruction.id, memoryEntryId: expect.any(String) })], standingInstructionConflicts: [],
      });
      expect(briefing?.memoryHighlights.some(item => item.value === "mint tea")).toBe(true);
      expect(briefing?.memoryHighlights.some(item => item.entryId.startsWith("legacy-memory-") && item.kind === "preference" && item.source === "owner_explicit" && item.date === new Date(Date.UTC(2026, 10, 27, 12, 0)).toISOString() && item.score > 0)).toBe(true);
      expect(briefing?.openTasks.some(task => task.id === "briefing-task" && task.title === "Review the local fixture")).toBe(true);
      delivered.push(briefing?.text ?? "");
      return briefing;
    });
    expect(second.completed).toBe(1);
    expect(delivered[0]).toContain("mint tea");
    expect(delivered[0]).toContain("Review the local fixture");
    expect((await recovered.runDueProactiveWakes(resumeAt, () => "duplicate")).attempted).toBe(0);
    const exported = recovered.exportAudit();
    expect(exported).not.toContain("mint tea");
    expect(exported).not.toContain("Review the local fixture");
    expect(verifyRedactedAuditExport(exported).valid).toBe(true);
    recovered.close();
  });

  it("runs recurring daily-briefing wakes deterministically against the injected clock", async () => {
    const clock = { value: Date.UTC(2026, 10, 27, 12, 0) };
    const assistant = create(tempDir(), clock);
    assistant.setQuietHours({ timeZone: "UTC", startMinuteOfDay: 22 * 60, endMinuteOfDay: 7 * 60 });
    assistant.scheduleDailyBriefing({ id: "briefing-repeat", kind: "interval", dueAtMs: clock.value, intervalMs: 60_000 });
    const generatedAt: number[] = [];
    for (const atMs of [clock.value, clock.value + 60_000]) {
      clock.value = atMs;
      const result = await assistant.runDueProactiveWakes(atMs, (_wake, occurrence, briefing) => {
        generatedAt.push(briefing?.generatedAtMs ?? -1);
        expect(briefing?.generatedAtMs).toBe(occurrence.dueAtMs);
        return briefing;
      });
      expect(result).toMatchObject({ attempted: 1, completed: 1, failures: [] });
    }
    expect(generatedAt).toEqual([Date.UTC(2026, 10, 27, 12, 0), Date.UTC(2026, 10, 27, 12, 1)]);
    expect(assistant.snapshot().wakes.find(item => item.id === "briefing-repeat")?.nextAtMs).toBe(Date.UTC(2026, 10, 27, 12, 2));
    assistant.close();
  });
});

describe("owner standing instructions", () => {
  it("matches scoped and unexpired rules, reports conflicting values, logs every use, and redacts private contents", () => {
    const dir = tempDir();
    const clock = { value: 10_000 };
    const assistant = create(dir, clock);
    const todo = assistant.createTodo({ id: "instruction-task", title: "Scoped fixture", request: "Use task-scoped standing rules." });
    assistant.addStandingInstruction({ id: "owner-tone", key: "response.tone", value: "concise private value", scope: { kind: "owner" }, expiresAtMs: 30_000 });
    assistant.addStandingInstruction({ id: "task-tone", key: "response.tone", value: "detailed private value", scope: { kind: "todo", todoId: todo.id }, expiresAtMs: 30_000 });
    assistant.addStandingInstruction({ id: "chat-format", key: "response.format", value: "markdown private value", scope: { kind: "channel", channel: "chat" }, expiresAtMs: 20_000 });
    assistant.addStandingInstruction({ id: "owner-format", key: "response.format", value: "markdown private value", scope: { kind: "owner" } });

    const conflicted = assistant.useStandingInstructions({ context: { todoId: todo.id, channel: "chat" }, atMs: clock.value });
    expect(conflicted.status).toBe("conflict");
    expect(conflicted.conflicts).toHaveLength(1);
    expect(conflicted.conflicts[0]).toMatchObject({ key: "response.tone", rules: [{ value: "concise private value" }, { value: "detailed private value" }] });
    expect(conflicted.instructions.map(rule => rule.key)).toEqual(["response.format", "response.format"]);
    expect(assistant.snapshot().audit.find(item => item.seq === conflicted.auditSeq)?.type).toBe("standing_instruction.used");

    clock.value = 20_000;
    const atExpiry = assistant.useStandingInstructions({ context: { todoId: "other-task", channel: "chat" }, atMs: clock.value });
    expect(atExpiry.status).toBe("ready");
    expect(atExpiry.instructions.map(rule => rule.id)).toEqual(["owner-format", "owner-tone"]);
    expect(assistant.snapshot().audit.filter(item => item.type === "standing_instruction.used")).toHaveLength(2);

    clock.value = 30_000;
    const fullyExpired = assistant.useStandingInstructions({ context: { todoId: todo.id, channel: "chat" }, atMs: clock.value });
    expect(fullyExpired.instructions.map(rule => rule.id)).toEqual(["owner-format"]);
    const exported = assistant.exportAudit();
    expect(exported).not.toContain("concise private value");
    expect(exported).not.toContain("detailed private value");
    expect(exported).not.toContain("markdown private value");
    expect(verifyRedactedAuditExport(exported).valid).toBe(true);
    expect(assistant.verifyAudit().valid).toBe(true);
    assistant.close();

    const reopened = create(dir, clock);
    expect(reopened.snapshot().standingInstructions).toHaveLength(4);
    expect(reopened.snapshot().audit.filter(item => item.type === "standing_instruction.used")).toHaveLength(3);
    reopened.close();
  });
});

describe("exact-shape approvals, idempotent fake effects and audit", () => {
  it("shows the exact recipient and words; money always waits for explicit approval", async () => {
    const assistant = create(tempDir(), { value: 40_000 });
    const sender = new FakeExternalSender(() => 40_000);
    const message = { kind: "owner_message", recipient: "vendor@example.test", exactWords: "The report is ready." } as const;
    const pending = assistant.requestExternalAction(message, { id: "message-approval" });
    expect(pending).toMatchObject({ status: "pending", action: message });
    await expect(assistant.executeApprovedAction(pending.id, sender)).rejects.toThrow(/approval/);
    expect(sender.calls).toHaveLength(0);
    assistant.approveAction(pending.id);
    await assistant.executeApprovedAction(pending.id, sender);
    expect(sender.calls).toEqual([{ idempotencyKey: "effect:message-approval", action: message }]);
    const money = { kind: "money", recipient: "vendor@example.test", amountMinor: 500, currency: "USD" } as const;
    const moneyApproval = assistant.requestExternalAction(money, { id: "money-approval" });
    expect(moneyApproval.status).toBe("pending");
    await expect(assistant.executeApprovedAction(moneyApproval.id, sender)).rejects.toThrow(/approval/);
    assistant.approveAction(moneyApproval.id);
    await assistant.executeApprovedAction(moneyApproval.id, sender);
    expect(sender.calls).toHaveLength(2);
    assistant.close();
  });

  it("limits grants to exact non-money shape, expiry, and revocation", async () => {
    const clock = { value: 50_000 }; const assistant = create(tempDir(), clock);
    const action = { kind: "data_share", recipient: "owner@example.test", exactData: "Synthetic status: ready." } as const;
    assistant.createExactGrant({ id: "grant-one", label: "One exact status", action, expiresAtMs: 60_000 });
    const granted = assistant.requestExternalAction(action, { id: "granted-action" });
    expect(granted).toMatchObject({ status: "approved", authorization: "exact_grant", grantId: "grant-one" });
    expect(assistant.requestExternalAction({ ...action, exactData: "Synthetic status: ready!" }, { id: "changed-action" }).status).toBe("pending");
    assistant.revokeExactGrant("grant-one");
    const sender = new FakeExternalSender(() => clock.value);
    await expect(assistant.executeApprovedAction(granted.id, sender)).rejects.toThrow(/no longer active/);
    expect(sender.calls).toHaveLength(0);
    expect(() => assistant.createExactGrant({ id: "money-grant", label: "no money", action: { kind: "owner_message", recipient: "vendor@example.test", exactWords: "Paid" }, expiresAtMs: 60_000 })).not.toThrow();
    expect(() => assistant.createExactGrant({ id: "bad-money", label: "forbidden", action: { kind: "money", recipient: "vendor@example.test", amountMinor: 1, currency: "USD" }, expiresAtMs: 60_000 } as never)).toThrow(/cannot be granted/);
    assistant.close();
  });

  it("resumes a pending effect after a receiver-side effect-before-crash without duplicate send", async () => {
    const dir = tempDir(); const clock = { value: 70_000 };
    const assistant = create(dir, clock);
    const approval = assistant.requestExternalAction({ kind: "owner_message", recipient: "vendor@example.test", exactWords: "Ready." }, { id: "crash-send" });
    assistant.approveAction(approval.id);
    const receiver = new FakeExternalSender(() => clock.value);
    receiver.failNextAfterEffect();
    await expect(assistant.executeApprovedAction(approval.id, receiver)).rejects.toThrow(/after idempotent effect/);
    expect(assistant.pendingWork().pendingEffectApprovalIds).toEqual([approval.id]);
    assistant.close();
    const recovered = create(dir, clock);
    await recovered.executeApprovedAction(approval.id, receiver);
    await recovered.executeApprovedAction(approval.id, receiver);
    expect(receiver.calls).toHaveLength(1);
    expect(recovered.snapshot().approvals.find(item => item.id === approval.id)?.status).toBe("executed");
    recovered.close();
  });

  it("redacts secrets while preserving a separately verifiable audit export chain", () => {
    const assistant = create(tempDir(), { value: 80_000 });
    assistant.receiveInbound({ channel: "chat", messageId: "audit-msg", replyRoute: "fake:chat:audit-msg", text: "Use api_key=sk_test_abcdefghijklmnop for the fake fixture." });
    assistant.requestExternalAction({ kind: "owner_message", recipient: "private@example.test", exactWords: "The confidential note is ready." }, { id: "audit-private-action" });
    const privateResult = assistant.verifyAudit();
    const exported = assistant.exportAudit();
    expect(privateResult.valid).toBe(true);
    expect(exported).not.toContain("sk_test_abcdefghijklmnop");
    expect(exported).not.toContain("fixture-owner");
    expect(exported).not.toContain("private@example.test");
    expect(exported).not.toContain("The confidential note is ready.");
    expect(exported).toContain("[REDACTED]");
    expect(verifyRedactedAuditExport(exported).valid).toBe(true);
    expect(verifyRedactedAuditExport(exported.replace("PRIVATE MESSAGE", "PRIVATE MESSAGE TAMPERED")).valid).toBe(false);
    assistant.close();
  });

  it("truncates an incomplete tail after a simulated crash and fails closed on a tampered complete event", () => {
    const dir = tempDir(); const clock = { value: 90_000 };
    const assistant = create(dir, clock);
    assistant.receiveInbound({ channel: "app", messageId: "tail-msg", replyRoute: "fake:app:tail-msg", text: "Persist before restart." });
    const file = assistant.auditFilePath;
    const count = assistant.verifyAudit().eventCount;
    assistant.close();
    appendFileSync(file, "{\"incomplete\":");
    const recovered = create(dir, clock);
    expect(recovered.verifyAudit()).toMatchObject({ valid: true, eventCount: count });
    expect(readFileSync(file, "utf8").endsWith("\n")).toBe(true);
    recovered.close();
    const tampered = readFileSync(file, "utf8").replace("Persist before restart.", "Persist after restart.");
    // Keep a separately corrupted copy in a fresh private directory; the original chain remains immutable.
    const badDir = tempDir();
    const badFile = join(badDir, "assistant-events.jsonl");
    writeFileSync(badFile, tampered, { mode: 0o600 });
    expect(() => create(badDir, clock)).toThrow(/hash mismatch/);
  });
});

it("runs the full fake-only inbound-to-approval-to-follow-up demo", async () => {
  const result = await runFakeEndToEndDemo(tempDir());
  expect(result).toMatchObject({ inboundMessages: 2, todoId: "demo-vendor-update", approvalStatus: "executed", fakeSendCalls: 1, followUpNotifications: 1, auditValid: true, auditExportValid: true });
  expect(result.auditEvents).toBeGreaterThan(10);
});
