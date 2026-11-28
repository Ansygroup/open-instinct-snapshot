// Copyright (c) the project owner
import type { ConsoleSnapshot } from "@open-instinct/api-mcp";
import type { AssistantSnapshot } from "@open-instinct/personal-assistant";

/** Bounded read-only projection of local assistant state; it performs no API calls or writes. */
function last<T>(items: readonly T[], max: number): readonly T[] { return items.slice(-max); }
function cap(value: string, max: number): string { return value.length <= max ? value : `${value.slice(0, max - 1)}…`; }
const ROW_LIMITS = Object.freeze({ messages: 200, agents: 200, timeline: 500, approvals: 100, grants: 100, todos: 250, reports: 100, wakes: 250, audit: 500 });

export function toConsoleAssistantSnapshot(snapshot: AssistantSnapshot, nowMs: number): ConsoleSnapshot {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > 8_640_000_000_000_000) throw new TypeError("Invalid projection clock");
  const approvals = last(snapshot.approvals, ROW_LIMITS.approvals).map(approval => ({
    id: approval.id,
    label: approval.action.kind === "owner_message" ? `Owner message to ${approval.action.recipient}` :
      approval.action.kind === "data_share" ? `Data share to ${approval.action.recipient}` : `Money action to ${approval.action.recipient}`,
    targetType: "approval" as const,
    status: approval.status,
    exactAction: structuredClone(approval.action),
  }));
  const activeGrants = last(snapshot.grants.filter(grant => grant.revokedAtMs === undefined && nowMs < grant.expiresAtMs), ROW_LIMITS.grants);
  return Object.freeze({
    chat: Object.freeze(last(snapshot.messages, ROW_LIMITS.messages).map(message => Object.freeze({ speaker: message.role === "owner" ? "Owner" : "Assistant", text: cap(message.text, 4_000) }))),
    agents: Object.freeze(last(snapshot.agents, ROW_LIMITS.agents).map(agent => Object.freeze({ id: agent.id, parentId: agent.parentId, state: agent.state }))),
    timeline: Object.freeze(last(snapshot.audit, ROW_LIMITS.timeline).map(event => Object.freeze({ at: new Date(event.atMs).toISOString(), event: event.type }))),
    memory: Object.freeze(last(snapshot.memory, 100).map(memory => Object.freeze({
      note: cap(`${memory.key}: ${memory.value}`, 4_000),
      why: `${memory.source} · ${memory.speaker}${memory.conversationId ? ` · ${memory.conversationId}` : ""} · confidence ${Math.round(memory.effectiveConfidence * 100)}%`,
    }))),
    approvals: Object.freeze(approvals),
    permissions: Object.freeze(activeGrants.map(grant => Object.freeze({ id: grant.id, label: `${grant.label} — ${grant.actionKind} → ${grant.recipient}` }))),
    todos: Object.freeze(last(snapshot.todos, ROW_LIMITS.todos).map(todo => Object.freeze({ id: todo.id, title: cap(todo.title, 300), state: todo.state, updatedAtMs: todo.updatedAtMs }))),
    taskAgents: Object.freeze(last(snapshot.agents, ROW_LIMITS.agents).map(agent => Object.freeze({ id: agent.id, todoId: agent.todoId, parentId: "main" as const, reportRecipient: "main" as const, scope: cap(agent.scope, 1_000), state: agent.state, canSpawnAgents: false as const }))),
    reports: Object.freeze(last(snapshot.reports, ROW_LIMITS.reports).map(report => Object.freeze({
      id: report.id, todoId: report.todoId, agentId: report.agentId, summary: cap(report.summary, 2_000),
      evidence: Object.freeze(report.evidence.slice(0, 16).map(evidence => Object.freeze({ kind: evidence.kind, summary: cap(evidence.summary, 1_000) }))),
    }))),
    wakes: Object.freeze(last(snapshot.wakes, ROW_LIMITS.wakes).map(wake => Object.freeze({
      id: wake.id, kind: wake.kind, purpose: wake.purpose, status: wake.status,
      ...(wake.nextAtMs === undefined ? {} : { nextAtMs: wake.nextAtMs }),
      conditionSummary: wake.condition.kind === "always" ? "Always" : `Todo ${wake.condition.todoId} state is ${wake.condition.equals}`,
    }))),
    audit: Object.freeze(last(snapshot.audit, ROW_LIMITS.audit).map(event => Object.freeze({ seq: event.seq, atMs: event.atMs, type: event.type, hash: event.hash }))),
  });
}
