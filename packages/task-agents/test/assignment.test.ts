import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { PersonalAssistant } from "@open-instinct/personal-assistant";
import { assignCuratedRole } from "../src/assignment.js";

const directories: string[] = [];
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "oi-task-role-"));
  directories.push(directory);
  const nowMs = () => 10_000;
  const ownerPolicy = new OwnerPolicyStore({ nowMs });
  const assistant = new PersonalAssistant({ directory, ownerId: "owner-fixture", nowMs });
  const ledger = new OutcomeLedger({ nowMs, ownerPolicy });
  const todo = assistant.createTodo({ id: "todo-r19-assign", title: "Review local code", request: "Inspect one owner-approved fixture.", atMs: 10_000 });
  return { ownerPolicy, assistant, ledger, todo };
}
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

it("requires an allow policy and leaves no partial assignment", () => {
  const { ownerPolicy, assistant, ledger, todo } = fixture();
  expect(() => assignCuratedRole({ assistant, ownerPolicy, ledger, todoId: todo.id, agentId: "agent-r19", roleId: "appsec-engineer", scope: "Report static findings only.", atMs: 10_000 })).toThrow(/requires owner allow policy/);
  expect(assistant.snapshot().agents).toEqual([]);
  expect(ledger.listTasks()).toEqual([]);
  assistant.close();
});

it("assigns a curated role to a parent todo and records the ledger audit", () => {
  const { ownerPolicy, assistant, ledger, todo } = fixture();
  ownerPolicy.addScopedRule({ ruleId: "fixture-role-grant", label: "Fixture role only", effect: "allow_autonomous",
    scope: { toolName: "task-agent", action: "assign", principalId: "owner-fixture", targetPrefix: `todo/${todo.id}` },
    expiresAtMs: 50_000, actor: "owner-fixture" });
  const result = assignCuratedRole({ assistant, ownerPolicy, ledger, todoId: todo.id, agentId: "agent-r19", roleId: "appsec-engineer",
    scope: "Review only the named local paths; report evidence and mitigations.", requiredDeliverables: ["redacted findings"], dueAtMs: 40_000, atMs: 10_000 });
  expect(result.role.id).toBe("appsec-engineer");
  expect(result.agent).toMatchObject({ id: "agent-r19", todoId: todo.id, parentId: "main", reportRecipient: "main", canSpawnAgents: false });
  expect(result.agent.scope).toContain("Do not spawn agents");
  expect(ledger.getTask(todo.id)?.requiredDeliverables).toEqual(["redacted findings"]);
  expect(ledger.auditRecords().some(row => "kind" in row && row.kind === "task_agent.role_assigned")).toBe(true);
  assistant.close();
});
