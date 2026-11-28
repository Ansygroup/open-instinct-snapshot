// Copyright (c) the project owner
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type RequestListener } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { getFinanceFixture, type EventDrivenBacktestResult } from "@open-instinct/finance-fixtures";

import { OwnerDecisionService } from "./owner-decisions.js";
export * from "./owner-decisions.js";

export const LOOPBACK = "127.0.0.1";
export const PLACEHOLDER_BEARER = "LOCAL_TEST_TOKEN_PLACEHOLDER";
const MAX_BODY = 32 * 1024;
const PROTOCOL = "2025-03-26";
export interface ToolInfo { readonly name: string; readonly description: string; readonly inputSchema: { readonly type: "object"; readonly properties?: Record<string, unknown> } }
export interface ConsoleTraceSpan {
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: "run" | "agent" | "model" | "tool" | "guardrail" | "fanout" | "branch";
  readonly branchId?: string;
  readonly agentId?: string;
  readonly startMs: number;
  readonly endMs?: number;
  readonly durationMs?: number;
  readonly status: "running" | "ok" | "error" | "cancelled";
  readonly children: readonly ConsoleTraceSpan[];
}
export type ConsoleLedgerTaskState = "open" | "in_progress" | "done" | "blocked" | "failed";
export type ConsoleLedgerEvidenceKind = "test_output" | "page_snapshot" | "tool_receipt" | "command_output" | "external_confirmation";
export interface ConsoleLedgerEvidence {
  readonly kind: ConsoleLedgerEvidenceKind;
  readonly summary: string;
}
export interface ConsoleLedgerItem {
  readonly taskId: string;
  readonly state: ConsoleLedgerTaskState;
  readonly headlineResult?: string;
  readonly blockerOrFailureDetail?: string;
  readonly nextActionRecommended?: string;
  readonly evidence: readonly ConsoleLedgerEvidence[];
}
export interface ConsoleFinancePosition {
  readonly assetId: string;
  readonly quantity: number;
}
export interface ConsoleFinanceSummary {
  readonly provenance: "synthetic-fixture";
  readonly unit: "synthetic-unit";
  readonly fixtureId?: string;
  readonly backtestStatus?: "completed" | "blocked";
  readonly finalCash?: number;
  readonly finalEquity?: number;
  readonly maxDrawdown?: number;
  readonly sharpe?: number | null;
  readonly sortino?: number | null;
  readonly historicalVaR?: number | null;
  readonly historicalCVaR?: number | null;
  readonly riskGatesPassed?: boolean;
  readonly positions?: readonly ConsoleFinancePosition[];
}
export interface ConsoleSkillSummary {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly summary: string;
  readonly repository: string;
  readonly license: "MIT" | "Apache-2.0";
  readonly mode: "data-only-fixture";
}

/** Project only bounded synthetic result fields into the console's read-only summary shape. */
export function toConsoleFinanceSummary(fixtureId: string, result: EventDrivenBacktestResult): ConsoleFinanceSummary {
  const fixture = getFinanceFixture(fixtureId);
  if (!fixture || fixture.kind !== "ohlcv" || !result || result.provenance !== "synthetic-fixture" || result.unit !== "synthetic-unit" ||
      !/^SIM-[A-Z0-9-]{1,31}$/.test(result.assetId) || !result.ledger || !result.metrics || !result.riskGate ||
      !Number.isFinite(result.ledger.cash) || result.ledger.cash < 0 || result.ledger.cash > 1e15 ||
      !Array.isArray(result.equityCurve) || result.equityCurve.length < 2 || result.equityCurve.length > 1_000_000 ||
      !Number.isFinite(result.equityCurve.at(-1)?.equity) || result.equityCurve.at(-1)!.equity <= 0 || result.equityCurve.at(-1)!.equity > 1e15 ||
      !Number.isFinite(result.metrics.maxDrawdown) || result.metrics.maxDrawdown < 0 || result.metrics.maxDrawdown > 1 ||
      !(result.metrics.sharpe === null || (Number.isFinite(result.metrics.sharpe) && Math.abs(result.metrics.sharpe) <= 100)) ||
      !(result.metrics.sortino === null || (Number.isFinite(result.metrics.sortino) && Math.abs(result.metrics.sortino) <= 100)) ||
      !(result.metrics.historicalVaR === null || (Number.isFinite(result.metrics.historicalVaR) && result.metrics.historicalVaR >= 0 && result.metrics.historicalVaR <= 1)) ||
      !(result.metrics.historicalCVaR === null || (Number.isFinite(result.metrics.historicalCVaR) && result.metrics.historicalCVaR >= 0 && result.metrics.historicalCVaR <= 1)) ||
      typeof result.riskGate.passed !== "boolean") throw new TypeError("Invalid synthetic finance backtest result");
  const positionEntries = Object.entries(result.ledger.positions);
  if (positionEntries.length > 100) throw new TypeError("Invalid synthetic finance positions");
  const positions = positionEntries.map(([assetId, quantity]) => {
    if (!/^SIM-[A-Z0-9-]{1,31}$/.test(assetId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) {
      throw new TypeError("Invalid synthetic finance position");
    }
    return Object.freeze({ assetId, quantity });
  }).sort((left, right) => left.assetId.localeCompare(right.assetId));
  return Object.freeze({ provenance: "synthetic-fixture", unit: "synthetic-unit", fixtureId: fixture.id, backtestStatus: "completed",
    finalCash: result.ledger.cash, finalEquity: result.equityCurve.at(-1)!.equity, maxDrawdown: result.metrics.maxDrawdown,
    sharpe: result.metrics.sharpe, sortino: result.metrics.sortino, historicalVaR: result.metrics.historicalVaR,
    historicalCVaR: result.metrics.historicalCVaR, riskGatesPassed: result.riskGate.passed, positions: Object.freeze(positions) });
}

export type ConsoleApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "executed";
export type ConsoleExactAction =
  | { readonly kind: "owner_message"; readonly recipient: string; readonly exactWords: string }
  | { readonly kind: "data_share"; readonly recipient: string; readonly exactData: string }
  | { readonly kind: "money"; readonly recipient: string; readonly amountMinor: number; readonly currency: string };
export interface ConsoleApprovalItem {
  readonly id: string;
  readonly label: string;
  readonly targetType?: "approval" | "skill";
  readonly status?: ConsoleApprovalStatus;
  readonly exactAction?: ConsoleExactAction;
}
export interface ConsoleTodoItem {
  readonly id: string;
  readonly title: string;
  readonly state: ConsoleLedgerTaskState;
  readonly updatedAtMs?: number;
}
export interface ConsoleTaskAgentItem {
  readonly id: string;
  readonly todoId: string;
  readonly parentId: "main";
  readonly reportRecipient: "main";
  readonly scope: string;
  readonly state: "active" | "reported" | "cancelled";
  readonly canSpawnAgents: false;
}
export interface ConsoleReportItem {
  readonly id: string;
  readonly todoId: string;
  readonly agentId: string;
  readonly summary: string;
  readonly evidence: readonly ConsoleLedgerEvidence[];
}
export interface ConsoleWakeItem {
  readonly id: string;
  readonly kind: "once" | "interval" | "cron";
  readonly purpose: "scheduled" | "follow_up" | "watcher" | "proactive";
  readonly status: "scheduled" | "completed" | "cancelled";
  readonly nextAtMs?: number;
  readonly conditionSummary: string;
}
export interface ConsoleAuditItem {
  readonly seq: number;
  readonly atMs: number;
  readonly type: string;
  readonly hash: string;
  readonly details?: string;
}
export interface ConsoleSnapshot {
  readonly chat: readonly { speaker: string; text: string }[];
  readonly agents: readonly { id: string; state: string; parentId?: string }[];
  readonly timeline: readonly { at: string; event: string }[];
  readonly memory: readonly { note: string; why: string }[];
  readonly approvals: readonly ConsoleApprovalItem[];
  readonly permissions: readonly { id: string; label: string }[];
  readonly todos?: readonly ConsoleTodoItem[];
  readonly taskAgents?: readonly ConsoleTaskAgentItem[];
  readonly reports?: readonly ConsoleReportItem[];
  readonly wakes?: readonly ConsoleWakeItem[];
  readonly audit?: readonly ConsoleAuditItem[];
  readonly ledger?: readonly ConsoleLedgerItem[];
  readonly traceTree?: readonly ConsoleTraceSpan[];
  /** Optional offline synthetic-finance summary; it is not a live account or broker view. */
  readonly finance?: ConsoleFinanceSummary;
  /** Optional catalog of inert, data-only skill examples; no skill is executable from this projection. */
  readonly skills?: readonly ConsoleSkillSummary[];
}
export interface CatalogOptions {
  snapshot?: () => ConsoleSnapshot;
  ownerDecisions?: OwnerDecisionService;
  network?: { authority: string; ownerPolicy: OwnerPolicyStore };
}
export interface CatalogRequest {
  readonly method: string; readonly path: string; readonly remoteAddress: string;
  readonly host: string; readonly authorization?: string; readonly ownerToken?: string; readonly origin?: string; readonly ifNoneMatch?: string; readonly body?: string;
}
export interface CatalogResponse { readonly status: number; readonly body?: unknown; readonly contentType?: string; readonly headers?: Readonly<Record<string, string>> }
export type CatalogHandler = (req: CatalogRequest) => CatalogResponse;

/** The exact same handler is exercised by the fixture transport and HTTP adapter. */
export function createCatalog(tools: readonly ToolInfo[], token = PLACEHOLDER_BEARER, options: CatalogOptions = {}): CatalogHandler {
  if (!token || /\s/.test(token)) throw new Error("Invalid local token setting");
  const expected = createHash("sha256").update(`Bearer ${token}`).digest();
  const snapshot = structuredClone(tools);
  let lastView: { body: string; etag: string } | undefined;
  return (req) => {
    const network = options.network;
    const trusted = network
      ? network.ownerPolicy.allowsApiNetworkExposure() && req.host === network.authority
      : req.remoteAddress === LOOPBACK && /^127\.0\.0\.1(?::[0-9]{1,5})?$/.test(req.host);
    const scheme = network ? "https" : "http";
    if (!trusted || (req.origin !== undefined && req.origin !== `${scheme}://${req.host}`)) {
      return { status: 403, body: { error: "untrusted host or origin" } };
    }
    const actual = createHash("sha256").update(req.authorization ?? "").digest();
    if (!timingSafeEqual(expected, actual)) {
      return { status: 401, body: { error: "bearer required" } };
    }
    if (req.method === "GET" && req.path === "/tools") return { status: 200, body: { tools: structuredClone(snapshot) } };
    if (req.method === "GET" && req.path === "/console/state" && options.snapshot) {
      const current = options.snapshot();
      const body = JSON.stringify(current);
      if (!lastView || lastView.body !== body) lastView = { body, etag: `W/"${createHash("sha256").update(body).digest("base64url")}"` };
      const headers = { etag: lastView.etag };
      if (req.ifNoneMatch === lastView.etag) return { status: 304, headers };
      return { status: 200, body: current, headers };
    }
    if (req.method === "POST" && (req.path === "/owner/challenge" || req.path === "/owner/decision")) {
      if (!options.ownerDecisions) return { status: 404 };
      if (Buffer.byteLength(req.body ?? "") > MAX_BODY) return { status: 413 };
      let input: unknown;
      try { input = JSON.parse(req.body ?? ""); } catch { return { status: 400, body: { error: "Invalid JSON" } }; }
      return options.ownerDecisions.handle(req.path === "/owner/challenge" ? "challenge" : "decision", req.ownerToken, input);
    }
    if (req.method !== "POST" || req.path !== "/mcp") return { status: 404, body: { error: "not found" } };
    if (Buffer.byteLength(req.body ?? "") > MAX_BODY) return { status: 413 };
    const result = (id: unknown, payload: object): CatalogResponse => ({ status: 200, body: { jsonrpc: "2.0", id, ...payload } });
    const error = (id: unknown, code: number, message: string) => result(id, { error: { code, message } });
    let raw: unknown;
    try { raw = JSON.parse(req.body ?? ""); } catch { return error(null, -32700, "Parse error"); }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return error(null, -32600, "Invalid request");
    const msg = raw as Record<string, unknown>;
    const id = msg.id;
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string" ||
        (id !== undefined && typeof id !== "string" && typeof id !== "number")) return error(null, -32600, "Invalid request");
    if (id === undefined) return { status: 202 };
    if (msg.method === "initialize") return result(id, { result: { protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "open-instinct-local", version: "0.1.0" } } });
    if (msg.method === "tools/list") return result(id, { result: { tools: structuredClone(snapshot) } });
    if (options.ownerDecisions && (msg.method === "owner/challenge" || msg.method === "owner/decision")) {
      const reply = options.ownerDecisions.handle(msg.method === "owner/challenge" ? "challenge" : "decision", req.ownerToken, msg.params);
      return reply.status === 200 ? result(id, { result: reply.body }) : error(id, -32000, `Owner request rejected (${reply.status})`);
    }
    if (msg.method === "ping") return result(id, { result: {} });
    return error(id, -32601, "Method not found");
  };
}

export class MockCatalogTransport {
  constructor(private readonly handle: CatalogHandler) {}
  request(req: Omit<CatalogRequest, "remoteAddress" | "host"> & Partial<Pick<CatalogRequest, "remoteAddress" | "host">>): CatalogResponse {
    return this.handle({ remoteAddress: LOOPBACK, host: LOOPBACK, ...req });
  }
}

/** Explicit opt-in. Merely importing the module never opens a socket. */
function listener(handle: CatalogHandler, loopback: boolean): RequestListener {
  return async (req, res) => {
    if (loopback && req.headers.host !== `${LOOPBACK}:${req.socket.localPort}` &&
        !(req.socket.localPort === 80 && req.headers.host === LOOPBACK)) {
      res.writeHead(403).end(); return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_BODY) {
          res.writeHead(413, { connection: "close" }).end();
          return;
        }
        chunks.push(bytes);
      }
      const result = handle({ method: req.method ?? "", path: req.url ?? "", remoteAddress: req.socket.remoteAddress ?? "",
        host: req.headers.host ?? "", authorization: req.headers.authorization, origin: req.headers.origin, ifNoneMatch: typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"] : undefined, ownerToken: typeof req.headers["x-oi-owner-token"] === "string" ? req.headers["x-oi-owner-token"] : undefined,
        body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(result.status, { "content-type": result.contentType ?? "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...result.headers });
      res.end(result.body === undefined ? undefined : result.contentType && typeof result.body === "string" ? result.body : JSON.stringify(result.body));
    } catch {
      if (!res.headersSent) res.writeHead(400).end();
      else res.destroy();
    }
  };
}

export function listenLoopback(handle: CatalogHandler, port: number) {
  return createServer({ requestTimeout: 15_000, headersTimeout: 5_000 }, listener(handle, true)).listen(port, LOOPBACK);
}

/** Owner opt-in plus explicitly configured TLS for non-loopback. No credentials are embedded. */
export function listenConfiguredCatalog(options: { tools: readonly ToolInfo[]; port: number; snapshot?: () => ConsoleSnapshot;
  ownerPolicy: OwnerPolicyStore; ownerDecisions?: ConstructorParameters<typeof OwnerDecisionService>[1]; env?: Readonly<Record<string, string | undefined>> }) {
  const env = options.env ?? process.env;
  const token = env.OI_API_BEARER_TOKEN;
  if (!token) throw new Error("Set OI_API_BEARER_TOKEN");
  const bind = env.OI_API_BIND_ADDRESS ?? LOOPBACK;
  const ownerToken = env.OI_API_OWNER_TOKEN;
  if (options.ownerDecisions && (!ownerToken || ownerToken === token)) throw new Error("Set a distinct OI_API_OWNER_TOKEN");
  const ownerDecisions = options.ownerDecisions && ownerToken ? new OwnerDecisionService(ownerToken, options.ownerDecisions) : undefined;
  if (bind === LOOPBACK) return listenLoopback(createCatalog(options.tools, token, { snapshot: options.snapshot, ownerDecisions }), options.port);
  if (!options.ownerPolicy.allowsApiNetworkExposure()) throw new Error("Owner has not enabled non-loopback exposure");
  const authority = env.OI_API_PUBLIC_AUTHORITY;
  const cert = env.OI_API_TLS_CERT_PATH;
  const key = env.OI_API_TLS_KEY_PATH;
  if (!isIP(bind) || !authority || !/^[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$/.test(authority) || !cert || !key || token === PLACEHOLDER_BEARER || ownerToken === "LOCAL_OWNER_TOKEN_PLACEHOLDER") {
    throw new Error("Non-loopback requires explicit address, public authority, TLS paths and a non-placeholder bearer");
  }
  const handle = createCatalog(options.tools, token, { snapshot: options.snapshot, ownerDecisions, network: { authority, ownerPolicy: options.ownerPolicy } });
  return createTlsServer({ cert: readFileSync(cert), key: readFileSync(key), minVersion: "TLSv1.2", requestTimeout: 15_000, headersTimeout: 5_000 }, listener(handle, false)).listen(options.port, bind);
}
