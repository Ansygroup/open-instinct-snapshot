import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { PersonalAssistant } from "@open-instinct/personal-assistant";
import { createSpecKitWorkflow, recordTaskAgentReport, verifyAndCompleteWorkflowStage } from "../src/workflows.js";

const directories: string[] = [];
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "oi-task-agents-"));
  directories.push(directory);
  const nowMs = () => 10_000;
  const ownerPolicy = new OwnerPolicyStore({ nowMs });
  const assistant = new PersonalAssistant({ directory, ownerId: "owner-fixture", nowMs });
  const ledger = new OutcomeLedger({ nowMs, ownerPolicy });
  return { ownerPolicy, assistant, ledger };
}
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

it("fails closed until owner policy allows task-agent assignment, without partial todos", () => {
  const { ownerPolicy, assistant, ledger } = fixture();
  expect(() => createSpecKitWorkflow(assistant, ownerPolicy, ledger, {
    workflowId: "r19-blocked", featureName: "Fixture", request: "Create a local specification.", atMs: 10_000,
  })).toThrow(/requires owner allow policy/);
  expect(assistant.snapshot().todos).toEqual([]);
  expect(assistant.snapshot().agents).toEqual([]);
  expect(ledger.listTasks()).toEqual([]);
  assistant.close();
});

it("rejects unsafe due-time arithmetic before writing any workflow state", () => {
  const { ownerPolicy, assistant, ledger } = fixture();
  expect(() => createSpecKitWorkflow(assistant, ownerPolicy, ledger, {
    workflowId: "r19-overflow", featureName: "Fixture", request: "Create a local specification.",
    atMs: Number.MAX_SAFE_INTEGER - 500, dueInMs: 1_000,
  })).toThrow(/safe integer range/);
  expect(assistant.snapshot().todos).toEqual([]);
  expect(assistant.snapshot().agents).toEqual([]);
  expect(ledger.listTasks()).toEqual([]);
  assistant.close();
});

it("wires constitution/specify/plan/tasks/implement to todos, curated roles, owner policy, and ledger", () => {
  const { ownerPolicy, assistant, ledger } = fixture();
  ownerPolicy.addScopedRule({
    ruleId: "fixture-task-agent-grant",
    label: "Fixture workflow only",
    effect: "allow_autonomous",
    scope: { toolName: "task-agent", action: "assign", principalId: "owner-fixture", targetPrefix: "todo/todo-r19-demo-" },
    expiresAtMs: 50_000,
    actor: "owner-fixture",
  });
  const stages = createSpecKitWorkflow(assistant, ownerPolicy, ledger, {
    workflowId: "r19-demo",
    featureName: "Local workflow",
    request: "Draft and verify a fixture-only feature workflow.",
    atMs: 10_000,
  });

  expect(stages.map(stage => stage.id)).toEqual(["constitution", "specify", "plan", "tasks", "implement"]);
  expect(stages.map(stage => stage.skillId)).toEqual(["project-constitution", "project-specify", "project-plan", "project-tasks", "project-implement"]);
  expect(stages.every(stage => stage.template.includes("Modified for open-instinct") && stage.fixturePreview.includes("Synthetic"))).toBe(true);
  expect(assistant.snapshot().todos).toHaveLength(5);
  expect(assistant.snapshot().agents).toHaveLength(5);
  expect(assistant.snapshot().agents.every(agent => agent.parentId === "main" && agent.reportRecipient === "main" && !agent.canSpawnAgents)).toBe(true);
  expect(ledger.listTasks()).toHaveLength(5);
  expect(ledger.auditRecords().filter(row => "kind" in row && row.kind === "task_agent.workflow.stage_assigned")).toHaveLength(5);

  const first = stages[0]!;
  const report = recordTaskAgentReport({
    assistant,
    ledger,
    agentId: first.agentId,
    summary: "Constitution draft recorded.",
    evidenceSummary: "Synthetic test output confirms governance principles are present.",
    evidenceKind: "test_output",
    atMs: 10_001,
  });
  expect(report.recipient).toBe("main");
  expect(ledger.getTask(first.todoId)?.evidence.length).toBeGreaterThan(1);
  const closed = verifyAndCompleteWorkflowStage({
    assistant,
    ledger,
    todoId: first.todoId,
    proposedResult: "Constitution drafted with governance principles.",
    evidenceSummary: "Synthetic test output confirms governance principles and review evidence.",
    atMs: 10_002,
  });
  expect(closed.closedState).toBe("done");
  expect(assistant.snapshot().todos.find(todo => todo.id === first.todoId)?.state).toBe("done");
  expect(ledger.getTask(first.todoId)?.completionVerification).toBe("passed");

  const second = stages[1]!;
  const blocked = verifyAndCompleteWorkflowStage({
    assistant,
    ledger,
    todoId: second.todoId,
    proposedResult: "Complete.",
    evidenceSummary: "A generic local check passed.",
    atMs: 10_003,
  });
  expect(blocked.closedState).toBe("blocked");
  expect(assistant.snapshot().todos.find(todo => todo.id === second.todoId)?.state).toBe("blocked");
  expect(ledger.getTask(second.todoId)?.completionVerification).toBeUndefined();
  assistant.close();
});
