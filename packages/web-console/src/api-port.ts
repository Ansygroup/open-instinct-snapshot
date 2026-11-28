// Copyright (c) the project owner
import type { ConsoleApprovalItem, ConsoleAuditItem, ConsoleFinanceSummary, ConsoleLedgerItem, ConsoleReportItem, ConsoleSkillSummary, ConsoleTaskAgentItem, ConsoleTodoItem, ConsoleWakeItem } from "@open-instinct/api-mcp";
import type { ConsoleAction, ConsolePort, ConsoleState, ConsoleTraceNode } from "./index.js";

type Observer = (state: ConsoleState) => void;
const empty: ConsoleState = { chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [], readOnly: true, connection: "connecting" };
const TRACE_KINDS = new Set(["run", "agent", "model", "tool", "guardrail", "fanout", "branch"]);
const TRACE_STATUSES = new Set(["running", "ok", "error", "cancelled"]);
const TRACE_FIELDS = new Set(["spanId", "parentSpanId", "name", "kind", "branchId", "agentId", "startMs", "endMs", "durationMs", "status", "children", "attributes"]);
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
const SNAPSHOT_FIELDS = new Set(["chat", "agents", "timeline", "memory", "approvals", "permissions", "todos", "taskAgents", "reports", "wakes", "audit", "ledger", "traceTree", "finance", "skills"]);
const LEDGER_STATES = new Set(["open", "in_progress", "done", "blocked", "failed"]);
const LEDGER_EVIDENCE_KINDS = new Set(["test_output", "page_snapshot", "tool_receipt", "command_output", "external_confirmation"]);
const LEDGER_FIELDS = new Set(["taskId", "state", "headlineResult", "blockerOrFailureDetail", "nextActionRecommended", "evidence"]);
const FINANCE_FIXTURE_IDS = new Set(["ohlcv-trend-pullback", "ohlcv-gap-and-fade", "ohlcv-volatility-burst", "ohlcv-stale-zero-volume", "ohlcv-sparse-steps"]);
function traceString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}
function actionText(value: unknown, maxLength: number): value is string {
  return traceString(value, maxLength) && !/\0/.test(value);
}
function actionRecipient(value: unknown): value is string {
  return actionText(value, 320) && !/[\r\n]/.test(value);
}
function epochMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 8_640_000_000_000_000;
}
function parseTraceTree(value: unknown): readonly ConsoleTraceNode[] | undefined {
  if (value === undefined) return undefined;
  let count = 0;
  const ids = new Set<string>();
  const walk = (nodes: unknown, depth: number, expectedParent?: string): ConsoleTraceNode[] => {
    if (!Array.isArray(nodes) || nodes.length > 2_000 || depth > 64) throw new Error("Invalid console snapshot");
    return nodes.map(raw => {
      count++;
      if (count > 2_000 || !raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
      const row = raw as Record<string, unknown>;
      if (Object.keys(row).some(key => !TRACE_FIELDS.has(key)) || !traceString(row.spanId, 200) || ids.has(row.spanId) ||
          !traceString(row.name, 500) || typeof row.kind !== "string" || !TRACE_KINDS.has(row.kind) ||
          typeof row.status !== "string" || !TRACE_STATUSES.has(row.status) ||
          typeof row.startMs !== "number" || !Number.isFinite(row.startMs) || row.startMs < 0 || !Array.isArray(row.children)) {
        throw new Error("Invalid console snapshot");
      }
      ids.add(row.spanId);
      if (expectedParent !== undefined && row.parentSpanId !== undefined && row.parentSpanId !== expectedParent) throw new Error("Invalid console snapshot");
      if (row.parentSpanId !== undefined && !traceString(row.parentSpanId, 200)) throw new Error("Invalid console snapshot");
      if (row.branchId !== undefined && !traceString(row.branchId, 200)) throw new Error("Invalid console snapshot");
      if (row.agentId !== undefined && !traceString(row.agentId, 200)) throw new Error("Invalid console snapshot");
      if (row.endMs !== undefined && (typeof row.endMs !== "number" || !Number.isFinite(row.endMs) || row.endMs < row.startMs)) throw new Error("Invalid console snapshot");
      if (row.durationMs !== undefined && (typeof row.durationMs !== "number" || !Number.isFinite(row.durationMs) || row.durationMs < 0)) throw new Error("Invalid console snapshot");
      const children = walk(row.children, depth + 1, row.spanId);
      return {
        spanId: row.spanId, name: row.name, kind: row.kind as ConsoleTraceNode["kind"], status: row.status as ConsoleTraceNode["status"],
        startMs: row.startMs,
        ...(row.parentSpanId === undefined ? {} : { parentSpanId: row.parentSpanId as string }),
        ...(row.branchId === undefined ? {} : { branchId: row.branchId as string }),
        ...(row.agentId === undefined ? {} : { agentId: row.agentId as string }),
        ...(row.endMs === undefined ? {} : { endMs: row.endMs as number }),
        ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs as number }),
        children: Object.freeze(children),
      };
    });
  };
  return Object.freeze(walk(value, 0));
}
function parseLedger(value: unknown): readonly ConsoleLedgerItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !LEDGER_FIELDS.has(key)) || !traceString(row.taskId, 200) ||
        typeof row.state !== "string" || !LEDGER_STATES.has(row.state) || !Array.isArray(row.evidence) || row.evidence.length > 64) {
      throw new Error("Invalid console snapshot");
    }
    for (const key of ["headlineResult", "blockerOrFailureDetail", "nextActionRecommended"]) {
      if (row[key] !== undefined && !traceString(row[key], 2_000)) throw new Error("Invalid console snapshot");
    }
    const evidence = row.evidence.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid console snapshot");
      const proof = item as Record<string, unknown>;
      if (Object.keys(proof).some(key => key !== "kind" && key !== "summary") ||
          typeof proof.kind !== "string" || !LEDGER_EVIDENCE_KINDS.has(proof.kind) || !traceString(proof.summary, 2_000)) {
        throw new Error("Invalid console snapshot");
      }
      return Object.freeze({ kind: proof.kind as ConsoleLedgerItem["evidence"][number]["kind"], summary: proof.summary as string });
    });
    return Object.freeze({
      taskId: row.taskId,
      state: row.state as ConsoleLedgerItem["state"],
      ...(row.headlineResult === undefined ? {} : { headlineResult: row.headlineResult as string }),
      ...(row.blockerOrFailureDetail === undefined ? {} : { blockerOrFailureDetail: row.blockerOrFailureDetail as string }),
      ...(row.nextActionRecommended === undefined ? {} : { nextActionRecommended: row.nextActionRecommended as string }),
      evidence: Object.freeze(evidence),
    });
  }));
}
const APPROVAL_STATUSES = new Set(["pending", "approved", "rejected", "expired", "executed"]);
function parseApprovals(value: unknown): readonly ConsoleApprovalItem[] {
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  const allowed = new Set(["id", "label", "targetType", "status", "exactAction"]);
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !allowed.has(key)) || !traceString(row.id, 200) || ids.has(row.id) || !traceString(row.label, 1_000) ||
        (row.targetType !== undefined && row.targetType !== "approval" && row.targetType !== "skill") ||
        (row.status !== undefined && (typeof row.status !== "string" || !APPROVAL_STATUSES.has(row.status)))) throw new Error("Invalid console snapshot");
    ids.add(row.id as string);
    let exactAction: ConsoleApprovalItem["exactAction"];
    if (row.exactAction !== undefined) {
      if (!row.exactAction || typeof row.exactAction !== "object" || Array.isArray(row.exactAction)) throw new Error("Invalid console snapshot");
      const action = row.exactAction as Record<string, unknown>;
      if (!actionRecipient(action.recipient)) throw new Error("Invalid console snapshot");
      if (action.kind === "owner_message" && Object.keys(action).every(key => ["kind", "recipient", "exactWords"].includes(key)) && actionText(action.exactWords, 8_000)) {
        exactAction = Object.freeze({ kind: "owner_message", recipient: action.recipient, exactWords: action.exactWords });
      } else if (action.kind === "data_share" && Object.keys(action).every(key => ["kind", "recipient", "exactData"].includes(key)) && actionText(action.exactData, 32_000)) {
        exactAction = Object.freeze({ kind: "data_share", recipient: action.recipient, exactData: action.exactData });
      } else if (action.kind === "money" && Object.keys(action).every(key => ["kind", "recipient", "amountMinor", "currency"].includes(key)) &&
          Number.isSafeInteger(action.amountMinor) && Number(action.amountMinor) > 0 && Number(action.amountMinor) <= 10_000_000_000 &&
          typeof action.currency === "string" && /^[A-Z]{3}$/.test(action.currency)) {
        exactAction = Object.freeze({ kind: "money", recipient: action.recipient, amountMinor: Number(action.amountMinor), currency: action.currency });
      } else throw new Error("Invalid console snapshot");
    }
    return Object.freeze({ id: row.id, label: row.label,
      ...(row.targetType === undefined ? {} : { targetType: row.targetType as ConsoleApprovalItem["targetType"] }),
      ...(row.status === undefined ? {} : { status: row.status as ConsoleApprovalItem["status"] }),
      ...(exactAction === undefined ? {} : { exactAction }) });
  }));
}
function parseTodos(value: unknown): readonly ConsoleTodoItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !["id", "title", "state", "updatedAtMs"].includes(key)) || !traceString(row.id, 200) || ids.has(row.id) ||
        !traceString(row.title, 300) || typeof row.state !== "string" || !LEDGER_STATES.has(row.state) ||
        (row.updatedAtMs !== undefined && !epochMs(row.updatedAtMs))) throw new Error("Invalid console snapshot");
    ids.add(row.id);
    return Object.freeze({ id: row.id, title: row.title, state: row.state as ConsoleTodoItem["state"], ...(row.updatedAtMs === undefined ? {} : { updatedAtMs: Number(row.updatedAtMs) }) });
  }));
}
function parseTaskAgents(value: unknown): readonly ConsoleTaskAgentItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    const fields = ["id", "todoId", "parentId", "reportRecipient", "scope", "state", "canSpawnAgents"];
    if (Object.keys(row).length !== fields.length || Object.keys(row).some(key => !fields.includes(key)) || !traceString(row.id, 200) || ids.has(row.id) ||
        !traceString(row.todoId, 200) || row.parentId !== "main" || row.reportRecipient !== "main" || !traceString(row.scope, 2_000) ||
        (row.state !== "active" && row.state !== "reported" && row.state !== "cancelled") || row.canSpawnAgents !== false) throw new Error("Invalid console snapshot");
    ids.add(row.id);
    return Object.freeze({ id: row.id, todoId: row.todoId, parentId: "main" as const, reportRecipient: "main" as const, scope: row.scope, state: row.state, canSpawnAgents: false as const });
  }));
}
function parseReports(value: unknown): readonly ConsoleReportItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !["id", "todoId", "agentId", "summary", "evidence"].includes(key)) || !traceString(row.id, 200) || ids.has(row.id) ||
        !traceString(row.todoId, 200) || !traceString(row.agentId, 200) || !traceString(row.summary, 4_000) || !Array.isArray(row.evidence) || row.evidence.length < 1 || row.evidence.length > 64) throw new Error("Invalid console snapshot");
    ids.add(row.id);
    const evidence = row.evidence.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid console snapshot");
      const proof = item as Record<string, unknown>;
      if (Object.keys(proof).some(key => key !== "kind" && key !== "summary") || typeof proof.kind !== "string" || !LEDGER_EVIDENCE_KINDS.has(proof.kind) || !traceString(proof.summary, 2_000)) throw new Error("Invalid console snapshot");
      return Object.freeze({ kind: proof.kind as ConsoleReportItem["evidence"][number]["kind"], summary: proof.summary as string });
    });
    return Object.freeze({ id: row.id, todoId: row.todoId, agentId: row.agentId, summary: row.summary, evidence: Object.freeze(evidence) });
  }));
}
function parseWakes(value: unknown): readonly ConsoleWakeItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !["id", "kind", "purpose", "status", "nextAtMs", "conditionSummary"].includes(key)) || !traceString(row.id, 200) || ids.has(row.id) ||
        (row.kind !== "once" && row.kind !== "interval" && row.kind !== "cron") || (row.purpose !== "scheduled" && row.purpose !== "follow_up" && row.purpose !== "watcher" && row.purpose !== "proactive") ||
        (row.status !== "scheduled" && row.status !== "completed" && row.status !== "cancelled") || !traceString(row.conditionSummary, 500) ||
        (row.nextAtMs !== undefined && !epochMs(row.nextAtMs))) throw new Error("Invalid console snapshot");
    ids.add(row.id);
    return Object.freeze({ id: row.id, kind: row.kind, purpose: row.purpose, status: row.status, conditionSummary: row.conditionSummary, ...(row.nextAtMs === undefined ? {} : { nextAtMs: Number(row.nextAtMs) }) });
  }));
}
function parseAudit(value: unknown): readonly ConsoleAuditItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 5_000) throw new Error("Invalid console snapshot");
  let previousSeq = 0;
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).some(key => !["seq", "atMs", "type", "hash", "details"].includes(key)) || !Number.isSafeInteger(row.seq) || Number(row.seq) <= previousSeq ||
        !epochMs(row.atMs) || typeof row.type !== "string" || !/^[a-z][a-z0-9_.-]{0,95}$/.test(row.type) ||
        typeof row.hash !== "string" || !/^[a-f0-9]{64}$/.test(row.hash) || (row.details !== undefined && (typeof row.details !== "string" || row.details.length > 4_000))) throw new Error("Invalid console snapshot");
    previousSeq = Number(row.seq);
    const details = typeof row.details === "string" ? row.details.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]").replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]").replace(/\b(?:sk|rk|pk|api|token)_[A-Za-z0-9_-]{16,}\b/gi, "[REDACTED TOKEN]").replace(/\b(api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]") : undefined;
    return Object.freeze({ seq: Number(row.seq), atMs: Number(row.atMs), type: row.type, hash: row.hash, ...(details === undefined ? {} : { details }) });
  }));
}

function parseFinanceSummary(value: unknown): ConsoleFinanceSummary | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid console snapshot");
  const row = value as Record<string, unknown>;
  const fields = new Set(["provenance", "unit", "fixtureId", "backtestStatus", "finalCash", "finalEquity", "maxDrawdown", "sharpe", "sortino", "historicalVaR", "historicalCVaR", "riskGatesPassed", "positions"]);
  if (Object.keys(row).some(key => !fields.has(key)) || row.provenance !== "synthetic-fixture" || row.unit !== "synthetic-unit") throw new Error("Invalid console snapshot");
  if (row.fixtureId !== undefined && (typeof row.fixtureId !== "string" || !FINANCE_FIXTURE_IDS.has(row.fixtureId))) throw new Error("Invalid console snapshot");
  if (row.backtestStatus !== undefined && row.backtestStatus !== "completed" && row.backtestStatus !== "blocked") throw new Error("Invalid console snapshot");
  const numberField = (key: string, min: number, max: number, nullable = false): number | null | undefined => {
    const item = row[key];
    if (item === undefined) return undefined;
    if (nullable && item === null) return null;
    if (typeof item !== "number" || !Number.isFinite(item) || item < min || item > max) throw new Error("Invalid console snapshot");
    return item;
  };
  const finalCash = numberField("finalCash", 0, 1e15) as number | undefined;
  const finalEquity = numberField("finalEquity", 0, 1e15) as number | undefined;
  const maxDrawdown = numberField("maxDrawdown", 0, 1) as number | undefined;
  const sharpe = numberField("sharpe", -100, 100, true) as number | null | undefined;
  const sortino = numberField("sortino", -100, 100, true) as number | null | undefined;
  const historicalVaR = numberField("historicalVaR", 0, 1, true) as number | null | undefined;
  const historicalCVaR = numberField("historicalCVaR", 0, 1, true) as number | null | undefined;
  if (row.riskGatesPassed !== undefined && typeof row.riskGatesPassed !== "boolean") throw new Error("Invalid console snapshot");
  let positions: ConsoleFinanceSummary["positions"];
  if (row.positions !== undefined) {
    if (!Array.isArray(row.positions) || row.positions.length > 100) throw new Error("Invalid console snapshot");
    positions = Object.freeze(row.positions.map(position => {
      if (!position || typeof position !== "object" || Array.isArray(position)) throw new Error("Invalid console snapshot");
      const item = position as Record<string, unknown>;
      if (Object.keys(item).some(key => key !== "assetId" && key !== "quantity") || typeof item.assetId !== "string" || !/^SIM-[A-Z0-9-]{1,31}$/.test(item.assetId) ||
          !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 1_000_000) throw new Error("Invalid console snapshot");
      return Object.freeze({ assetId: item.assetId, quantity: Number(item.quantity) });
    }));
  }
  return Object.freeze({ provenance: "synthetic-fixture", unit: "synthetic-unit",
    ...(row.fixtureId === undefined ? {} : { fixtureId: row.fixtureId as string }),
    ...(row.backtestStatus === undefined ? {} : { backtestStatus: row.backtestStatus as ConsoleFinanceSummary["backtestStatus"] }),
    ...(finalCash === undefined ? {} : { finalCash }), ...(finalEquity === undefined ? {} : { finalEquity }),
    ...(maxDrawdown === undefined ? {} : { maxDrawdown }), ...(sharpe === undefined ? {} : { sharpe }), ...(sortino === undefined ? {} : { sortino }),
    ...(historicalVaR === undefined ? {} : { historicalVaR }), ...(historicalCVaR === undefined ? {} : { historicalCVaR }),
    ...(row.riskGatesPassed === undefined ? {} : { riskGatesPassed: row.riskGatesPassed as boolean }), ...(positions === undefined ? {} : { positions }) });
}
const SKILL_FIELDS = new Set(["id", "version", "title", "summary", "repository", "license", "mode"]);
function parseSkills(value: unknown): readonly ConsoleSkillSummary[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 100) throw new Error("Invalid console snapshot");
  const ids = new Set<string>();
  return Object.freeze(value.map(raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid console snapshot");
    const row = raw as Record<string, unknown>;
    if (Object.keys(row).length !== SKILL_FIELDS.size || Object.keys(row).some(key => !SKILL_FIELDS.has(key)) ||
        typeof row.id !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(row.id) || ids.has(row.id) ||
        typeof row.version !== "string" || !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(row.version) ||
        !traceString(row.title, 120) || !traceString(row.summary, 280) ||
        typeof row.repository !== "string" || row.repository.length > 100 || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(row.repository) ||
        (row.license !== "MIT" && row.license !== "Apache-2.0") || row.mode !== "data-only-fixture") {
      throw new Error("Invalid console snapshot");
    }
    ids.add(row.id);
    return Object.freeze({ id: row.id, version: row.version, title: row.title, summary: row.summary, repository: row.repository,
      license: row.license as ConsoleSkillSummary["license"], mode: "data-only-fixture" as const });
  }));
}
function parseSnapshot(value: unknown): ConsoleState {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid console snapshot");
  const snapshot = value as Record<string, unknown>;
  if (Object.keys(snapshot).some(key => !SNAPSHOT_FIELDS.has(key))) throw new Error("Invalid console snapshot");
  const keys: Record<string, { required: readonly string[]; allowed: readonly string[]; limits: Readonly<Record<string, number>> }> = {
    chat: { required: ["speaker", "text"], allowed: ["speaker", "text"], limits: { speaker: 120, text: 4_000 } },
    agents: { required: ["id", "state"], allowed: ["id", "state", "parentId"], limits: { id: 200, state: 80, parentId: 200 } },
    timeline: { required: ["at", "event"], allowed: ["at", "event"], limits: { at: 120, event: 500 } },
    memory: { required: ["note", "why"], allowed: ["note", "why"], limits: { note: 4_000, why: 4_000 } },
    approvals: { required: ["id", "label"], allowed: ["id", "label", "targetType", "status", "exactAction"], limits: { id: 200, label: 1_000 } },
    permissions: { required: ["id", "label"], allowed: ["id", "label"], limits: { id: 200, label: 1_000 } },
  };
  for (const [key, schema] of Object.entries(keys)) {
    const items = snapshot[key];
    if (!Array.isArray(items) || items.length > 5_000 || !items.every(candidate => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
      const row = candidate as Record<string, unknown>;
      return !Object.keys(row).some(field => !schema.allowed.includes(field)) &&
        schema.required.every(field => traceString(row[field], schema.limits[field]!)) &&
        Object.keys(row).every(field => {
          if (schema.required.includes(field)) return true;
          if (field in schema.limits) return row[field] === undefined || traceString(row[field], schema.limits[field]!);
          return key === "approvals" && ["targetType", "status", "exactAction"].includes(field);
        });
    })) throw new Error("Invalid console snapshot");
  }
  const approvals = parseApprovals(snapshot.approvals);
  const todos = parseTodos(snapshot.todos);
  const taskAgents = parseTaskAgents(snapshot.taskAgents);
  const reports = parseReports(snapshot.reports);
  const wakes = parseWakes(snapshot.wakes);
  const audit = parseAudit(snapshot.audit);
  const ledger = parseLedger(snapshot.ledger);
  const traceTree = parseTraceTree(snapshot.traceTree);
  const finance = parseFinanceSummary(snapshot.finance);
  const skills = parseSkills(snapshot.skills);
  return {
    chat: snapshot.chat as ConsoleState["chat"], agents: snapshot.agents as ConsoleState["agents"],
    timeline: snapshot.timeline as ConsoleState["timeline"], memory: snapshot.memory as ConsoleState["memory"],
    approvals, permissions: snapshot.permissions as ConsoleState["permissions"],
    ...(todos === undefined ? {} : { todos }), ...(taskAgents === undefined ? {} : { taskAgents }),
    ...(reports === undefined ? {} : { reports }), ...(wakes === undefined ? {} : { wakes }), ...(audit === undefined ? {} : { audit }),
    ...(ledger === undefined ? {} : { ledger }), ...(traceTree === undefined ? {} : { traceTree }),
    ...(finance === undefined ? {} : { finance }), ...(skills === undefined ? {} : { skills }), readOnly: true,
  };
}

/** Read-only live snapshot port. Prefer same-origin URLs in browser; no auth token is persisted. */
export class ApiConsolePort implements ConsolePort {
  #state: ConsoleState = empty;
  #fingerprint?: string;
  #etag?: string;
  readonly #listeners = new Set<Observer>();
  #timer?: ReturnType<typeof setInterval>;
  #active?: Promise<void>;
  readonly #base: string;
  readonly #busy = new Set<string>();
  readonly #request: typeof fetch;
  constructor(private readonly options: { bearer: string; ownerToken?: string; loopbackOrigin?: string; intervalMs?: number; fetch?: typeof fetch; onError?: (error: unknown) => void }) {
    if (!options.bearer || /\s/.test(options.bearer)) throw new Error("Set a local API bearer");
    if (options.loopbackOrigin) {
      const url = new URL(options.loopbackOrigin);
      if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.origin !== options.loopbackOrigin) throw new Error("Expected an exact IPv4 loopback origin");
    }
    const interval = options.intervalMs ?? 1000;
    if (!Number.isSafeInteger(interval) || interval < 50 || interval > 60_000) throw new Error("Invalid console polling interval");
    this.#base = options.loopbackOrigin ?? "";
    this.#request = options.fetch ?? globalThis.fetch.bind(globalThis);
  }
  snapshot() { return structuredClone(this.#state); }
  subscribe(listener: Observer) {
    this.#listeners.add(listener);
    if (!this.#timer) {
      this.#timer = setInterval(() => this.#poll(), this.options.intervalMs ?? 1000);
      this.#poll();
    }
    return () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size && this.#timer) { clearInterval(this.#timer); this.#timer = undefined; }
    };
  }
  dispatch(action?: ConsoleAction): Promise<void> {
    if (!this.options.ownerToken || !action || (action.kind !== "approve" && action.kind !== "reject")) throw new Error("Live console action is read-only without owner authentication");
    const type = action.targetType === "skill" ? "skill" : "approval";
    const key = JSON.stringify([type, action.id]);
    if (this.#busy.has(key)) throw new Error("Decision already in flight");
    this.#busy.add(key);
    return this.#sendDecision({ type, id: action.id, choice: action.kind }).finally(() => { this.#busy.delete(key); });
  }
  async #sendDecision(input: { type: "approval" | "skill"; id: string; choice: "approve" | "reject" }) {
    const post = (path: string, body: unknown) => this.#request(`${this.#base}${path}`, {
      method: "POST", signal: AbortSignal.timeout(5_000), redirect: "error", cache: "no-store", credentials: "omit",
      headers: { authorization: `Bearer ${this.options.bearer}`, "x-oi-owner-token": this.options.ownerToken!, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const response = await post("/owner/challenge", input);
    if (!response.ok) throw new Error(`Owner challenge failed (${response.status})`);
    const { nonce } = await response.json() as { nonce?: unknown };
    if (typeof nonce !== "string" || !/^[\w-]{32}$/.test(nonce)) throw new Error("Invalid owner challenge");
    const decision = await post("/owner/decision", { ...input, nonce });
    if (!decision.ok) throw new Error(`Owner decision failed (${decision.status})`);
    if (this.#active) await this.#active.catch(() => {});
    await this.refresh().catch(() => {}); // a refresh failure cannot undo a committed decision
  }
  #poll() { void this.refresh().catch(error => { try { this.options.onError?.(error); } catch { /* observer error */ } }); }
  refresh(): Promise<void> {
    if (!this.#active) this.#active = this.#read().finally(() => { this.#active = undefined; });
    return this.#active;
  }
  #publish(state: ConsoleState) {
    this.#state = state;
    for (const listener of this.#listeners) listener(this.snapshot());
  }
  async #read() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await this.#request(`${this.#base}/console/state`, { headers: { authorization: `Bearer ${this.options.bearer}`, ...(this.#etag ? { "if-none-match": this.#etag } : {}) }, signal: controller.signal,
        redirect: "error", cache: "no-store", credentials: "omit" });
      if (response.status === 304 && this.#etag) {
        if (this.#state.connection !== "current") this.#publish({ ...this.#state, connection: "current" });
        return;
      }
      if (!response.ok) throw new Error(`Console request failed (${response.status})`);
      const body = await response.text();
      if (body.length > MAX_SNAPSHOT_BYTES || new TextEncoder().encode(body).byteLength > MAX_SNAPSHOT_BYTES) throw new Error("Invalid console snapshot");
      let payload: unknown;
      try { payload = JSON.parse(body); } catch { throw new Error("Invalid console snapshot"); }
      const parsed = { ...parseSnapshot(payload), ownerActions: Boolean(this.options.ownerToken) };
      this.#etag = response.headers.get("etag") ?? undefined;
      const fingerprint = this.#etag ?? JSON.stringify(parsed);
      if (fingerprint === this.#fingerprint && this.#state.connection === "current") return;
      this.#fingerprint = fingerprint;
      this.#publish({ ...parsed, connection: "current" });
    } catch (error) {
      if (this.#state.connection !== "unavailable") this.#publish({ ...this.#state, connection: "unavailable" });
      throw error;
    } finally { clearTimeout(timer); }
  }
}
