import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SKILL_REVIEW_CHECKS, SkillLifecycleCatalog } from "@open-instinct/skill-lab";
import {
  createOwnerConsoleSummary,
  PersonalAssistant,
  renderOwnerConsoleJson,
  renderOwnerConsoleText,
  verifyRedactedAuditExport,
} from "../src/index.js";

const directories: string[] = [];
const assistants: PersonalAssistant[] = [];
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);

function makeAssistant() {
  const directory = mkdtempSync(join(tmpdir(), "oi-owner-console-"));
  directories.push(directory);
  const assistant = new PersonalAssistant({ directory, ownerId: "private-owner-97", nowMs: () => NOW });
  assistants.push(assistant);
  return assistant;
}

function makeActiveSkills() {
  const catalog = new SkillLifecycleCatalog();
  catalog.registerDraft({
    skillId: "private-skill-id",
    version: 1,
    title: "Title-secret-8c1a",
    summary: "Summary-secret-19d2",
    instructions: "Never include skill instructions in the owner-console projection.",
    tags: ["tag-secret-5fce", "review"],
  }, NOW);
  for (const check of SKILL_REVIEW_CHECKS) catalog.setReviewCheck("private-skill-id", 1, check.id, true, NOW);
  catalog.reviewSkill("private-skill-id", 1, NOW);
  catalog.activateSkill("private-skill-id", 1, NOW);
  catalog.registerDraft({
    skillId: "inactive-skill",
    version: 1,
    title: "Inactive skill",
    summary: "Not active",
    instructions: "Not exported",
    tags: ["inactive"],
  }, NOW);
  return catalog;
}

afterEach(() => {
  for (const assistant of assistants.splice(0)) if (!assistant.closed) assistant.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("read-only owner-console summary", () => {
  it("deterministically projects scheduled wakes, active instructions/conflicts, due commitments, and active skills", async () => {
    const assistant = makeAssistant();
    const catalog = makeActiveSkills();
    assistant.createTodo({ id: "private-todo-1", title: "Private task", request: "Fixture only." });
    assistant.scheduleWake({ id: "wake-future", kind: "once", dueAtMs: NOW + 60_000, purpose: "follow_up", todoId: "private-todo-1" });
    assistant.scheduleWake({ id: "wake-completed", kind: "once", dueAtMs: NOW });
    await assistant.runDueWakes(NOW, () => "fake-only receipt");
    assistant.scheduleWake({ id: "wake-overdue", kind: "once", dueAtMs: NOW - 1_000 });
    assistant.scheduleWake({ id: "wake-cancelled", kind: "once", dueAtMs: NOW + 120_000 });
    expect(assistant.cancelWake("wake-cancelled")).toBe(true);

    assistant.addStandingInstruction({ id: "rule-owner", key: "response.style", value: "PRIVATE OWNER RULE", scope: { kind: "owner" } });
    assistant.addStandingInstruction({ id: "rule-todo", key: "response.style", value: "PRIVATE TODO RULE", scope: { kind: "todo", todoId: "private-todo-1" } });
    assistant.addStandingInstruction({ id: "rule-channel", key: "task.mode", value: "PRIVATE CHANNEL RULE", scope: { kind: "channel", channel: "chat" } });
    assistant.addStandingInstruction({ id: "rule-todo-mode", key: "task.mode", value: "PRIVATE TASK RULE", scope: { kind: "todo", todoId: "private-todo-1" } });
    assistant.addStandingInstruction({ id: "rule-isolated-a", key: "task.isolated", value: "A", scope: { kind: "todo", todoId: "todo-a" } });
    assistant.addStandingInstruction({ id: "rule-isolated-b", key: "task.isolated", value: "B", scope: { kind: "todo", todoId: "todo-b" } });
    assistant.addStandingInstruction({ id: "rule-expired", key: "expired.rule", value: "EXPIRED PRIVATE RULE", scope: { kind: "owner" }, expiresAtMs: NOW }, NOW - 10);
    assistant.addStandingInstruction({ id: "rule-revoked", key: "revoked.rule", value: "REVOKED PRIVATE RULE", scope: { kind: "owner" } });
    assistant.revokeStandingInstruction("rule-revoked");

    const provenance = { source: "fake_fixture" as const, recordedAtMs: NOW - 10_000 };
    assistant.addOwnerMemoryEntry({ id: "commitment-overdue", kind: "commitment", key: "PRIVATE OVERDUE KEY", value: "PRIVATE OVERDUE VALUE", provenance, dueAtMs: NOW - 1_000 });
    assistant.addOwnerMemoryEntry({ id: "commitment-due-now", kind: "commitment", key: "PRIVATE DUE KEY", value: "PRIVATE DUE VALUE", provenance, dueAtMs: NOW });
    assistant.addOwnerMemoryEntry({ id: "commitment-future", kind: "commitment", key: "Future key", value: "Future value", provenance, dueAtMs: NOW + 1_000 });
    assistant.addOwnerMemoryEntry({ id: "commitment-expired", kind: "commitment", key: "Expired key", value: "Expired value", provenance, dueAtMs: NOW - 2_000, expiresAtMs: NOW });
    assistant.addOwnerMemoryEntry({ id: "commitment-no-date", kind: "commitment", key: "No date key", value: "No date value", provenance });
    assistant.addOwnerMemoryEntry({ id: "commitment-revoked", kind: "commitment", key: "Revoked key", value: "Revoked value", provenance, dueAtMs: NOW - 1_000 });
    assistant.revokeOwnerMemoryEntry("commitment-revoked");

    const snapshotBefore = assistant.snapshot();
    const skillHistoryBefore = catalog.history();
    const input = { snapshot: snapshotBefore, activeSkills: catalog.listActiveSkills(), asOfMs: NOW };
    const summary = createOwnerConsoleSummary(input);
    const repeated = createOwnerConsoleSummary(input);

    expect(summary).toEqual(repeated);
    expect(summary.upcomingWakes.map(wake => [wake.id, wake.due])).toEqual([
      ["wake-overdue", true],
      ["wake-future", false],
    ]);
    expect(summary.activeStandingInstructions.map(rule => rule.id)).toEqual([
      "rule-owner", "rule-todo", "rule-isolated-a", "rule-isolated-b", "rule-channel", "rule-todo-mode",
    ]);
    expect(summary.standingInstructionConflicts.map(conflict => [conflict.key, conflict.ruleCount])).toEqual([
      ["response.style", 2],
      ["task.mode", 2],
    ]);
    expect(summary.memoryCommitmentsDue.map(item => [item.id, item.overdue])).toEqual([
      ["commitment-overdue", true],
      ["commitment-due-now", false],
    ]);
    expect(summary.activeSkills.map(skill => [skill.skillId, skill.version])).toEqual([["private-skill-id", 1]]);
    expect(summary.activeSkills[0]).not.toHaveProperty("instructions");
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.upcomingWakes)).toBe(true);

    // Projection is read-only: no journal event or lifecycle event was added.
    expect(assistant.snapshot()).toEqual(snapshotBefore);
    expect(catalog.history()).toEqual(skillHistoryBefore);

    // A due date belongs only to commitment memory and survives journal replay.
    expect(() => assistant.addOwnerMemoryEntry({
      id: "bad-due-fact", kind: "fact", key: "fact", value: "fact", provenance, dueAtMs: NOW,
    })).toThrow(/Only owner-memory commitments/);
    const directory = assistant.directory;
    assistant.close();
    const reopened = new PersonalAssistant({ directory, ownerId: "private-owner-97", nowMs: () => NOW });
    assistants.push(reopened);
    expect(reopened.snapshot().ownerMemory.find(entry => entry.id === "commitment-overdue")?.dueAtMs).toBe(NOW - 1_000);
    expect(reopened.verifyAudit().valid).toBe(true);
  });

  it("redacts private IDs and text from both deterministic export formats", () => {
    const assistant = makeAssistant();
    const catalog = makeActiveSkills();
    assistant.scheduleWake({ id: "secret-wake-id", kind: "once", dueAtMs: NOW + 5_000, todoId: undefined });
    assistant.addStandingInstruction({ id: "secret-rule-id", key: "private.policy.key", value: "PRIVATE INSTRUCTION VALUE", scope: { kind: "owner" } });
    assistant.addOwnerMemoryEntry({
      id: "secret-memory-id", kind: "commitment", key: "PRIVATE MEMORY KEY", value: "PRIVATE MEMORY VALUE",
      provenance: { source: "fake_fixture", recordedAtMs: NOW - 100 }, dueAtMs: NOW,
    });
    assistant.addOwnerMemoryEntry({
      id: "reschedule-old-id", kind: "commitment", key: "schedule-key", value: "schedule-value",
      provenance: { source: "fake_fixture", recordedAtMs: NOW - 100 }, dueAtMs: NOW - 50,
    });
    const rescheduled = assistant.addOwnerMemoryEntry({
      id: "reschedule-new-id", kind: "commitment", key: "schedule-key", value: "schedule-value",
      provenance: { source: "fake_fixture", recordedAtMs: NOW }, dueAtMs: NOW + 5_000,
    });
    expect(rescheduled.deduplicated).toBe(false);
    expect(rescheduled.supersededIds).toEqual(["reschedule-old-id"]);
    const input = { snapshot: assistant.snapshot(), activeSkills: catalog.listActiveSkills(), asOfMs: NOW };
    const summary = createOwnerConsoleSummary(input);
    const json = renderOwnerConsoleJson(summary);
    const text = renderOwnerConsoleText(summary);
    const poisoned = Object.assign({}, summary, { privateUnreviewedField: "unreviewed-secret-value" }) as typeof summary;
    expect(renderOwnerConsoleJson(poisoned)).not.toContain("unreviewed-secret-value");
    const invalidEnum = Object.assign({}, summary, {
      upcomingWakes: [{ ...summary.upcomingWakes[0]!, kind: "unreviewed-secret-kind" }],
    }) as unknown as typeof summary;
    expect(() => renderOwnerConsoleJson(invalidEnum)).toThrow(/wake kind/);
    expect(renderOwnerConsoleJson(createOwnerConsoleSummary(input))).toBe(json);
    expect(renderOwnerConsoleText(createOwnerConsoleSummary(input))).toBe(text);
    for (const privateValue of [
      "secret-wake-id", "secret-rule-id", "private.policy.key", "PRIVATE INSTRUCTION VALUE",
      "secret-memory-id", "PRIVATE MEMORY KEY", "PRIVATE MEMORY VALUE", "private-skill-id",
      "Title-secret-8c1a", "Summary-secret-19d2", "tag-secret-5fce",
    ]) {
      expect(json).not.toContain(privateValue);
      expect(text).not.toContain(privateValue);
    }
    expect(json).toContain("[REDACTED PRIVATE WAKE ID");
    expect(text).toContain("Upcoming wakes (1)");
    expect(text).toContain("Memory commitments due (1)");
    expect(JSON.parse(json)).toMatchObject({ schemaVersion: "open-instinct.owner-console.v1", asOfMs: NOW });
    expect(summary.activeStandingInstructions[0]?.value).toBe("PRIVATE INSTRUCTION VALUE");
    expect(verifyRedactedAuditExport(assistant.exportAudit()).valid).toBe(true);
  });
});
