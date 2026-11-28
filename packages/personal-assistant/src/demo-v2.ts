// Copyright (c) the project owner
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SKILL_REVIEW_CHECKS, SkillLifecycleCatalog, type SkillLifecycleEvent } from "@open-instinct/skill-lab";
import { FakeOwnerNotifier } from "./fakes.js";
import { PersonalAssistant, verifyRedactedAuditExport } from "./runtime.js";
import type { DailyBriefing } from "./types.js";

const FIXED_NOW_MS = Date.UTC(2026, 10, 27, 12, 0, 0);

type DemoAuditSource = "personal-assistant" | "skill-lifecycle";

export interface PersonalAssistantDemoV2AuditEvent {
  readonly source: DemoAuditSource;
  readonly seq: number;
  readonly atMs: number;
  readonly event: string;
  readonly entity: string | null;
}

export interface PersonalAssistantDemoV2Result {
  readonly runLabel: "personal-assistant-round25-v2";
  readonly provider: "local-fake-adapters";
  readonly proactiveWakeCompleted: boolean;
  readonly fakeNotificationCount: number;
  readonly dailyBriefingGenerated: boolean;
  readonly briefingIncludesOpenTask: boolean;
  readonly briefingUsesSupersedingMemory: boolean;
  readonly briefingExcludesSupersededMemory: boolean;
  readonly memorySupersedeHistoryPreserved: boolean;
  readonly standingInstructionConflictReported: boolean;
  readonly standingInstructionConflictVisible: boolean;
  readonly standingInstructionUseAudited: boolean;
  readonly selectorRepeatable: boolean;
  readonly skillTriggerConflictReported: boolean;
  readonly selectedSkillId: string;
  readonly selectedSkillVersion: number;
  readonly selectedSkillScore: number;
  readonly skillUseRecorded: boolean;
  readonly auditValid: boolean;
  readonly auditExportValid: boolean;
  readonly auditEventCount: number;
  readonly auditTrailIncludesSchedulerCompletion: boolean;
  readonly auditTrailIncludesSkillUse: boolean;
  readonly auditTrail: readonly PersonalAssistantDemoV2AuditEvent[];
  readonly briefingText: string;
}

function mergeAuditTrail(
  assistantEvents: readonly { readonly seq: number; readonly atMs: number; readonly type: string }[],
  skillEvents: readonly SkillLifecycleEvent[],
): readonly PersonalAssistantDemoV2AuditEvent[] {
  const rows: PersonalAssistantDemoV2AuditEvent[] = [
    ...assistantEvents.map(event => Object.freeze({
      source: "personal-assistant" as const,
      seq: event.seq,
      atMs: event.atMs,
      event: event.type,
      entity: null,
    })),
    ...skillEvents.map(event => Object.freeze({
      source: "skill-lifecycle" as const,
      seq: event.seq,
      atMs: event.atMs,
      event: `skill.${event.action}`,
      entity: `${event.skillId}@v${event.version}`,
    })),
  ];
  const sourceOrder: Readonly<Record<DemoAuditSource, number>> = { "personal-assistant": 0, "skill-lifecycle": 1 };
  return Object.freeze(rows.sort((left, right) =>
    left.atMs - right.atMs || sourceOrder[left.source] - sourceOrder[right.source] || left.seq - right.seq,
  ));
}

function addReviewedSkill(catalog: SkillLifecycleCatalog, skillId: string, title: string, nextTime: () => number): void {
  catalog.registerDraft({
    skillId,
    version: 1,
    title,
    summary: "A fake local skill used by the deterministic Round 25 briefing scenario.",
    instructions: "Use only the supplied local briefing and preserve the visible conflict report.",
    tags: ["daily-briefing"],
  }, nextTime());
  for (const check of SKILL_REVIEW_CHECKS) {
    catalog.setReviewCheck(skillId, 1, check.id, true, nextTime(), `Fake Round 25 check passed: ${check.id}`);
  }
  catalog.reviewSkill(skillId, 1, nextTime());
  catalog.activateSkill(skillId, 1, nextTime());
}

/** Run one integrated, fixed-clock scheduler/briefing/memory/instruction/skill scenario using local fakes only. */
export async function runPersonalAssistantDemoV2Scenario(): Promise<PersonalAssistantDemoV2Result> {
  const root = mkdtempSync(join(tmpdir(), "oi-personal-assistant-round25-v2-"));
  let assistant: PersonalAssistant | undefined;
  try {
    const clock = { value: FIXED_NOW_MS };
    const nextTime = () => (clock.value += 1_000);
    assistant = new PersonalAssistant({ directory: join(root, "state"), ownerId: "round25-demo-owner", nowMs: () => clock.value });

    const task = assistant.createTodo({
      id: "round25-daily-briefing-task",
      title: "Review the local fixture",
      request: "Create a deterministic daily briefing from the local fake state.",
    });
    const supersededMemoryId = "round25-briefing-memory-concise";
    const currentMemoryId = "round25-briefing-memory-detailed";
    assistant.addOwnerMemoryEntry({
      id: supersededMemoryId,
      kind: "preference",
      key: "daily briefing style",
      value: "Concise briefing",
      confidence: 0.8,
      provenance: { source: "fake_fixture", recordedAtMs: clock.value, reference: "round25-v2-old-preference" },
    });
    nextTime();
    assistant.addOwnerMemoryEntry({
      id: currentMemoryId,
      kind: "preference",
      key: "daily briefing style",
      value: "Detailed briefing",
      confidence: 0.95,
      provenance: { source: "owner_explicit", recordedAtMs: clock.value, reference: "round25-v2-current-preference" },
    });

    nextTime();
    assistant.addStandingInstruction({ id: "round25-style-concise", key: "briefing.style", value: "concise", scope: { kind: "owner" } }, clock.value);
    nextTime();
    assistant.addStandingInstruction({ id: "round25-style-detailed", key: "briefing.style", value: "detailed", scope: { kind: "owner" } }, clock.value);
    const conflictUse = assistant.useStandingInstructions({ context: { todoId: task.id, channel: "chat" }, atMs: clock.value });

    const catalog = new SkillLifecycleCatalog();
    addReviewedSkill(catalog, "briefing-outline", "Briefing outline", nextTime);
    addReviewedSkill(catalog, "briefing-review", "Briefing review", nextTime);

    const wakeAtMs = nextTime();
    assistant.scheduleDailyBriefing({ id: "round25-daily-briefing", kind: "once", dueAtMs: wakeAtMs }, wakeAtMs);
    const notifier = new FakeOwnerNotifier();
    let capturedBriefing: DailyBriefing | undefined;
    let selected = false as false | ReturnType<SkillLifecycleCatalog["selectForTask"]>[number];
    let selectorRepeatable = false;
    let skillTriggerConflictReported = false;

    const scheduled = await assistant.runDueProactiveWakes(wakeAtMs, (wake, occurrence, briefing) => {
      if (!briefing) throw new Error("The proactive daily-briefing wake did not generate a briefing");
      capturedBriefing = briefing;
      const firstResolution = catalog.resolveTrigger("daily-briefing", occurrence.dueAtMs);
      const repeatedResolution = catalog.resolveTrigger("daily-briefing", occurrence.dueAtMs);
      const first = firstResolution.selection;
      const repeated = repeatedResolution.selection;
      if (!first || !repeated) throw new Error("The local skill selector returned no briefing skill");
      const conflictKey = (resolution: typeof firstResolution) => resolution.conflict?.candidates
        .map(candidate => `${candidate.skillId}@v${candidate.version}`).join(",") ?? "";
      selectorRepeatable = first.skill.skillId === repeated.skill.skillId && first.skill.version === repeated.skill.version &&
        first.score === repeated.score && first.matchedTags.join(",") === repeated.matchedTags.join(",") &&
        conflictKey(firstResolution) === conflictKey(repeatedResolution);
      skillTriggerConflictReported = firstResolution.conflict?.trigger === "daily-briefing" &&
        firstResolution.conflict.candidates.length === 2;
      selected = first;
      catalog.markUsed(first.skill.skillId, first.skill.version, occurrence.dueAtMs);
      const delivery = notifier.notify(
        wake.id,
        `Selected local skill ${first.skill.skillId}@v${first.skill.version}\n${briefing.text}`,
        occurrence.idempotencyKey,
      );
      return { delivered: delivery.delivered, selectedSkillId: first.skill.skillId, briefingAtMs: briefing.generatedAtMs };
    });

    if (!capturedBriefing || !selected) throw new Error("Integrated demo did not capture its briefing and skill selection");
    const briefing = capturedBriefing;
    const selectedSkill = selected;
    const snapshot = assistant.snapshot();
    const oldMemory = snapshot.ownerMemory.find(entry => entry.id === supersededMemoryId);
    const currentMemory = snapshot.ownerMemory.find(entry => entry.id === currentMemoryId);
    const memorySupersedeHistoryPreserved = oldMemory?.status === "superseded" && oldMemory.supersededById === currentMemoryId && currentMemory?.status === "active";
    const briefingUsesSupersedingMemory = briefing.memoryHighlights.some(item => item.entryId === currentMemoryId && item.value === "Detailed briefing");
    const briefingExcludesSupersededMemory = !briefing.memoryHighlights.some(item => item.entryId === supersededMemoryId || item.value === "Concise briefing");
    const briefingIncludesOpenTask = briefing.openTasks.some(item => item.id === task.id && item.state === "open");
    const standingInstructionConflictReported = briefing.standingInstructionStatus === "conflict" &&
      briefing.standingInstructionConflicts.some(item => item.key === "briefing.style" && item.rules.length === 2);
    const standingInstructionConflictVisible = briefing.text.includes("Conflict for briefing.style") &&
      briefing.text.includes("concise") && briefing.text.includes("detailed");
    const standingInstructionUseAudited = snapshot.audit.some(event => event.seq === conflictUse.auditSeq && event.type === "standing_instruction.used");
    const skillUseRecorded = catalog.history().some(event => event.action === "used" && event.skillId === selectedSkill.skill.skillId && event.version === selectedSkill.skill.version);
    const auditResult = assistant.verifyAudit();
    const auditExportValid = verifyRedactedAuditExport(assistant.exportAudit()).valid;
    const auditTrail = mergeAuditTrail(snapshot.audit, catalog.history());
    const auditTrailIncludesSchedulerCompletion = auditTrail.some(event => event.source === "personal-assistant" && event.event === "wake.completed");
    const auditTrailIncludesSkillUse = auditTrail.some(event => event.source === "skill-lifecycle" && event.event === "skill.used" && event.entity === `${selectedSkill.skill.skillId}@v${selectedSkill.skill.version}`);

    return Object.freeze({
      runLabel: "personal-assistant-round25-v2",
      provider: "local-fake-adapters",
      proactiveWakeCompleted: scheduled.completed === 1 && scheduled.failures.length === 0,
      fakeNotificationCount: notifier.notifications.length,
      dailyBriefingGenerated: briefing.generatedAtMs === wakeAtMs && briefing.deliveryAllowed,
      briefingIncludesOpenTask,
      briefingUsesSupersedingMemory,
      briefingExcludesSupersededMemory,
      memorySupersedeHistoryPreserved,
      standingInstructionConflictReported,
      standingInstructionConflictVisible,
      standingInstructionUseAudited,
      selectorRepeatable,
      skillTriggerConflictReported,
      selectedSkillId: selectedSkill.skill.skillId,
      selectedSkillVersion: selectedSkill.skill.version,
      selectedSkillScore: selectedSkill.score,
      skillUseRecorded,
      auditValid: auditResult.valid,
      auditExportValid,
      auditEventCount: auditResult.eventCount,
      auditTrailIncludesSchedulerCompletion,
      auditTrailIncludesSkillUse,
      auditTrail,
      briefingText: briefing.text,
    });
  } finally {
    assistant?.close();
    rmSync(root, { recursive: true, force: true });
  }
}
