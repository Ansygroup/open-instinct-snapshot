import { describe, expect, it } from "vitest";
import {
  evaluatePersonalAssistantDemoResult,
  getPersonalAssistantDemoEvalFixtures,
  renderPersonalAssistantDemoEvalJson,
  renderPersonalAssistantDemoEvalMarkdown,
  runPersonalAssistantDemoEval,
  type FakeDemoResult,
} from "../src/index.js";

describe("personal-assistant fake E2E demo evaluation", () => {
  it("runs the fixture suite with a deterministic pass report and no volatile IDs", async () => {
    const first = await runPersonalAssistantDemoEval();
    const second = await runPersonalAssistantDemoEval();

    expect(first).toMatchObject({
      format: "oi-personal-assistant-demo-eval-report-v1",
      runLabel: "personal-assistant-round23-fake-e2e",
      provider: "local-fake-adapters",
      status: "passed",
      totalCases: 8,
      passedCases: 8,
      failedCases: 0,
      totalAssertions: 26,
      passedAssertions: 26,
      failedAssertions: 0,
    });
    expect(getPersonalAssistantDemoEvalFixtures()).toHaveLength(8);
    expect(Object.isFrozen(getPersonalAssistantDemoEvalFixtures())).toBe(true);
    expect(renderPersonalAssistantDemoEvalJson(first)).toBe(renderPersonalAssistantDemoEvalJson(second));
    expect(renderPersonalAssistantDemoEvalJson(first)).not.toContain("reportId");
    expect(renderPersonalAssistantDemoEvalJson(first)).not.toContain("vendor@example.test");
    expect(renderPersonalAssistantDemoEvalMarkdown(first)).toContain("**Result:** PASSED");
    expect(renderPersonalAssistantDemoEvalMarkdown(first)).toContain("| owner-approval-gate | PASSED | 4/4 |");
    expect(renderPersonalAssistantDemoEvalMarkdown(first)).toContain("| proactive-briefing | PASSED | 5/5 |");
    expect(renderPersonalAssistantDemoEvalMarkdown(first)).toContain("| standing-instructions | PASSED | 3/3 |");
  });

  it("returns a machine-readable failure report when fake-demo measurements miss fixture assertions", () => {
    const baseline: FakeDemoResult = {
      conversationId: "owner:fixture-owner:main",
      inboundMessages: 2,
      todoId: "demo-vendor-update",
      reportId: "report-random-value-is-not-reported",
      approvalStatus: "executed",
      fakeSendCalls: 1,
      approvalGateHeld: true,
      duplicateEffectSuppressed: true,
      followUpDeferredBeforeCompletion: true,
      followUpNotifications: 1,
      proactiveOneShotCalls: 2,
      proactiveRecurringCalls: 2,
      quietHoursDeferred: true,
      briefingUsesFakeMemory: true,
      briefingIncludesOpenTask: true,
      standingInstructionConflictDetected: true,
      standingInstructionUseAudited: true,
      expiredInstructionExcluded: true,
      ownerMemoryKindsCovered: true,
      ownerMemoryDeduplicated: true,
      ownerMemoryProvenanceTracked: true,
      ownerMemorySupersedeHistoryPreserved: true,
      ownerMemoryRetrievalDeterministic: true,
      standingInstructionMemoryLinked: true,
      briefingUsesTypedMemory: true,
      auditValid: true,
      auditExportValid: true,
      auditEvents: 17,
    };
    const report = evaluatePersonalAssistantDemoResult({ ...baseline, fakeSendCalls: 2, auditExportValid: false });

    expect(report).toMatchObject({ status: "failed", totalCases: 8, passedCases: 6, failedCases: 2, totalAssertions: 26, passedAssertions: 24, failedAssertions: 2 });
    expect(report.cases.find(item => item.id === "owner-approval-gate")?.status).toBe("failed");
    expect(report.cases.find(item => item.id === "audit-integrity")?.status).toBe("failed");
    expect(renderPersonalAssistantDemoEvalJson(report)).not.toContain(baseline.reportId);
    expect(renderPersonalAssistantDemoEvalMarkdown(report)).toContain("**Result:** FAILED");
  });
});
