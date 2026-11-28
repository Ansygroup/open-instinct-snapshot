import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OutcomeLedger } from "../src/index.js";

it("anchors the checklist at task creation and rejects successful state smuggling", () => {
  const ledger = new OutcomeLedger();
  const requiredDeliverables = ["fixture checklist item"];
  ledger.openTask({ taskId: "task", ownerId: "owner", requestText: "review fixture", requiredDeliverables });
  requiredDeliverables.length = 0;
  expect(() => ledger.closeBlockedOrFailed({ taskId: "task", state: "done" as never, headlineResult: "fixture", detail: "fixture" })).toThrow(/non-success/);
  const result = ledger.verifyCompletion({ taskId: "task", originalRequest: "different text", proposedResult: "draft", claims: [],
    evidence: [{ kind: "test_output", summary: "draft verified" }], requiredDeliverables: [] });
  expect(result.closedState).toBe("blocked");
  expect(result.verification.weakSpotReport.unverifiedRequirements).toContain("Missing deliverable: 'fixture checklist item'");
});
it("does not activate a permissive owner policy change when its audit sink fails", () => {
  const policy = new OwnerPolicyStore({ auditSink: entry => { if (entry.seq > 1) throw new Error("disk unavailable"); } });
  expect(() => policy.setTaskVerificationRequired("task", false)).toThrow(/disk unavailable/);
  expect(() => policy.updateSettings({ regretModel: { vetoThreshold: .1 } })).toThrow(/disk unavailable/);
  expect(policy.requiresTaskVerification("task")).toBe(true);
  expect(policy.settings.regretModel.vetoThreshold).toBe(.75);
});
