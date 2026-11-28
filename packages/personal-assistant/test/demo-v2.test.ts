import { describe, expect, it } from "vitest";
import {
  getPersonalAssistantDemoV2EvalFixtures,
  renderPersonalAssistantDemoV2EvalJson,
  renderPersonalAssistantDemoV2EvalMarkdown,
  runPersonalAssistantDemoV2Eval,
} from "../src/index.js";

describe("personal-assistant deterministic end-to-end demo v2", () => {
  it("runs one fixed-clock fake scenario across scheduler, briefing, superseding memory, conflict reporting and skill selection", async () => {
    const first = await runPersonalAssistantDemoV2Eval();
    const second = await runPersonalAssistantDemoV2Eval();

    expect(first).toMatchObject({
      format: "oi-personal-assistant-demo-v2-eval-report-v1",
      runLabel: "personal-assistant-round25-v2",
      provider: "local-fake-adapters",
      status: "passed",
      totalCases: 1,
      passedCases: 1,
      failedCases: 0,
      totalAssertions: 20,
      passedAssertions: 20,
      failedAssertions: 0,
      result: {
        proactiveWakeCompleted: true,
        fakeNotificationCount: 1,
        dailyBriefingGenerated: true,
        briefingIncludesOpenTask: true,
        briefingUsesSupersedingMemory: true,
        briefingExcludesSupersededMemory: true,
        memorySupersedeHistoryPreserved: true,
        standingInstructionConflictReported: true,
        standingInstructionConflictVisible: true,
        standingInstructionUseAudited: true,
        selectorRepeatable: true,
        skillTriggerConflictReported: true,
        selectedSkillId: "briefing-review",
        selectedSkillVersion: 1,
        skillUseRecorded: true,
        auditValid: true,
        auditExportValid: true,
        auditTrailIncludesSchedulerCompletion: true,
        auditTrailIncludesSkillUse: true,
      },
    });
    expect(getPersonalAssistantDemoV2EvalFixtures()).toHaveLength(1);
    expect(getPersonalAssistantDemoV2EvalFixtures()[0]?.assertions).toHaveLength(20);
    expect(renderPersonalAssistantDemoV2EvalJson(first)).toBe(renderPersonalAssistantDemoV2EvalJson(second));
    expect(first.result.auditTrail.some(event => event.event === "wake.completed" && event.source === "personal-assistant")).toBe(true);
    expect(first.result.auditTrail.some(event => event.event === "skill.used" && event.entity === "briefing-review@v1")).toBe(true);
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).toContain("## Integrated audit trail");
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).toContain("`wake.completed`");
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).toContain("`skill.used`");
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).toContain("Conflict for briefing.style");
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).toContain("Skill trigger conflict:** reported");
    expect(renderPersonalAssistantDemoV2EvalMarkdown(first)).not.toContain("oi-personal-assistant-round25-v2-");
    expect(renderPersonalAssistantDemoV2EvalJson(first)).not.toContain("wake-run-");
  });
});
