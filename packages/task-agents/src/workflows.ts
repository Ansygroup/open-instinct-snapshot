// Copyright (c) the project owner
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { OutcomeLedger } from "@open-instinct/outcome-ledger";
import type { PersonalAssistant, EvidenceKind } from "@open-instinct/personal-assistant";
import { loadSkillPlugin, runPluginFixture } from "@open-instinct/plugin-skills";
import { getTaskAgentRole } from "./role-catalog.js";

export type ProjectWorkflowStageId = "constitution" | "specify" | "plan" | "tasks" | "implement";
interface StageDefinition {
  readonly id: ProjectWorkflowStageId;
  readonly title: string;
  readonly skillId: string;
  readonly roleId: string;
  readonly templateFile: string;
  readonly requiredDeliverable: string;
}

const STAGES: readonly StageDefinition[] = Object.freeze([
  { id: "constitution", title: "Constitution", skillId: "project-constitution", roleId: "product-manager", templateFile: "constitution.md", requiredDeliverable: "governance principles" },
  { id: "specify", title: "Specify", skillId: "project-specify", roleId: "product-manager", templateFile: "spec.md", requiredDeliverable: "testable requirements" },
  { id: "plan", title: "Plan", skillId: "project-plan", roleId: "backend-architect", templateFile: "plan.md", requiredDeliverable: "implementation plan" },
  { id: "tasks", title: "Tasks", skillId: "project-tasks", roleId: "sprint-prioritizer", templateFile: "tasks.md", requiredDeliverable: "ordered todo list" },
  { id: "implement", title: "Implement", skillId: "project-implement", roleId: "code-reviewer", templateFile: "implementation.md", requiredDeliverable: "verified implementation report" },
]);
const SAMPLE_POLICY = new Set(["fixture.read"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,48}$/;
function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function now(value?: number): number {
  const atMs = value ?? Date.now();
  if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid task-agent timestamp");
  return atMs;
}
function assertAssignmentAllowed(ownerPolicy: OwnerPolicyStore, ownerId: string, todoId: string): void {
  const result = ownerPolicy.evaluate({
    toolName: "task-agent",
    action: "assign",
    principalId: ownerId,
    target: `todo/${todoId}`,
    subsystemDefault: "require_approval",
  });
  if (result.effect !== "allow_autonomous") throw new Error(`Task-agent assignment requires owner allow policy (${result.effect})`);
}
function packageSample(id: string): string {
  return fileURLToPath(new URL(`../../plugin-skills/samples/${id}/1.0.0`, import.meta.url));
}
function projectTemplate(file: string): string {
  return readFileSync(new URL(`../templates/${file}`, import.meta.url), "utf8");
}

export interface ProjectWorkflowInput {
  readonly workflowId: string;
  readonly featureName: string;
  readonly request: string;
  readonly atMs?: number;
  readonly dueInMs?: number;
}
export interface ProjectWorkflowStage {
  readonly id: ProjectWorkflowStageId;
  readonly title: string;
  readonly skillId: string;
  readonly roleId: string;
  readonly todoId: string;
  readonly agentId: string;
  readonly template: string;
  readonly fixturePreview: string;
}

/**
 * Plan the five-stage Spec Kit lifecycle into local todos and parent-only task agents.
 * Every assignment is preflighted against owner policy before any todo or ledger row is written.
 */
export function createSpecKitWorkflow(
  assistant: PersonalAssistant,
  ownerPolicy: OwnerPolicyStore,
  ledger: OutcomeLedger,
  input: ProjectWorkflowInput,
): readonly ProjectWorkflowStage[] {
  const workflowId = requiredText(input.workflowId, "workflow ID", 49);
  if (!ID.test(workflowId)) throw new TypeError("Invalid workflow ID");
  const featureName = requiredText(input.featureName, "feature name", 200);
  const request = requiredText(input.request, "workflow request", 6_000);
  const atMs = now(input.atMs);
  const dueInMs = input.dueInMs ?? 24 * 60 * 60_000;
  if (!Number.isSafeInteger(dueInMs) || dueInMs < 1_000 || dueInMs > 30 * 24 * 60 * 60_000) throw new TypeError("Invalid workflow due interval");
  const dueAtMs = atMs + dueInMs;
  if (!Number.isSafeInteger(dueAtMs)) throw new TypeError("Workflow due timestamp exceeds the safe integer range");
  const ownerId = assistant.snapshot().ownerId;
  const planned = STAGES.map(stage => ({
    stage,
    todoId: `todo-${workflowId}-${stage.id}`,
    agentId: `agent-${workflowId}-${stage.id}`,
  }));

  for (const item of planned) {
    if (!getTaskAgentRole(item.stage.roleId)) throw new Error(`Unknown curated task-agent role '${item.stage.roleId}'`);
    assertAssignmentAllowed(ownerPolicy, ownerId, item.todoId);
    if (assistant.snapshot().todos.some(todo => todo.id === item.todoId) || ledger.getTask(item.todoId)) {
      throw new Error(`Workflow stage '${item.todoId}' already exists`);
    }
  }

  // Load every stage's data-only skill fixture before mutating shared assistant or ledger state.
  const prepared = planned.map(item => {
    const plugin = loadSkillPlugin(packageSample(item.stage.skillId), { mode: "fixture", ownerPolicy });
    const fixture = plugin.tests[0];
    if (!fixture) throw new Error(`Missing fixture for '${item.stage.skillId}'`);
    const preview = runPluginFixture(plugin, fixture, SAMPLE_POLICY).text;
    return { ...item, template: projectTemplate(item.stage.templateFile), preview };
  });

  const output: ProjectWorkflowStage[] = [];
  for (const item of prepared) {
    const { stage, todoId, agentId } = item;
    const role = getTaskAgentRole(stage.roleId)!;
    const stageRequest = `${request}\nFeature: ${featureName}. Stage: ${stage.title}. Required deliverable: ${stage.requiredDeliverable}.`;
    const todo = assistant.createTodo({ id: todoId, title: `${featureName}: ${stage.title}`, request: stageRequest, atMs });
    assistant.setTodoState(todo.id, "in_progress", "Local task-agent workflow planned under owner policy.", atMs);
    const agent = assistant.spawnTaskAgent({
      id: agentId,
      todoId,
      scope: `${role.title}: ${role.summary} Produce only the ${stage.requiredDeliverable} for this todo; use the attached local template and fixture context, report to main, and do not spawn another agent or perform external actions.`,
      atMs,
    });
    ledger.openTask({
      taskId: todoId,
      ownerId,
      requestText: stageRequest,
      requiredDeliverables: [stage.requiredDeliverable],
      dueAtMs,
    });
    ledger.addEvidence(todoId, {
      kind: "tool_receipt",
      summary: `Local todo '${todoId}' and tool-free child agent '${agent.id}' were recorded.`,
      artifactRef: `artifact://task-agent/${agent.id}`,
    });
    ledger.recordAudit({ kind: "task_agent.workflow.stage_assigned", atMs, actor: ownerId, details: {
      workflowId, todoId, agentId, roleId: role.id, skillId: stage.skillId, parent: "main", reportRecipient: "main", canSpawnAgents: false,
    } });
    output.push(Object.freeze({ id: stage.id, title: stage.title, skillId: stage.skillId, roleId: role.id,
      todoId, agentId, template: item.template, fixturePreview: item.preview }));
  }
  return Object.freeze(output);
}

export function recordTaskAgentReport(input: {
  readonly assistant: PersonalAssistant;
  readonly ledger: OutcomeLedger;
  readonly agentId: string;
  readonly summary: string;
  readonly evidenceSummary: string;
  readonly evidenceKind?: EvidenceKind;
  readonly atMs?: number;
}) {
  const agentId = requiredText(input.agentId, "agent ID", 96);
  const summary = requiredText(input.summary, "report summary", 4_000);
  const evidenceSummary = requiredText(input.evidenceSummary, "report evidence", 2_000);
  const agent = input.assistant.snapshot().agents.find(row => row.id === agentId);
  if (!agent) throw new Error("Unknown task agent");
  if (!input.ledger.getTask(agent.todoId)) throw new Error("Task-agent report has no outcome-ledger task");
  const atMs = now(input.atMs);
  const report = input.assistant.reportFromAgent({
    agentId,
    summary,
    evidence: [{ id: `r19-evidence-${randomUUID()}`, kind: input.evidenceKind ?? "command_output", summary: evidenceSummary }],
    atMs,
  });
  input.ledger.addEvidence(agent.todoId, {
    kind: "tool_receipt",
    summary: `Parent received evidence-backed report '${report.id}' from '${agentId}'.`,
    artifactRef: `artifact://assistant-report/${report.id}`,
  });
  input.ledger.recordAudit({ kind: "task_agent.report_received", atMs, actor: input.assistant.snapshot().ownerId,
    details: { todoId: agent.todoId, agentId, reportId: report.id, evidenceKind: input.evidenceKind ?? "command_output" } });
  return report;
}

export function verifyAndCompleteWorkflowStage(input: {
  readonly assistant: PersonalAssistant;
  readonly ledger: OutcomeLedger;
  readonly todoId: string;
  readonly proposedResult: string;
  readonly evidenceSummary: string;
  readonly atMs?: number;
}) {
  const todoId = requiredText(input.todoId, "todo ID", 96);
  const proposedResult = requiredText(input.proposedResult, "proposed result", 4_000);
  const evidenceSummary = requiredText(input.evidenceSummary, "verification evidence", 2_000);
  const todo = input.assistant.snapshot().todos.find(row => row.id === todoId);
  if (!todo || !input.ledger.getTask(todoId)) throw new Error("Workflow stage is missing its todo or ledger task");
  const atMs = now(input.atMs);
  const evidence = { kind: "test_output" as const, summary: evidenceSummary, artifactRef: `artifact://workflow/${todoId}` };
  const result = input.ledger.verifyCompletion({
    taskId: todoId,
    originalRequest: todo.request,
    proposedResult,
    claims: [{ claimId: `result-${todoId}`, statement: proposedResult, tag: "owner-said" }],
    evidence: [evidence],
  });
  if (result.closedState === "done") {
    const evidenceId = `r19-review-${randomUUID()}`;
    const review = input.assistant.recordSelfReview({
      todoId,
      asked: todo.request,
      done: [`Verified stage result: ${proposedResult}`],
      verifiedClaims: [{ claim: `Verified stage result: ${proposedResult}`, evidenceIds: [evidenceId] }],
      evidence: [{ id: evidenceId, kind: "test_output", summary: evidenceSummary }],
      atMs,
    });
    input.assistant.completeTodo(todoId, review.id, atMs);
  } else {
    input.assistant.setTodoState(todoId, "blocked", result.verification.weakSpotReport.summaryText, atMs);
  }
  return result;
}
