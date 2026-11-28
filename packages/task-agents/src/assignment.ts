// Copyright (c) the project owner
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { OutcomeLedger } from "@open-instinct/outcome-ledger";
import type { PersonalAssistant } from "@open-instinct/personal-assistant";
import { getTaskAgentRole } from "./role-catalog.js";

function text(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function timestamp(value?: number): number {
  const atMs = value ?? Date.now();
  if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid task-agent timestamp");
  return atMs;
}

/** Assign one curated, tool-free role to a parent todo under an explicit owner-policy allow rule. */
export function assignCuratedRole(input: {
  readonly assistant: PersonalAssistant;
  readonly ownerPolicy: OwnerPolicyStore;
  readonly ledger: OutcomeLedger;
  readonly todoId: string;
  readonly agentId: string;
  readonly roleId: string;
  readonly scope: string;
  readonly requiredDeliverables?: readonly string[];
  readonly dueAtMs?: number;
  readonly atMs?: number;
}) {
  const todoId = text(input.todoId, "todo ID", 96);
  const agentId = text(input.agentId, "agent ID", 96);
  const roleId = text(input.roleId, "role ID", 80);
  const requestedScope = text(input.scope, "task-agent scope", 1_500);
  const role = getTaskAgentRole(roleId);
  if (!role) throw new Error(`Unknown curated task-agent role '${roleId}'`);
  const assistantSnapshot = input.assistant.snapshot();
  const todo = assistantSnapshot.todos.find(row => row.id === todoId);
  if (!todo || (todo.state !== "open" && todo.state !== "in_progress")) throw new Error("Curated role requires an open parent todo");
  if (assistantSnapshot.agents.some(agent => agent.id === agentId)) throw new Error("Task-agent ID already exists");
  const ownerId = assistantSnapshot.ownerId;
  const policy = input.ownerPolicy.evaluate({
    toolName: "task-agent",
    action: "assign",
    principalId: ownerId,
    target: `todo/${todoId}`,
    subsystemDefault: "require_approval",
  });
  if (policy.effect !== "allow_autonomous") throw new Error(`Task-agent assignment requires owner allow policy (${policy.effect})`);
  const atMs = timestamp(input.atMs);
  if (input.dueAtMs !== undefined && (!Number.isSafeInteger(input.dueAtMs) || input.dueAtMs <= atMs)) throw new TypeError("Invalid task-agent due timestamp");
  const requiredDeliverables = (input.requiredDeliverables ?? []).map((item, index) => text(item, `required deliverable ${index + 1}`, 200));
  if (requiredDeliverables.length > 16) throw new TypeError("Too many task-agent deliverables");
  const ledgerTask = input.ledger.getTask(todoId);
  if (ledgerTask && ledgerTask.ownerId !== ownerId) throw new Error("Todo ledger owner does not match the assistant owner");
  if (ledgerTask && ledgerTask.state !== "open" && ledgerTask.state !== "in_progress") throw new Error("Curated role requires an open outcome-ledger task");
  if (!ledgerTask) {
    input.ledger.openTask({ taskId: todoId, ownerId, requestText: todo.request,
      ...(requiredDeliverables.length ? { requiredDeliverables } : {}), dueAtMs: input.dueAtMs });
    input.ledger.addEvidence(todoId, { kind: "tool_receipt", summary: `Local todo '${todoId}' is linked to an owner-policy-gated task-agent assignment.` });
  }
  const agent = input.assistant.spawnTaskAgent({
    id: agentId,
    todoId,
    scope: `${role.title}: ${role.summary} ${requestedScope} Report only to main. Do not spawn agents or perform external actions.`,
    atMs,
  });
  input.ledger.recordAudit({ kind: "task_agent.role_assigned", atMs, actor: ownerId,
    details: { todoId, agentId, roleId: role.id, category: role.category, parent: "main", reportRecipient: "main", canSpawnAgents: false, policyEffect: policy.effect } });
  return Object.freeze({ agent, role, policy });
}
