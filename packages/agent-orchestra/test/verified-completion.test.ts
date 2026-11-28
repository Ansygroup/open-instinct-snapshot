import { expect, it } from "vitest";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OrchestraEngine, type ModelPort } from "../src/index.js";

const model: ModelPort = { generate: async () => ({ text: "result", tokensUsed: 1, costUsd: 0 }) };
const proof = { claims: [], evidence: [{ kind: "test_output" as const, summary: "Fixture verified" }], requiredDeliverables: ["result"] };
function setup() {
  const ownerPolicy = new OwnerPolicyStore();
  const ledger = new OutcomeLedger({ ownerPolicy });
  const open = (taskId: string) => ledger.openTask({ taskId, ownerId: "owner", requestText: "produce result" });
  return { ownerPolicy, ledger, open };
}
const steps = [{ stepId: "s", prompt: "fixture", agentId: "researcher" }];

it("only emits managed completion after verifying the actual result", async () => {
  const { ledger, open } = setup(); open("good");
  const engine = new OrchestraEngine({ model, completion: { ledger, collect: () => proof } });
  const run = await engine.runSequential({ runId: "good", steps });
  expect(run.state.status).toBe("completed");
  expect(ledger.getTask("good")?.state).toBe("done");
  await expect(engine.runSequential({ runId: "good", steps })).rejects.toThrow(/open ledger task/);
});
it("rejects direct ledger writes, spoofed collector output, and missing fan-out evidence", async () => {
  const { ledger, open } = setup(); open("bad"); open("fan");
  expect(() => ledger.closeDone({ taskId: "bad", headlineResult: "result", evidence: proof.evidence })).toThrow(/Verified completion/);
  const engine = new OrchestraEngine({ model, completion: { ledger, collect: () => ({ ...proof, proposedResult: "other deliverable", requiredDeliverables: ["other deliverable"] }) } });
  expect((await engine.runSequential({ runId: "bad", steps })).state.status).toBe("failed");
  expect(ledger.getTask("bad")?.state).toBe("blocked");
  const fan = new OrchestraEngine({ model, completion: { ledger, collect: () => ({ evidence: [], claims: [] }) } });
  expect((await fan.runFanOut({ runId: "fan", branches: [] })).state.status).toBe("failed");
});
it("waives only the exact task, logs it, and rejects terminal checkpoint input", async () => {
  const { ledger, open, ownerPolicy } = setup(); open("waived"); open("other");
  ownerPolicy.setTaskVerificationRequired("waived", false);
  const engine = new OrchestraEngine({ model, completion: { ledger, collect: () => ({ evidence: [], claims: [] }) } });
  const run = await engine.runSequential({ runId: "waived", steps });
  expect(run.state.status).toBe("completed");
  expect(ledger.getTask("waived")?.headlineResult).toContain("owner waived verification");
  expect(ownerPolicy.getAuditLog().at(-1)?.changeKind).toBe("verification.task_override");
  await expect(engine.resumeFromCheckpoint({ runId: "other", events: [...run.events], remainingSteps: [], completedStepIds: [], savedAtMs: 0, lastSeq: 0, scratchpad: {}, activeAgentId: "researcher", totalUsage: run.state.totalUsage })).rejects.toThrow(/terminal checkpoint/);
  expect((await engine.runSequential({ runId: "other", steps })).state.status).toBe("failed");
});
