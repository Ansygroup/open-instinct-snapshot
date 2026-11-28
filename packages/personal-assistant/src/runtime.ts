// Copyright (c) the project owner
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { InMemoryBackend, MemoryStore, type MemoryCategory, type MemorySource } from "@open-instinct/memory-evolve";
import { exactExternalActionHash, normalizeExactExternalAction, type ExactExternalAction } from "@open-instinct/owner-policy";
import { canonicalJson, FileJournal, GENESIS_HASH, type JournalEvent } from "./journal.js";
import { OwnerMemoryStore } from "./owner-memory.js";
import { redactAuditData } from "./audit-redaction.js";
import type {
  AgentReport, AgentState, ApprovalRecord, AssistantMemoryFact, AssistantSnapshot, AuditChainResult, ConversationMessage,
  DailyBriefing, DailyBriefingMemoryHighlight, DailyBriefingTask, EventWatcher, EvidenceKind, EvidenceRecord, ExactGrantRecord,
  FakeChannel, FakeEvent, InboundMessage, MemorySearchResult, OwnerMemoryAddResult, OwnerMemoryDraft, OwnerMemoryEntry,
  OwnerMemoryInput, OwnerMemoryQueryOptions, OwnerMemoryRetrievalResult, OwnerMemorySource, PersonalAssistantOptions,
  ProactiveWakeHandler, QuietHoursSetting,
  RememberInput, RoundSelfReview, SelfReview, StandingInstructionConflict, StandingInstructionContext, StandingInstructionRecord,
  StandingInstructionScope, StandingInstructionSpec, StandingInstructionUseResult, TaskAgentRecord, TodoRecord, TodoState,
  VerifiedClaim, WakeAction, WakeCondition, WakeHandler, WakeKind, WakeOccurrence, WakePurpose, WakeRecord, WakeSpec,
} from "./types.js";

const TODO_STATES = new Set<TodoState>(["open", "in_progress", "done", "blocked", "failed"]);
const CHANNELS = new Set<FakeChannel>(["chat", "message", "voice", "email", "app", "whatsapp"]);
const EVIDENCE_KINDS = new Set<EvidenceKind>(["test_output", "page_snapshot", "tool_receipt", "command_output", "external_confirmation"]);
const MEMORY_CATEGORIES = new Set<MemoryCategory>(["preference", "profile", "relationship", "routine", "constraint", "fact"]);
const MEMORY_SOURCES = new Set<MemorySource>(["user_correction", "owner_explicit", "tool_observation", "conversation_inferred"]);
const IANA_TIME_ZONES = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const SHORT_TEXT = 4_000;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const GENESIS_EXPORT_HASH = "0".repeat(64);

type Payload = Record<string, unknown>;
type OccurrenceResult = { readonly attempted: number; readonly completed: number; readonly failures: readonly { readonly wakeId: string; readonly error: string }[] };
type EventEffect = { readonly approvalId: string; readonly effectId: string; readonly status: "pending" | "completed"; readonly receipt?: unknown };
export interface PendingWork {
  readonly openTodoIds: readonly string[];
  readonly activeAgentIds: readonly string[];
  readonly pendingWakeKeys: readonly string[];
  readonly pendingEffectApprovalIds: readonly string[];
  readonly pendingApprovalIds: readonly string[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${label} must be plain data`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max = SHORT_TEXT): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function exactText(value: unknown, label: string, max = SHORT_TEXT): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}
function validId(value: unknown, label: string): string {
  const id = text(value, label, 96);
  if (!ID.test(id)) throw new TypeError(`Invalid ${label}`);
  return id;
}
function timestamp(value: number, label = "timestamp"): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP) throw new TypeError(`Invalid ${label}`);
  return value;
}
function canonicalTimeZone(value: unknown): string {
  const input = text(value, "IANA timezone", 128);
  let normalized: string;
  try { normalized = new Intl.DateTimeFormat("en-US", { timeZone: input }).resolvedOptions().timeZone; }
  catch { throw new TypeError("Quiet hours require a valid IANA timezone"); }
  if (normalized !== "UTC" && !IANA_TIME_ZONES.has(normalized)) throw new TypeError("Quiet hours require a valid IANA timezone");
  return normalized;
}
function parseQuietHours(input: QuietHoursSetting): QuietHoursSetting {
  const row = object(input, "quiet-hours setting");
  const keys = Reflect.ownKeys(row);
  if (keys.length !== 3 || keys.some(key => typeof key !== "string" || !["timeZone", "startMinuteOfDay", "endMinuteOfDay"].includes(key))) {
    throw new TypeError("Quiet-hours setting contains unknown fields");
  }
  const timeZone = canonicalTimeZone(row.timeZone);
  const startMinuteOfDay = row.startMinuteOfDay;
  const endMinuteOfDay = row.endMinuteOfDay;
  if (!Number.isSafeInteger(startMinuteOfDay) || (startMinuteOfDay as number) < 0 || (startMinuteOfDay as number) > 1_439 ||
      !Number.isSafeInteger(endMinuteOfDay) || (endMinuteOfDay as number) < 0 || (endMinuteOfDay as number) > 1_439 || startMinuteOfDay === endMinuteOfDay) {
    throw new TypeError("Quiet-hours minutes must be distinct integers from 0 through 1439");
  }
  return Object.freeze({ timeZone, startMinuteOfDay: startMinuteOfDay as number, endMinuteOfDay: endMinuteOfDay as number });
}
function parseStandingScope(input: StandingInstructionScope): StandingInstructionScope {
  const row = object(input, "standing-instruction scope");
  const keys = Reflect.ownKeys(row);
  if (row.kind === "owner") {
    if (keys.length !== 1 || keys[0] !== "kind") throw new TypeError("Owner standing-instruction scope contains unknown fields");
    return Object.freeze({ kind: "owner" });
  }
  if (row.kind === "todo") {
    if (keys.length !== 2 || keys.some(key => typeof key !== "string" || !["kind", "todoId"].includes(key))) throw new TypeError("Todo standing-instruction scope contains unknown fields");
    return Object.freeze({ kind: "todo", todoId: validId(row.todoId, "standing-instruction todo ID") });
  }
  if (row.kind === "channel") {
    if (keys.length !== 2 || keys.some(key => typeof key !== "string" || !["kind", "channel"].includes(key)) || typeof row.channel !== "string" || !CHANNELS.has(row.channel as FakeChannel)) {
      throw new TypeError("Invalid channel standing-instruction scope");
    }
    return Object.freeze({ kind: "channel", channel: row.channel as FakeChannel });
  }
  throw new TypeError("Invalid standing-instruction scope");
}
function parseStandingContext(input: StandingInstructionContext | undefined): StandingInstructionContext {
  if (input === undefined) return Object.freeze({});
  const row = object(input, "standing-instruction use context");
  const keys = Reflect.ownKeys(row);
  if (keys.some(key => typeof key !== "string" || !["todoId", "channel"].includes(key))) throw new TypeError("Standing-instruction context contains unknown fields");
  const todoId = row.todoId === undefined ? undefined : validId(row.todoId, "standing-instruction context todo ID");
  const channel = row.channel === undefined ? undefined : row.channel;
  if (channel !== undefined && (typeof channel !== "string" || !CHANNELS.has(channel as FakeChannel))) throw new TypeError("Invalid standing-instruction context channel");
  return Object.freeze({ ...(todoId ? { todoId } : {}), ...(channel ? { channel: channel as FakeChannel } : {}) });
}
function normalizedStandingKey(value: unknown): string {
  const key = text(value, "standing-instruction key", 64).toLowerCase();
  if (!/^[a-z][a-z0-9._-]{0,63}$/.test(key)) throw new TypeError("Standing-instruction keys must be stable lowercase identifiers");
  return key;
}
function uniqueTexts(input: readonly string[], label: string, maxItems = 32): string[] {
  if (!Array.isArray(input) || input.length > maxItems) throw new TypeError(`Invalid ${label}`);
  return input.map((item, index) => text(item, `${label} ${index + 1}`, 2_000));
}
function clone<T>(value: T): T { return structuredClone(value); }
function todoState(value: unknown): TodoState {
  if (typeof value !== "string" || !TODO_STATES.has(value as TodoState)) throw new TypeError("Invalid todo state");
  return value as TodoState;
}
function parseCondition(input: WakeCondition | undefined, todoExists: (id: string) => boolean): WakeCondition {
  if (input === undefined) return Object.freeze({ kind: "always" });
  const row = object(input, "wake condition");
  const keys = Reflect.ownKeys(row);
  if (row.kind === "always") {
    if (keys.length !== 1 || keys[0] !== "kind") throw new TypeError("Wake condition contains unknown fields");
    return Object.freeze({ kind: "always" });
  }
  if (row.kind !== "todo_state" || keys.length !== 3 || keys.some(key => typeof key !== "string" || !["kind", "todoId", "equals"].includes(key))) throw new TypeError("Invalid wake condition");
  const todoId = validId(row.todoId, "condition todo ID");
  if (!todoExists(todoId)) throw new Error("Wake condition references an unknown todo");
  return Object.freeze({ kind: "todo_state", todoId, equals: todoState(row.equals) });
}
function jsonScalar(value: unknown, label: string): string | number | boolean | null {
  if (typeof value === "string") {
    if (value.length > 2_000 || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
    return value;
  }
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new TypeError(`Invalid ${label}`);
}
function redactString(value: string): string {
  return value
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|rk|pk|api|token)_[A-Za-z0-9_-]{16,}\b/gi, "[REDACTED TOKEN]")
    .replace(/\b(api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret|authorization)\s*[:=]\s*([^\s,;]+)/gi, "$1=[REDACTED]");
}
function redact(value: unknown, key = ""): unknown {
  if (/password|secret|token|api.?key|authorization|private.?key/i.test(key)) return "[REDACTED]";
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) return value.map(child => redact(child));
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [childKey, child] of Object.entries(value)) output[childKey] = redact(child, childKey);
  return output;
}
function exportHash(body: Omit<RedactedAuditRow, "exportHash">): string {
  return createHash("sha256").update(`${body.previousExportHash}\n${canonicalJson(body)}`).digest("hex");
}
interface RedactedAuditRow {
  readonly seq: number;
  readonly atMs: number;
  readonly type: string;
  readonly details: unknown;
  readonly sourceHash: string;
  readonly previousExportHash: string;
  readonly exportHash: string;
}

function fieldMatches(event: FakeEvent, field: string, expected: string | number | boolean | null): boolean {
  return Object.hasOwn(event.payload, field) && event.payload[field] === expected;
}

function cronFieldMatches(value: number, field: string, min: number, max: number, sunday = false): boolean {
  if (!field) throw new TypeError("Invalid cron field");
  const parts = field.split(",");
  if (parts.length > 32) throw new TypeError("Cron field has too many alternatives");
  for (const part of parts) {
    const [base, rawStep, ...extra] = part.split("/");
    if (!base || extra.length || (rawStep !== undefined && !/^\d{1,3}$/.test(rawStep))) throw new TypeError("Invalid cron field");
    const step = rawStep === undefined ? 1 : Number(rawStep);
    if (step < 1 || step > max - min + 1) throw new TypeError("Invalid cron step");
    let low: number;
    let high: number;
    if (base === "*") { low = min; high = max; }
    else if (/^\d{1,2}-\d{1,2}$/.test(base)) {
      [low, high] = base.split("-").map(Number) as [number, number];
      if (low < min || high > max || low > high) throw new TypeError("Invalid cron range");
    } else if (/^\d{1,2}$/.test(base)) {
      low = Number(base); high = rawStep === undefined ? low : max;
      if (low < min || low > max) throw new TypeError("Invalid cron value");
    } else throw new TypeError("Invalid cron field");
    const actuals = sunday && value === 0 ? [0, 7] : [value];
    const upper = high;
    if (actuals.some(actual => actual >= low && actual <= upper && (actual - low) % step === 0)) return true;
  }
  return false;
}

/** Validate a five-field UTC cron expression. Supports lists, ranges, wildcards, and steps. */
export function validateCronExpression(expression: string): string {
  const normalized = text(expression, "cron expression", 120);
  const fields = normalized.split(/\s+/);
  if (fields.length !== 5) throw new TypeError("Cron expression must have five fields");
  cronFieldMatches(0, fields[0]!, 0, 59);
  cronFieldMatches(0, fields[1]!, 0, 23);
  cronFieldMatches(1, fields[2]!, 1, 31);
  cronFieldMatches(1, fields[3]!, 1, 12);
  cronFieldMatches(0, fields[4]!, 0, 7, true);
  return fields.join(" ");
}

function matchesCron(expression: string, atMs: number): boolean {
  const [minute, hour, day, month, weekday] = expression.split(" ") as [string, string, string, string, string];
  const date = new Date(atMs);
  const dayMatch = cronFieldMatches(date.getUTCDate(), day, 1, 31);
  const weekdayMatch = cronFieldMatches(date.getUTCDay(), weekday, 0, 7, true);
  const dayWildcard = day === "*";
  const weekdayWildcard = weekday === "*";
  const domDowMatch = dayWildcard ? weekdayMatch : weekdayWildcard ? dayMatch : dayMatch || weekdayMatch;
  return cronFieldMatches(date.getUTCMinutes(), minute, 0, 59) &&
    cronFieldMatches(date.getUTCHours(), hour, 0, 23) &&
    domDowMatch && cronFieldMatches(date.getUTCMonth() + 1, month, 1, 12);
}

/** Return the first UTC minute strictly after `afterMs` that matches; bounded to four years. */
export function nextCronTime(expression: string, afterMs: number): number {
  const normalized = validateCronExpression(expression);
  timestamp(afterMs, "cron base time");
  let candidate = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const end = candidate + 4 * 366 * 24 * 60 * 60_000;
  for (; candidate <= end; candidate += 60_000) if (matchesCron(normalized, candidate)) return candidate;
  throw new RangeError("Cron expression has no occurrence within four years");
}

/** Verify a human-readable redacted export's separate public hash chain. */
export function verifyRedactedAuditExport(markdown: string): { readonly valid: boolean; readonly eventCount: number; readonly tipHash: string } {
  const match = markdown.match(/```json\n([\s\S]*?)\n```/);
  if (!match) return { valid: false, eventCount: 0, tipHash: GENESIS_EXPORT_HASH };
  const lines = match[1]!.split("\n").filter(Boolean);
  let previous = GENESIS_EXPORT_HASH;
  let expectedSeq = 1;
  try {
    for (const line of lines) {
      const row = JSON.parse(line) as RedactedAuditRow;
      if (row.seq !== expectedSeq || row.previousExportHash !== previous || typeof row.sourceHash !== "string" || !/^[a-f0-9]{64}$/.test(row.sourceHash)) {
        return { valid: false, eventCount: expectedSeq - 1, tipHash: previous };
      }
      const { exportHash: suppliedHash, ...body } = row;
      const actual = exportHash(body);
      if (actual !== suppliedHash) return { valid: false, eventCount: expectedSeq - 1, tipHash: previous };
      previous = actual;
      expectedSeq += 1;
    }
    return { valid: true, eventCount: expectedSeq - 1, tipHash: previous };
  } catch { return { valid: false, eventCount: expectedSeq - 1, tipHash: previous }; }
}

/**
 * Local, file-backed owner assistant. All adapters in this package are fakes; this class
 * performs no network access, sync, model call, or real-world I/O.
 */
export class PersonalAssistant {
  readonly ownerId: string;
  readonly assistantId = "main" as const;
  readonly conversationId: string;
  readonly directory: string;
  readonly #journal: FileJournal;
  readonly #clock: () => number;
  readonly #approvalTtlMs: number;
  readonly #messages: ConversationMessage[] = [];
  readonly #inboundByKey = new Map<string, InboundMessage>();
  readonly #todos = new Map<string, TodoRecord>();
  readonly #agents = new Map<string, TaskAgentRecord>();
  readonly #reports = new Map<string, AgentReport>();
  readonly #reviews = new Map<string, SelfReview>();
  readonly #roundReviews = new Map<string, RoundSelfReview>();
  readonly #wakes = new Map<string, WakeRecord>();
  readonly #occurrences = new Map<string, WakeOccurrence>();
  readonly #standingInstructions = new Map<string, StandingInstructionRecord>();
  readonly #timeZoneFormatters = new Map<string, Intl.DateTimeFormat>();
  #quietHours: QuietHoursSetting | undefined;
  readonly #watchers = new Map<string, EventWatcher>();
  readonly #fakeEvents = new Map<string, FakeEvent>();
  readonly #fakeEventSeq = new Map<string, number>();
  readonly #matchedWatcherEvents = new Set<string>();
  readonly #approvals = new Map<string, ApprovalRecord>();
  readonly #grants = new Map<string, ExactGrantRecord>();
  readonly #effects = new Map<string, EventEffect>();
  readonly #effectBusy = new Set<string>();
  readonly #wakeBusy = new Set<string>();
  readonly #memoryBackend = new InMemoryBackend();
  readonly #memory = new MemoryStore({ backend: this.#memoryBackend });
  readonly #ownerMemory = new OwnerMemoryStore();
  readonly #memoryIdMap = new Map<string, string>();

  constructor(options: PersonalAssistantOptions) {
    this.ownerId = validId(options.ownerId, "owner ID");
    this.directory = resolve(options.directory);
    this.conversationId = `owner:${this.ownerId}:main`;
    this.#clock = options.nowMs ?? (() => Date.now());
    this.#approvalTtlMs = options.approvalTtlMs ?? 24 * 60 * 60_000;
    if (!Number.isSafeInteger(this.#approvalTtlMs) || this.#approvalTtlMs < 1_000 || this.#approvalTtlMs > 30 * 24 * 60 * 60_000) throw new TypeError("Invalid approval TTL");
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    chmodSync(this.directory, 0o700);
    this.#journal = new FileJournal(this.directory);
    const events = this.#journal.events;
    if (!events.length) this.#journal.append("assistant.initialized", { ownerId: this.ownerId, assistantId: this.assistantId, conversationId: this.conversationId }, this.#now());
    else {
      const first = events[0];
      const init = first?.data as Payload | undefined;
      if (first?.type !== "assistant.initialized" || init?.ownerId !== this.ownerId || init?.assistantId !== this.assistantId) {
        this.#journal.close();
        throw new Error("Private assistant state belongs to another owner or version");
      }
    }
    for (const event of this.#journal.events) {
      this.#apply(event);
      this.#applyMemory(event);
    }
    this.#reconcileWatchers();
  }

  get auditFilePath(): string { return this.#journal.filePath; }
  get closed(): boolean { return this.#journal.closed; }

  close(): void { this.#journal.close(); }

  receiveInbound(input: { readonly channel: FakeChannel; readonly messageId: string; readonly text: string; readonly replyRoute: string; readonly atMs?: number }): InboundMessage {
    if (!CHANNELS.has(input.channel)) throw new TypeError("Unsupported fake channel");
    const messageId = validId(input.messageId, "message ID");
    const body = exactText(input.text, "inbound text", 8_000);
    const replyRoute = text(input.replyRoute, "reply route", 512);
    const key = `${input.channel}:${messageId}`;
    const prior = this.#inboundByKey.get(key);
    if (prior) return clone(prior);
    const atMs = timestamp(input.atMs ?? this.#now());
    const message: InboundMessage = Object.freeze({ channel: input.channel, messageId, text: body, replyRoute, atMs, conversationId: this.conversationId, assistantId: this.assistantId });
    this.#append("inbound.received", { message });
    return clone(message);
  }

  replyToInbound(messageId: string, replyText: string, send: (route: string, text: string) => void | Promise<void>, atMs = this.#now(), channel?: FakeChannel): Promise<ConversationMessage> {
    const matches = [...this.#inboundByKey.values()].filter(message => message.messageId === messageId && (channel === undefined || message.channel === channel));
    if (matches.length !== 1) throw new Error(matches.length ? "Ambiguous inbound message; specify its channel" : "Unknown inbound message");
    const match = matches[0]!;
    const id = `reply-${randomUUID()}`;
    const reply: ConversationMessage = Object.freeze({ id, channel: match.channel, role: "assistant", text: exactText(replyText, "assistant reply", 8_000), atMs: timestamp(atMs), conversationId: this.conversationId, assistantId: this.assistantId, replyRoute: match.replyRoute, inReplyTo: match.messageId });
    this.#append("assistant.replied", { message: reply });
    return Promise.resolve(send(match.replyRoute, reply.text)).then(() => clone(reply));
  }

  createTodo(input: { readonly id: string; readonly title: string; readonly request: string; readonly atMs?: number }): TodoRecord {
    const id = validId(input.id, "todo ID");
    if (this.#todos.has(id)) throw new Error("Todo ID already exists");
    const atMs = timestamp(input.atMs ?? this.#now());
    const todo: TodoRecord = Object.freeze({ id, title: text(input.title, "todo title", 300), request: exactText(input.request, "todo request", 8_000), state: "open", createdAtMs: atMs, updatedAtMs: atMs, reportIds: Object.freeze([]) });
    this.#append("todo.created", { todo });
    return clone(this.#todos.get(id)!);
  }

  spawnTaskAgent(input: { readonly id: string; readonly todoId: string; readonly scope: string; readonly parentAgentId?: string; readonly atMs?: number }): TaskAgentRecord {
    const id = validId(input.id, "task-agent ID");
    const todoId = validId(input.todoId, "todo ID");
    const parentId = input.parentAgentId ?? this.assistantId;
    if (parentId !== this.assistantId) throw new Error("Task agents may only be spawned by the parent assistant");
    const todo = this.#todos.get(todoId);
    if (!todo || (todo.state !== "open" && todo.state !== "in_progress")) throw new Error("Task agent requires an open parent todo");
    if (this.#agents.has(id)) throw new Error("Task-agent ID already exists");
    const agent: TaskAgentRecord = Object.freeze({ id, parentId: this.assistantId, todoId, scope: text(input.scope, "agent scope", 2_000), state: "active", createdAtMs: timestamp(input.atMs ?? this.#now()), canSpawnAgents: false, reportRecipient: this.assistantId });
    this.#append("task_agent.spawned", { agent });
    return clone(this.#agents.get(id)!);
  }

  canAgentSpawn(agentId: string): false {
    if (!this.#agents.has(validId(agentId, "task-agent ID"))) throw new Error("Unknown task agent");
    return false;
  }

  reportFromAgent(input: { readonly agentId: string; readonly summary: string; readonly evidence: readonly { readonly id: string; readonly kind: EvidenceKind; readonly summary: string }[]; readonly atMs?: number }): AgentReport {
    const agentId = validId(input.agentId, "task-agent ID");
    const agent = this.#agents.get(agentId);
    if (!agent || agent.state !== "active") throw new Error("Only an active child agent may report");
    if (!Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 32) throw new Error("Agent report must cite evidence");
    const atMs = timestamp(input.atMs ?? this.#now());
    const evidence = this.#validateEvidence(input.evidence, atMs);
    const report: AgentReport = Object.freeze({ id: `report-${randomUUID()}`, agentId, todoId: agent.todoId, recipient: "main", summary: text(input.summary, "agent report", 4_000), evidence: Object.freeze(evidence), atMs });
    this.#append("agent.reported", { report });
    return clone(this.#reports.get(report.id)!);
  }

  recordSelfReview(input: { readonly todoId: string; readonly asked: string; readonly done: readonly string[]; readonly verifiedClaims: readonly VerifiedClaim[]; readonly unverified?: readonly string[]; readonly mistakes?: readonly string[]; readonly evidence: readonly { readonly id: string; readonly kind: EvidenceKind; readonly summary: string }[]; readonly atMs?: number }): SelfReview {
    const todoId = validId(input.todoId, "todo ID");
    if (!this.#todos.has(todoId)) throw new Error("Cannot review an unknown todo");
    if (!Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 64) throw new Error("Self-review requires at least one evidence record");
    if (!Array.isArray(input.verifiedClaims) || input.verifiedClaims.length > 64) throw new TypeError("Invalid verified claims");
    const atMs = timestamp(input.atMs ?? this.#now());
    const evidence = this.#validateEvidence(input.evidence, atMs);
    const evidenceIds = new Set<string>(evidence.map(item => item.id));
    const sourceClaims = input.verifiedClaims as readonly VerifiedClaim[];
    const verifiedClaims = sourceClaims.map((item: VerifiedClaim, index) => {
      const claim = text(item.claim, `verified claim ${index + 1}`, 2_000);
      const claimEvidenceIds: readonly string[] = item.evidenceIds;
      if (!Array.isArray(claimEvidenceIds) || claimEvidenceIds.length < 1 || claimEvidenceIds.some((evidenceId: string) => !evidenceIds.has(evidenceId))) throw new Error(`Verified claim '${claim}' must cite existing evidence`);
      return Object.freeze({ claim, evidenceIds: Object.freeze([...new Set<string>(claimEvidenceIds)]) });
    });
    const done = uniqueTexts(input.done, "review done list");
    const verifiedText = new Set(verifiedClaims.map(item => item.claim));
    for (const claim of done) if (!verifiedText.has(claim)) throw new Error(`Completed claim '${claim}' must be listed as verified with evidence`);
    const review: SelfReview = Object.freeze({
      id: `review-${randomUUID()}`, todoId, asked: exactText(input.asked, "review request", 8_000),
      done: Object.freeze(done), verifiedClaims: Object.freeze(verifiedClaims),
      unverified: Object.freeze(uniqueTexts(input.unverified ?? [], "review unverified list")),
      mistakes: Object.freeze(uniqueTexts(input.mistakes ?? [], "review mistakes")),
      evidence: Object.freeze(evidence), reviewedAtMs: atMs,
    });
    this.#append("self_review.recorded", { review });
    return clone(this.#reviews.get(review.id)!);
  }

  recordRoundReview(input: { readonly roundId: string; readonly asked: string; readonly done: readonly string[]; readonly verifiedClaims: readonly VerifiedClaim[]; readonly unverified?: readonly string[]; readonly mistakes?: readonly string[]; readonly evidence: readonly { readonly id: string; readonly kind: EvidenceKind; readonly summary: string }[]; readonly atMs?: number }): RoundSelfReview {
    const roundId = validId(input.roundId, "round ID");
    if (this.#roundReviews.has(roundId)) throw new Error("Round self-review already exists");
    if (!Array.isArray(input.evidence) || input.evidence.length < 1 || input.evidence.length > 64 || !Array.isArray(input.verifiedClaims) || !input.verifiedClaims.length || input.verifiedClaims.length > 64) throw new Error("Round review requires evidence-backed claims");
    const atMs = timestamp(input.atMs ?? this.#now());
    const evidence = this.#validateEvidence(input.evidence, atMs);
    const evidenceIds = new Set<string>(evidence.map(item => item.id));
    const sourceClaims = input.verifiedClaims as readonly VerifiedClaim[];
    const verifiedClaims = sourceClaims.map((item: VerifiedClaim, index) => {
      const claim = text(item.claim, `verified round claim ${index + 1}`, 2_000);
      const claimEvidenceIds: readonly string[] = item.evidenceIds;
      if (!Array.isArray(claimEvidenceIds) || claimEvidenceIds.length < 1 || claimEvidenceIds.some((evidenceId: string) => !evidenceIds.has(evidenceId))) throw new Error(`Verified claim '${claim}' must cite existing evidence`);
      return Object.freeze({ claim, evidenceIds: Object.freeze([...new Set<string>(claimEvidenceIds)]) });
    });
    const done = uniqueTexts(input.done, "round review done list");
    const verifiedText = new Set(verifiedClaims.map(item => item.claim));
    for (const claim of done) if (!verifiedText.has(claim)) throw new Error(`Completed claim '${claim}' must be listed as verified with evidence`);
    const review: RoundSelfReview = Object.freeze({
      id: `round-review-${randomUUID()}`, roundId, asked: exactText(input.asked, "round review request", 8_000),
      done: Object.freeze(done), verifiedClaims: Object.freeze(verifiedClaims),
      unverified: Object.freeze(uniqueTexts(input.unverified ?? [], "round review unverified list")),
      mistakes: Object.freeze(uniqueTexts(input.mistakes ?? [], "round review mistakes")), evidence: Object.freeze(evidence), reviewedAtMs: atMs,
    });
    this.#append("round_review.recorded", { review });
    return clone(this.#roundReviews.get(roundId)!);
  }

  setTodoState(todoIdInput: string, stateInput: Exclude<TodoState, "done">, reason: string, atMs = this.#now()): TodoRecord {
    const todoId = validId(todoIdInput, "todo ID");
    const todo = this.#todos.get(todoId);
    if (!todo || todo.state === "done") throw new Error("Todo cannot be changed");
    const state = todoState(stateInput);
    if (state === "done") throw new Error("Done todos require an evidence-backed self-review");
    this.#append("todo.state_changed", { todoId, state, reason: text(reason, "state-change reason", 1_000), atMs: timestamp(atMs) });
    return clone(this.#todos.get(todoId)!);
  }

  completeTodo(todoIdInput: string, reviewIdInput: string, atMs = this.#now()): TodoRecord {
    const todoId = validId(todoIdInput, "todo ID");
    const reviewId = validId(reviewIdInput, "self-review ID");
    const todo = this.#todos.get(todoId);
    const review = this.#reviews.get(reviewId);
    if (!todo || !review || review.todoId !== todoId) throw new Error("Todo completion requires its own stored self-review");
    if (!review.verifiedClaims.length || !review.evidence.length) throw new Error("A completed todo requires an evidence-backed verified claim");
    if ([...this.#agents.values()].some(agent => agent.todoId === todoId && agent.state === "active")) throw new Error("All child agents must report or be cancelled before completion");
    this.#append("todo.completed", { todoId, reviewId, atMs: timestamp(atMs) });
    return clone(this.#todos.get(todoId)!);
  }

  cancelTaskAgent(agentIdInput: string, atMs = this.#now()): boolean {
    const id = validId(agentIdInput, "task-agent ID");
    const agent = this.#agents.get(id);
    if (!agent || agent.state !== "active") return false;
    this.#append("task_agent.cancelled", { agentId: id, atMs: timestamp(atMs) });
    return true;
  }

  setQuietHours(input: QuietHoursSetting): QuietHoursSetting {
    const setting = parseQuietHours(input);
    this.#append("quiet_hours.updated", { setting });
    return clone(this.#quietHours!);
  }

  clearQuietHours(): boolean {
    if (!this.#quietHours) return false;
    this.#append("quiet_hours.cleared", { atMs: this.#now() });
    return true;
  }

  isQuietHours(atMs = this.#now()): boolean {
    const now = timestamp(atMs, "quiet-hours clock");
    return this.#quietHours ? this.#isQuietAt(this.#quietHours, now) : false;
  }

  addStandingInstruction(input: StandingInstructionSpec, atMs = this.#now()): StandingInstructionRecord {
    const row = object(input, "standing instruction");
    const keys = Reflect.ownKeys(row);
    if (keys.some(key => typeof key !== "string" || !["id", "key", "value", "scope", "expiresAtMs"].includes(key)) ||
        !["id", "key", "value", "scope"].every(key => Object.hasOwn(row, key))) throw new TypeError("Invalid standing instruction fields");
    const now = timestamp(atMs, "standing-instruction creation time");
    const id = validId(row.id, "standing-instruction ID");
    if (this.#standingInstructions.has(id)) throw new Error("Standing-instruction ID already exists");
    const key = normalizedStandingKey(row.key);
    const value = text(row.value, "standing-instruction value", 2_000);
    const scope = parseStandingScope(row.scope as StandingInstructionScope);
    const expiresAtMs = row.expiresAtMs === undefined ? undefined : timestamp(row.expiresAtMs as number, "standing-instruction expiry");
    if (expiresAtMs !== undefined && expiresAtMs <= now) throw new TypeError("Standing-instruction expiry must be after creation");
    const memoryEntryId = `standing-memory-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;
    const memoryPlan = this.#ownerMemory.planAdd({
      id: memoryEntryId, kind: "commitment", key: `standing_instruction.${id}`, value: `${key}: ${value}`, confidence: 1,
      provenance: { source: "standing_instruction", recordedAtMs: now, reference: id },
      ...(expiresAtMs === undefined ? {} : { expiresAtMs }), standingInstructionId: id,
    });
    if (!memoryPlan.entry) throw new Error("Standing-instruction commitment memory was unexpectedly deduplicated");
    const instruction: StandingInstructionRecord = Object.freeze({ id, key, value, scope, createdAtMs: now, memoryEntryId, ...(expiresAtMs === undefined ? {} : { expiresAtMs }) });
    this.#append("standing_instruction.created", { instruction, memoryEntry: memoryPlan.entry });
    return clone(this.#standingInstructions.get(id)!);
  }

  revokeStandingInstruction(idInput: string): boolean {
    const id = validId(idInput, "standing-instruction ID");
    const instruction = this.#standingInstructions.get(id);
    if (!instruction || instruction.revokedAtMs !== undefined) return false;
    this.#append("standing_instruction.revoked", { instructionId: id, atMs: this.#now() });
    return true;
  }

  useStandingInstructions(input: { readonly context?: StandingInstructionContext; readonly atMs?: number } = {}): StandingInstructionUseResult {
    const request = object(input, "standing-instruction use request");
    const keys = Reflect.ownKeys(request);
    if (keys.some(key => typeof key !== "string" || !["context", "atMs"].includes(key))) throw new TypeError("Standing-instruction use request contains unknown fields");
    const now = timestamp((request.atMs as number | undefined) ?? this.#now(), "standing-instruction use time");
    const context = parseStandingContext(request.context as StandingInstructionContext | undefined);
    const active = [...this.#standingInstructions.values()]
      .filter(instruction => instruction.revokedAtMs === undefined && (instruction.expiresAtMs === undefined || now < instruction.expiresAtMs) && this.#scopeMatches(instruction.scope, context))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const grouped = new Map<string, StandingInstructionRecord[]>();
    for (const instruction of active) grouped.set(instruction.key, [...(grouped.get(instruction.key) ?? []), instruction]);
    const conflicts: StandingInstructionConflict[] = [...grouped.entries()]
      .filter(([, rules]) => new Set(rules.map(rule => rule.value)).size > 1)
      .map(([key, rules]) => Object.freeze({ key, rules: Object.freeze(rules.map(rule => Object.freeze(clone(rule)))) }));
    const conflictingKeys = new Set(conflicts.map(conflict => conflict.key));
    const instructions = active.filter(instruction => !conflictingKeys.has(instruction.key)).map(instruction => Object.freeze(clone(instruction)));
    const status = conflicts.length ? "conflict" : "ready";
    const event = this.#append("standing_instruction.used", {
      atMs: now,
      context,
      status,
      ruleIds: active.map(instruction => instruction.id),
      conflictingKeys: conflicts.map(conflict => conflict.key),
    });
    return Object.freeze({ status, instructions: Object.freeze(instructions), conflicts: Object.freeze(conflicts), auditSeq: event.seq });
  }

  scheduleWake(input: WakeSpec, atMs = this.#now()): WakeRecord {
    const now = timestamp(atMs);
    const id = validId(input.id, "wake ID");
    if (this.#wakes.has(id)) throw new Error("Wake ID already exists");
    const purpose = input.purpose ?? "scheduled";
    if (purpose !== "scheduled" && purpose !== "follow_up" && purpose !== "watcher" && purpose !== "proactive") throw new TypeError("Invalid wake purpose");
    const action = input.action;
    if (action !== undefined && action !== "daily_briefing") throw new TypeError("Unsupported wake action");
    if (action !== undefined && purpose !== "proactive") throw new TypeError("Wake actions require the proactive purpose");
    const todoId = input.todoId === undefined ? undefined : validId(input.todoId, "todo ID");
    if (todoId && !this.#todos.has(todoId)) throw new Error("Wake references an unknown todo");
    const condition = parseCondition(input.condition, candidate => this.#todos.has(candidate));
    if (input.kind === "once") {
      const dueAtMs = timestamp(input.dueAtMs ?? Number.NaN, "one-shot due time");
      const wake: WakeRecord = Object.freeze({ id, kind: "once", dueAtMs, nextAtMs: dueAtMs, condition, purpose, createdAtMs: now, status: "scheduled", ...(action ? { action } : {}), ...(todoId ? { todoId } : {}), ...(input.eventId ? { eventId: validId(input.eventId, "event ID") } : {}) });
      this.#append("wake.scheduled", { wake });
      return clone(this.#wakes.get(id)!);
    }
    if (input.kind === "interval") {
      const dueAtMs = timestamp(input.dueAtMs ?? Number.NaN, "interval first due time");
      if (!Number.isSafeInteger(input.intervalMs) || input.intervalMs! < 60_000 || input.intervalMs! > 365 * 24 * 60 * 60_000) throw new TypeError("Interval wakes require an interval from one minute to one year");
      const wake: WakeRecord = Object.freeze({ id, kind: "interval", dueAtMs, nextAtMs: dueAtMs, intervalMs: input.intervalMs, condition, purpose, createdAtMs: now, status: "scheduled", ...(action ? { action } : {}), ...(todoId ? { todoId } : {}) });
      this.#append("wake.scheduled", { wake });
      return clone(this.#wakes.get(id)!);
    }
    if (input.kind === "cron") {
      const cron = validateCronExpression(input.cron ?? "");
      const nextAtMs = nextCronTime(cron, input.dueAtMs ?? now);
      const wake: WakeRecord = Object.freeze({ id, kind: "cron", cron, nextAtMs, condition, purpose, createdAtMs: now, status: "scheduled", ...(action ? { action } : {}), ...(todoId ? { todoId } : {}) });
      this.#append("wake.scheduled", { wake });
      return clone(this.#wakes.get(id)!);
    }
    throw new TypeError("Unsupported wake kind");
  }

  scheduleProactiveWake(input: Omit<WakeSpec, "purpose">, atMs = this.#now()): WakeRecord {
    return this.scheduleWake({ ...input, purpose: "proactive" }, atMs);
  }

  scheduleDailyBriefing(input: Omit<WakeSpec, "purpose" | "action">, atMs = this.#now()): WakeRecord {
    return this.scheduleWake({ ...input, purpose: "proactive", action: "daily_briefing" }, atMs);
  }

  scheduleFollowUp(todoId: string, dueAtMs: number, id = `follow-${validId(todoId, "todo ID")}`): WakeRecord {
    return this.scheduleWake({ id, kind: "once", dueAtMs, purpose: "follow_up", todoId, condition: { kind: "todo_state", todoId, equals: "done" } });
  }

  cancelWake(wakeIdInput: string): boolean {
    const wakeId = validId(wakeIdInput, "wake ID");
    const wake = this.#wakes.get(wakeId);
    if (!wake || wake.status !== "scheduled" || [...this.#occurrences.values()].some(item => item.wakeId === wakeId && item.status === "pending")) return false;
    this.#append("wake.cancelled", { wakeId, atMs: this.#now() });
    return true;
  }

  async runDueWakes(nowMs: number, handler: WakeHandler, maxWakes = 100): Promise<OccurrenceResult> {
    return this.#runDueWakes(nowMs, handler, maxWakes);
  }

  async runDueProactiveWakes(nowMs: number, handler: ProactiveWakeHandler = (_wake, _occurrence, briefing) => briefing ?? null, maxWakes = 100): Promise<OccurrenceResult> {
    return this.#runDueWakes(nowMs, (wake, occurrence) => {
      const briefing = wake.action === "daily_briefing" ? this.generateDailyBriefing(occurrence.dueAtMs) : undefined;
      return handler(wake, occurrence, briefing);
    }, maxWakes, "proactive");
  }

  async #runDueWakes(nowMs: number, handler: WakeHandler, maxWakes = 100, purposeFilter?: WakePurpose): Promise<OccurrenceResult> {
    const now = timestamp(nowMs, "wake clock");
    if (!Number.isSafeInteger(maxWakes) || maxWakes < 1 || maxWakes > 1_000) throw new TypeError("Invalid wake batch limit");
    let attempted = 0;
    let completed = 0;
    const failures: { wakeId: string; error: string }[] = [];
    const allPending = [...this.#occurrences.values()].filter(item => item.status === "pending");
    const quietNow = this.#quietHours ? this.#isQuietAt(this.#quietHours, now) : false;
    const pending = allPending.filter(item => {
      const wake = this.#wakes.get(item.wakeId);
      if (!wake || (purposeFilter !== undefined && wake.purpose !== purposeFilter)) return false;
      if (wake.purpose === "proactive" && quietNow) {
        this.#append("wake.quiet_hours_retry_deferred", { wakeId: wake.id, occurrenceId: item.id, atMs: now });
        return false;
      }
      return true;
    });
    const claimedWakeIds = new Set(allPending.map(item => item.wakeId));
    const due = [...this.#wakes.values()]
      .filter(wake => wake.status === "scheduled" && (purposeFilter === undefined || wake.purpose === purposeFilter) && (wake.nextAtMs ?? Infinity) <= now && !claimedWakeIds.has(wake.id))
      .sort((a, b) => (a.nextAtMs ?? 0) - (b.nextAtMs ?? 0));
    const candidates = [
      ...pending.sort((a, b) => a.claimedAtMs - b.claimedAtMs),
      ...due.slice(0, maxWakes).flatMap(wake => {
        const condition = this.#evaluateCondition(wake.condition);
        this.#append("wake.condition_checked", { wakeId: wake.id, atMs: now, satisfied: condition.satisfied, evidence: condition.evidence });
        if (!condition.satisfied) return [];
        if (wake.purpose === "proactive" && quietNow) {
          const resumeAtMs = this.#nextQuietHoursEnd(now);
          this.#append("wake.quiet_hours_deferred", { wakeId: wake.id, fromAtMs: wake.nextAtMs, atMs: now, resumeAtMs });
          return [];
        }
        const dueAtMs = wake.nextAtMs!;
        const occurrence: WakeOccurrence = Object.freeze({ id: `wake-run-${randomUUID()}`, wakeId: wake.id, dueAtMs, idempotencyKey: `wake:${wake.id}:${dueAtMs}`, status: "pending", claimedAtMs: now });
        this.#append("wake.claimed", { occurrence });
        return [this.#occurrences.get(occurrence.id)!];
      }),
    ].slice(0, maxWakes);
    for (const occurrence of candidates) {
      const wake = this.#wakes.get(occurrence.wakeId);
      if (!wake || this.#wakeBusy.has(occurrence.idempotencyKey)) continue;
      this.#wakeBusy.add(occurrence.idempotencyKey);
      attempted++;
      try {
        // Compute and validate the next schedule before invoking a potentially effectful handler.
        const nextAtMs = this.#nextAfterOccurrence(wake, occurrence.dueAtMs);
        const result = await handler(clone(wake), clone(occurrence));
        canonicalJson(result === undefined ? null : result);
        const completedAtMs = this.#now();
        this.#append("wake.completed", { wakeId: wake.id, occurrenceId: occurrence.id, completedAtMs, nextAtMs, result: result === undefined ? null : result });
        completed++;
      } catch (error) {
        const reason = error instanceof Error ? redactString(error.message).slice(0, 500) : "wake handler failed";
        this.#append("wake.failed", { wakeId: wake.id, occurrenceId: occurrence.id, idempotencyKey: occurrence.idempotencyKey, atMs: this.#now(), error: reason });
        failures.push({ wakeId: wake.id, error: reason });
      } finally { this.#wakeBusy.delete(occurrence.idempotencyKey); }
    }
    return Object.freeze({ attempted, completed, failures: Object.freeze(failures) });
  }

  registerWatcher(input: { readonly id: string; readonly eventName: string; readonly todoId?: string; readonly fieldEquals?: { readonly field: string; readonly value: string | number | boolean | null }; readonly atMs?: number }): EventWatcher {
    const id = validId(input.id, "watcher ID");
    if (this.#watchers.has(id)) throw new Error("Watcher ID already exists");
    const eventName = text(input.eventName, "event name", 120);
    const todoId = input.todoId === undefined ? undefined : validId(input.todoId, "watcher todo ID");
    if (todoId && !this.#todos.has(todoId)) throw new Error("Watcher references an unknown todo");
    let fieldEquals: EventWatcher["fieldEquals"];
    if (input.fieldEquals) {
      const field = validId(input.fieldEquals.field, "event field");
      fieldEquals = Object.freeze({ field, value: jsonScalar(input.fieldEquals.value, "event field value") });
    }
    const watcher: EventWatcher = Object.freeze({ id, eventName, enabled: true, createdAtMs: timestamp(input.atMs ?? this.#now()), createdSeq: this.#journal.events.length + 1, ...(todoId ? { todoId } : {}), ...(fieldEquals ? { fieldEquals } : {}) });
    this.#append("event_watcher.registered", { watcher });
    return clone(this.#watchers.get(id)!);
  }

  publishFakeEvent(input: { readonly id: string; readonly name: string; readonly payload?: Readonly<Record<string, string | number | boolean | null>>; readonly atMs?: number }): { readonly event: FakeEvent; readonly matchedWatchers: number; readonly duplicate: boolean } {
    const id = validId(input.id, "fake event ID");
    const prior = this.#fakeEvents.get(id);
    if (prior) return Object.freeze({ event: clone(prior), matchedWatchers: 0, duplicate: true });
    const name = text(input.name, "fake event name", 120);
    const payload: Record<string, string | number | boolean | null> = Object.create(null) as Record<string, string | number | boolean | null>;
    const rawPayload = input.payload === undefined ? {} : object(input.payload, "fake event payload");
    const entries = Object.entries(rawPayload);
    if (entries.length > 32 || Reflect.ownKeys(rawPayload).length !== entries.length) throw new TypeError("Fake event payload is too large or contains hidden fields");
    for (const [key, value] of entries) {
      const descriptor = Object.getOwnPropertyDescriptor(rawPayload, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError("Fake event payload must contain plain values");
      payload[validId(key, "event payload field")] = jsonScalar(value, "event payload value");
    }
    const event: FakeEvent = Object.freeze({ id, name, payload: Object.freeze(payload), atMs: timestamp(input.atMs ?? this.#now()) });
    this.#append("fake_event.received", { event });
    const matchedBefore = this.#matchedWatcherEvents.size;
    this.#reconcileWatchers();
    return Object.freeze({ event: clone(event), matchedWatchers: this.#matchedWatcherEvents.size - matchedBefore, duplicate: false });
  }

  requestExternalAction(input: ExactExternalAction, options: { readonly id?: string; readonly expiresAtMs?: number } = {}): ApprovalRecord {
    const action = normalizeExactExternalAction(input);
    const now = this.#now();
    const id = validId(options.id ?? `approval-${randomUUID()}`, "approval ID");
    if (this.#approvals.has(id)) throw new Error("Approval ID already exists");
    const actionHash = exactExternalActionHash(action);
    let expiresAtMs = timestamp(options.expiresAtMs ?? now + this.#approvalTtlMs, "approval expiry");
    if (expiresAtMs <= now) throw new TypeError("Approval expiry must be in the future");
    const grant = action.kind === "money" ? undefined : [...this.#grants.values()].find(candidate => candidate.actionHash === actionHash && candidate.revokedAtMs === undefined && now < candidate.expiresAtMs);
    if (grant) expiresAtMs = Math.min(expiresAtMs, grant.expiresAtMs);
    const record: ApprovalRecord = Object.freeze({ id, action: clone(action), actionHash, status: grant ? "approved" : "pending", authorization: grant ? "exact_grant" : "explicit", ...(grant ? { grantId: grant.id } : {}), createdAtMs: now, expiresAtMs });
    this.#append("external_action.requested", { approval: record });
    return clone(this.#approvals.get(id)!);
  }

  createExactGrant(input: { readonly id?: string; readonly label: string; readonly action: Exclude<ExactExternalAction, { readonly kind: "money" }>; readonly expiresAtMs: number }): ExactGrantRecord {
    const action = normalizeExactExternalAction(input.action);
    if (action.kind === "money") throw new Error("Money actions cannot be granted");
    const now = this.#now();
    const id = validId(input.id ?? `grant-${randomUUID()}`, "grant ID");
    if (this.#grants.has(id)) throw new Error("Grant ID already exists");
    const expiresAtMs = timestamp(input.expiresAtMs, "grant expiry");
    if (expiresAtMs <= now) throw new TypeError("Grant expiry must be in the future");
    const grant: ExactGrantRecord = Object.freeze({ id, label: text(input.label, "grant label", 200), actionHash: exactExternalActionHash(action), actionKind: action.kind, recipient: action.recipient, createdAtMs: now, expiresAtMs });
    this.#append("external_action.grant_created", { grant });
    return clone(this.#grants.get(id)!);
  }

  revokeExactGrant(grantIdInput: string, reason = "Revoked by owner"): boolean {
    const grantId = validId(grantIdInput, "grant ID");
    const grant = this.#grants.get(grantId);
    if (!grant || grant.revokedAtMs !== undefined) return false;
    this.#append("external_action.grant_revoked", { grantId, reason: text(reason, "revoke reason", 500), atMs: this.#now() });
    return true;
  }

  approveAction(approvalIdInput: string): ApprovalRecord {
    const id = validId(approvalIdInput, "approval ID");
    const approval = this.#approvals.get(id);
    if (!approval || approval.status !== "pending") throw new Error("Approval is not pending");
    const now = this.#now();
    if (now >= approval.expiresAtMs) {
      this.#append("external_action.expired", { approvalId: id, atMs: now });
      throw new Error("Approval has expired");
    }
    this.#append("external_action.approved", { approvalId: id, atMs: now });
    return clone(this.#approvals.get(id)!);
  }

  rejectAction(approvalIdInput: string): ApprovalRecord {
    const id = validId(approvalIdInput, "approval ID");
    const approval = this.#approvals.get(id);
    if (!approval || approval.status !== "pending") throw new Error("Approval is not pending");
    this.#append("external_action.rejected", { approvalId: id, atMs: this.#now() });
    return clone(this.#approvals.get(id)!);
  }

  async executeApprovedAction(approvalIdInput: string, sender: { send(action: ExactExternalAction, idempotencyKey: string): Promise<unknown> | unknown }): Promise<unknown> {
    const id = validId(approvalIdInput, "approval ID");
    const approval = this.#approvals.get(id);
    if (!approval) throw new Error("Unknown approval");
    if (approval.status === "executed") return clone(this.#effects.get(id)?.receipt);
    if (approval.status !== "approved") throw new Error("Explicit approval or an exact active grant is required before sending");
    const now = this.#now();
    if (now >= approval.expiresAtMs) {
      this.#append("external_action.expired", { approvalId: id, atMs: now });
      throw new Error("Approval or its exact-shape grant has expired");
    }
    if (approval.authorization === "exact_grant") {
      const grant = approval.grantId ? this.#grants.get(approval.grantId) : undefined;
      if (!grant || grant.revokedAtMs !== undefined || now >= grant.expiresAtMs || grant.actionHash !== approval.actionHash) throw new Error("The exact-shape grant is no longer active");
    }
    let effect = this.#effects.get(id);
    if (!effect) {
      const effectId = `effect:${id}`;
      this.#append("effect.pending", { approvalId: id, effectId, atMs: now });
      effect = this.#effects.get(id)!;
    }
    if (effect.status === "completed") return clone(effect.receipt);
    if (this.#effectBusy.has(id)) throw new Error("External action is already in progress");
    this.#effectBusy.add(id);
    try {
      let receipt: unknown;
      try { receipt = await sender.send(clone(approval.action), effect.effectId); }
      catch (error) {
        this.#append("effect.attempt_failed", { approvalId: id, effectId: effect.effectId, atMs: this.#now(), error: error instanceof Error ? redactString(error.message).slice(0, 500) : "fake effect failed" });
        throw error;
      }
      canonicalJson(receipt === undefined ? null : receipt);
      this.#append("effect.completed", { approvalId: id, effectId: effect.effectId, receipt: receipt === undefined ? null : receipt, atMs: this.#now() });
      return clone(this.#effects.get(id)?.receipt);
    } finally { this.#effectBusy.delete(id); }
  }

  remember(input: RememberInput): { readonly id: string; readonly value: string; readonly confidence: number; readonly source: MemorySource } {
    const key = text(input.key, "memory key", 200);
    const value = exactText(input.value, "memory value", 4_000);
    const speaker = text(input.speaker, "memory speaker", 120);
    const conversationId = text(input.conversationId, "memory conversation ID", 200);
    const category = input.category ?? "fact";
    const source = input.source ?? "owner_explicit";
    if (!MEMORY_CATEGORIES.has(category) || !MEMORY_SOURCES.has(source)) throw new TypeError("Invalid memory category or source");
    if (input.confidence !== undefined && (!Number.isFinite(input.confidence) || input.confidence < 0 || input.confidence > 1)) throw new TypeError("Memory confidence must be in [0, 1]");
    if (input.halfLifeDays !== undefined && (!Number.isFinite(input.halfLifeDays) || input.halfLifeDays <= 0 || input.halfLifeDays > 10_000)) throw new TypeError("Invalid memory half-life");
    const tags = input.tags === undefined ? [] : uniqueTexts(input.tags, "memory tags", 32);
    const atMs = timestamp(input.atMs ?? this.#now());
    const factId = `memory-${randomUUID()}`;
    const excerpt = input.excerpt === undefined ? undefined : exactText(input.excerpt, "memory excerpt", 200);
    const memoryInput = { subject: "owner", key, value, category, source, confidence: input.confidence, halfLifeDays: input.halfLifeDays, highImpact: input.highImpact, tags, provenance: { speaker, conversationId, timestamp: new Date(atMs).toISOString(), excerpt } };
    this.#append("memory.fact_added", { factId, input: memoryInput });
    const internalId = this.#memoryIdMap.get(factId);
    const scored = internalId ? this.#memory.query({ subject: "owner", text: key, now: new Date(atMs), limit: 50 }).find(item => item.fact.id === internalId) : undefined;
    return Object.freeze({ id: factId, value, confidence: scored?.effectiveConfidence ?? input.confidence ?? 0.9, source });
  }

  addOwnerMemoryEntry(input: OwnerMemoryInput): OwnerMemoryAddResult {
    const row = object(input, "owner-memory input");
    const allowed = ["id", "kind", "key", "value", "confidence", "provenance", "dueAtMs", "expiresAtMs"];
    if (Reflect.ownKeys(row).some(key => typeof key !== "string" || !allowed.includes(key)) ||
        !["kind", "key", "value", "provenance"].every(key => Object.hasOwn(row, key))) throw new TypeError("Invalid owner-memory input fields");
    const provenance = object(row.provenance, "owner-memory provenance");
    const provenanceKeys = Reflect.ownKeys(provenance);
    if (provenanceKeys.some(key => typeof key !== "string" || !["source", "recordedAtMs", "reference"].includes(key)) ||
        !["source", "recordedAtMs"].every(key => Object.hasOwn(provenance, key))) throw new TypeError("Invalid owner-memory provenance fields");
    const id = row.id === undefined ? `owner-memory-${randomUUID()}` : validId(row.id, "owner-memory ID");
    const draft: OwnerMemoryDraft = {
      id,
      kind: row.kind as OwnerMemoryDraft["kind"],
      key: row.key as string,
      value: row.value as string,
      ...(row.confidence === undefined ? {} : { confidence: row.confidence as number }),
      provenance: {
        source: provenance.source as OwnerMemorySource,
        recordedAtMs: provenance.recordedAtMs as number,
        ...(provenance.reference === undefined ? {} : { reference: provenance.reference as string }),
      },
      ...(row.dueAtMs === undefined ? {} : { dueAtMs: row.dueAtMs as number }),
      ...(row.expiresAtMs === undefined ? {} : { expiresAtMs: row.expiresAtMs as number }),
    };
    const plan = this.#ownerMemory.planAdd(draft);
    if (plan.duplicate) {
      const event = this.#append("owner_memory.deduplicated", {
        entryId: plan.duplicate.id, attemptedId: id, kind: plan.duplicate.kind, recordedAtMs: draft.provenance.recordedAtMs,
      });
      return Object.freeze({ entry: plan.duplicate, deduplicated: true, supersededIds: Object.freeze([]), auditSeq: event.seq });
    }
    const entry = plan.entry!;
    const event = this.#append("owner_memory.entry_added", { entry });
    return Object.freeze({ entry: this.#ownerMemory.get(entry.id)!, deduplicated: false, supersededIds: entry.supersedesIds, auditSeq: event.seq });
  }

  revokeOwnerMemoryEntry(idInput: string): boolean {
    const id = validId(idInput, "owner-memory ID");
    const entry = this.#ownerMemory.get(id);
    if (!entry || entry.status !== "active") return false;
    if (entry.standingInstructionId) return this.revokeStandingInstruction(entry.standingInstructionId);
    this.#append("owner_memory.entry_revoked", { entryId: id, atMs: this.#now() });
    return true;
  }

  retrieveOwnerMemory(query: string, options: OwnerMemoryQueryOptions = {}): OwnerMemoryRetrievalResult {
    const normalizedQuery = text(query, "owner-memory query", 1_000);
    const request = object(options, "owner-memory retrieval options");
    const keys = Reflect.ownKeys(request);
    if (keys.some(key => typeof key !== "string" || !["atMs", "limit", "minScore", "includeSuperseded"].includes(key))) throw new TypeError("Owner-memory retrieval options contain unknown fields");
    const atMs = timestamp((request.atMs as number | undefined) ?? this.#now(), "owner-memory retrieval time");
    const matches = this.#ownerMemory.retrieve(normalizedQuery, { ...options, atMs }, entry => this.#ownerMemoryVisible(entry, atMs));
    const event = this.#append("owner_memory.retrieved", {
      query: normalizedQuery, atMs,
      matches: matches.map(match => ({ entryId: match.entry.id, score: match.score })),
    });
    return Object.freeze({ matches, auditSeq: event.seq });
  }

  searchMemory(question: string, options: { readonly limit?: number; readonly minConfidence?: number; readonly atMs?: number } = {}): readonly MemorySearchResult[] {
    const query = text(question, "memory question", 1_000);
    const limit = options.limit ?? 10;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Invalid memory result limit");
    const atMs = timestamp(options.atMs ?? this.#now());
    return Object.freeze(this.#memory.query({ subject: "owner", text: query, limit, minConfidence: options.minConfidence ?? 0, now: new Date(atMs), touch: false })
      .map(memory => {
        const stable = clone(memory);
        stable.fact.id = this.#stableMemoryId(memory.fact.id);
        return Object.freeze({ memory: stable, source: memory.fact.source, speaker: memory.fact.provenance.speaker, ...(memory.fact.provenance.conversationId ? { conversationId: memory.fact.provenance.conversationId } : {}) });
      }));
  }

  generateDailyBriefing(atMs = this.#now()): DailyBriefing {
    const generatedAtMs = timestamp(atMs, "briefing generation time");
    const openTasks: DailyBriefingTask[] = [...this.#todos.values()]
      .filter((todo): todo is TodoRecord & { readonly state: "open" | "in_progress" } => todo.state === "open" || todo.state === "in_progress")
      .sort((a, b) => a.createdAtMs - b.createdAtMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(todo => Object.freeze({ id: todo.id, title: todo.title, state: todo.state }));
    const instructionUse = this.useStandingInstructions({ atMs: generatedAtMs });
    const memoryQuery = [`daily briefing`, ...openTasks.map(task => task.title)].join(" ");
    const retrieval = this.retrieveOwnerMemory(memoryQuery, { atMs: generatedAtMs, limit: 100 });
    const applicableInstructionIds = new Set([
      ...instructionUse.instructions.map(instruction => instruction.id),
      ...instructionUse.conflicts.flatMap(conflict => conflict.rules.map(instruction => instruction.id)),
    ]);
    const memoryHighlights: DailyBriefingMemoryHighlight[] = retrieval.matches
      .filter(match => !match.entry.standingInstructionId || applicableInstructionIds.has(match.entry.standingInstructionId))
      .slice(0, 5)
      .map(({ entry, score }) => Object.freeze({
        entryId: entry.id, kind: entry.kind, key: entry.key, value: entry.value, confidence: entry.confidence,
        source: entry.provenance.source, date: entry.provenance.date, score,
      }));
    const insideQuietHours = this.#quietHours ? this.#isQuietAt(this.#quietHours, generatedAtMs) : false;
    const generatedAtIso = new Date(generatedAtMs).toISOString();
    const lines = [`Daily briefing — ${generatedAtIso}`, "", "Memory highlights:"];
    if (memoryHighlights.length) lines.push(...memoryHighlights.map(item => `- ${item.key}: ${item.value} [${item.kind}; ${item.source}; ${item.date}; score ${item.score}]`));
    else lines.push("- No saved memory highlights.");
    lines.push("", "Open tasks:");
    if (openTasks.length) lines.push(...openTasks.map(task => `- [${task.id}] ${task.title} (${task.state})`));
    else lines.push("- No open tasks.");
    lines.push("", "Owner standing instructions:");
    if (instructionUse.instructions.length) lines.push(...instructionUse.instructions.map(instruction => `- ${instruction.key}: ${instruction.value}`));
    else if (!instructionUse.conflicts.length) lines.push("- None.");
    for (const conflict of instructionUse.conflicts) {
      lines.push(`- Conflict for ${conflict.key}; no rule selected:`);
      lines.push(...conflict.rules.map(rule => `  - ${rule.value}`));
    }
    if (insideQuietHours) lines.push("", "Quiet hours are active; hold proactive delivery.");
    return Object.freeze({
      generatedAtMs, generatedAtIso, quietHoursConfigured: this.#quietHours !== undefined, insideQuietHours,
      deliveryAllowed: !insideQuietHours, memoryHighlights: Object.freeze(memoryHighlights), openTasks: Object.freeze(openTasks),
      standingInstructionStatus: instructionUse.status, standingInstructions: instructionUse.instructions,
      standingInstructionConflicts: instructionUse.conflicts, text: lines.join("\n"),
    });
  }

  decayMemory(atMs = this.#now()) {
    const now = timestamp(atMs);
    const event = this.#journal.append("memory.decayed", { atMs: now }, this.#now());
    this.#apply(event);
    return this.#memory.decay({ now: new Date(now) });
  }

  snapshot(): AssistantSnapshot {
    const audit = this.#journal.events.map(event => Object.freeze({ seq: event.seq, atMs: event.atMs, type: event.type, hash: event.hash }));
    const memory: AssistantMemoryFact[] = this.#memory.query({ subject: "owner", limit: 100, now: new Date(this.#now()), touch: false }).map(item => Object.freeze({
      id: this.#stableMemoryId(item.fact.id), key: item.fact.key, value: item.fact.value, confidence: item.fact.confidence,
      effectiveConfidence: item.effectiveConfidence, source: item.fact.source, speaker: item.fact.provenance.speaker,
      ...(item.fact.provenance.conversationId ? { conversationId: item.fact.provenance.conversationId } : {}),
    }));
    return Object.freeze({
      assistantId: this.assistantId, ownerId: this.ownerId, conversationId: this.conversationId,
      messages: Object.freeze(clone(this.#messages)), memory: Object.freeze(memory), ownerMemory: this.#ownerMemory.list(), todos: Object.freeze([...this.#todos.values()].map(clone)),
      agents: Object.freeze([...this.#agents.values()].map(clone)), reports: Object.freeze([...this.#reports.values()].map(clone)),
      roundReviews: Object.freeze([...this.#roundReviews.values()].map(clone)), wakes: Object.freeze([...this.#wakes.values()].map(clone)), wakeOccurrences: Object.freeze([...this.#occurrences.values()].map(clone)),
      ...(this.#quietHours ? { quietHours: clone(this.#quietHours) } : {}),
      standingInstructions: Object.freeze([...this.#standingInstructions.values()].map(clone)),
      watchers: Object.freeze([...this.#watchers.values()].map(clone)), approvals: Object.freeze([...this.#approvals.values()].map(clone)),
      grants: Object.freeze([...this.#grants.values()].map(clone)), audit: Object.freeze(audit),
    });
  }

  pendingWork(): PendingWork {
    return Object.freeze({
      openTodoIds: Object.freeze([...this.#todos.values()].filter(todo => todo.state === "open" || todo.state === "in_progress").map(todo => todo.id)),
      activeAgentIds: Object.freeze([...this.#agents.values()].filter(agent => agent.state === "active").map(agent => agent.id)),
      pendingWakeKeys: Object.freeze([...this.#occurrences.values()].filter(occurrence => occurrence.status === "pending").map(occurrence => occurrence.idempotencyKey)),
      pendingEffectApprovalIds: Object.freeze([...this.#effects.values()].filter(effect => effect.status === "pending").map(effect => effect.approvalId)),
      pendingApprovalIds: Object.freeze([...this.#approvals.values()].filter(approval => approval.status === "pending").map(approval => approval.id)),
    });
  }

  verifyAudit(): AuditChainResult {
    const result = this.#journal.verify();
    return Object.freeze({ ...result });
  }

  exportAudit(): string {
    const events = this.#journal.events;
    let previousExportHash = GENESIS_EXPORT_HASH;
    const rows: RedactedAuditRow[] = events.map(event => {
      const body = { seq: event.seq, atMs: event.atMs, type: event.type, details: redactAuditData(event.type, event.data, redact), sourceHash: event.hash, previousExportHash };
      const row = Object.freeze({ ...body, exportHash: exportHash(body) });
      previousExportHash = row.exportHash;
      return row;
    });
    const source = this.#journal.verify();
    return [
      "# Local assistant audit export",
      "",
      `- Private source chain verified at export: **${source.valid ? "yes" : "no"}** (${source.eventCount} events; tip ${source.tipHash}).`,
      "- Details below are secret-redacted. `sourceHash` refers to the private event; `exportHash` chains the redacted projection and can be checked independently.",
      "",
      "```json",
      ...rows.map(row => JSON.stringify(row)),
      "```",
      "",
    ].join("\n");
  }

  #now(): number { return timestamp(this.#clock(), "clock"); }

  #append(type: string, data: unknown): JournalEvent {
    const event = this.#journal.append(type, data, this.#now());
    this.#apply(event);
    this.#applyMemory(event);
    return event;
  }

  #apply(event: JournalEvent): void {
    const data = object(event.data, `event ${event.type}`);
    switch (event.type) {
      case "assistant.initialized": break;
      case "inbound.received": {
        const message = data.message as InboundMessage;
        this.#inboundByKey.set(`${message.channel}:${message.messageId}`, clone(message));
        this.#messages.push(Object.freeze({ id: message.messageId, channel: message.channel, role: "owner", text: message.text, atMs: message.atMs, conversationId: message.conversationId, assistantId: "main", replyRoute: message.replyRoute }));
        break;
      }
      case "assistant.replied": this.#messages.push(clone(data.message as ConversationMessage)); break;
      case "todo.created": {
        const todo = data.todo as TodoRecord;
        this.#todos.set(todo.id, clone(todo));
        break;
      }
      case "task_agent.spawned": {
        const agent = data.agent as TaskAgentRecord;
        this.#agents.set(agent.id, clone(agent));
        const todo = this.#todos.get(agent.todoId);
        if (todo && todo.state === "open") this.#todos.set(todo.id, { ...todo, state: "in_progress", updatedAtMs: agent.createdAtMs });
        break;
      }
      case "task_agent.cancelled": {
        const agentId = String(data.agentId);
        const agent = this.#agents.get(agentId);
        if (agent) this.#agents.set(agentId, { ...agent, state: "cancelled" });
        break;
      }
      case "agent.reported": {
        const report = data.report as AgentReport;
        this.#reports.set(report.id, clone(report));
        const agent = this.#agents.get(report.agentId);
        if (agent) this.#agents.set(agent.id, { ...agent, state: "reported", reportId: report.id });
        const todo = this.#todos.get(report.todoId);
        if (todo) this.#todos.set(todo.id, { ...todo, state: "in_progress", updatedAtMs: report.atMs, reportIds: [...todo.reportIds, report.id] });
        break;
      }
      case "round_review.recorded": {
        const review = data.review as RoundSelfReview;
        this.#roundReviews.set(review.roundId, clone(review));
        break;
      }
      case "self_review.recorded": {
        const review = data.review as SelfReview;
        this.#reviews.set(review.id, clone(review));
        const todo = this.#todos.get(review.todoId);
        if (todo) this.#todos.set(todo.id, { ...todo, selfReview: clone(review), updatedAtMs: review.reviewedAtMs });
        break;
      }
      case "todo.state_changed": {
        const todo = this.#todos.get(String(data.todoId));
        if (todo) this.#todos.set(todo.id, { ...todo, state: todoState(data.state), updatedAtMs: Number(data.atMs) });
        break;
      }
      case "todo.completed": {
        const todoId = String(data.todoId);
        const todo = this.#todos.get(todoId);
        const review = this.#reviews.get(String(data.reviewId));
        if (todo && review) this.#todos.set(todoId, { ...todo, state: "done", selfReview: clone(review), updatedAtMs: Number(data.atMs) });
        break;
      }
      case "wake.scheduled": {
        const wake = data.wake as WakeRecord;
        this.#wakes.set(wake.id, clone(wake));
        break;
      }
      case "wake.cancelled": {
        const wake = this.#wakes.get(String(data.wakeId));
        if (wake) this.#wakes.set(wake.id, { ...wake, status: "cancelled" });
        break;
      }
      case "wake.quiet_hours_deferred": {
        const wake = this.#wakes.get(String(data.wakeId));
        if (wake) this.#wakes.set(wake.id, { ...wake, nextAtMs: timestamp(Number(data.resumeAtMs), "quiet-hours resume time") });
        break;
      }
      case "wake.quiet_hours_retry_deferred":
      case "wake.condition_checked":
      case "wake.failed": break;
      case "wake.claimed": {
        const occurrence = data.occurrence as WakeOccurrence;
        this.#occurrences.set(occurrence.id, clone(occurrence));
        break;
      }
      case "wake.completed": {
        const wake = this.#wakes.get(String(data.wakeId));
        const occurrence = this.#occurrences.get(String(data.occurrenceId));
        if (occurrence) this.#occurrences.set(occurrence.id, { ...occurrence, status: "completed", completedAtMs: Number(data.completedAtMs), result: clone(data.result) });
        if (wake && occurrence) {
          const nextAtMs = data.nextAtMs === null ? undefined : Number(data.nextAtMs);
          this.#wakes.set(wake.id, { ...wake, status: nextAtMs === undefined ? "completed" : "scheduled", nextAtMs, lastOccurrenceKey: occurrence.idempotencyKey });
        }
        break;
      }
      case "event_watcher.registered": {
        const watcher = data.watcher as EventWatcher;
        this.#watchers.set(watcher.id, clone(watcher));
        break;
      }
      case "fake_event.received": {
        const eventRecord = data.event as FakeEvent;
        this.#fakeEvents.set(eventRecord.id, clone(eventRecord));
        this.#fakeEventSeq.set(eventRecord.id, event.seq);
        break;
      }
      case "event_watcher.matched": {
        const watcherEventKey = String(data.watcherEventKey);
        const wake = data.wake as WakeRecord;
        this.#matchedWatcherEvents.add(watcherEventKey);
        this.#wakes.set(wake.id, clone(wake));
        break;
      }
      case "external_action.requested": {
        const approval = data.approval as ApprovalRecord;
        this.#approvals.set(approval.id, clone(approval));
        break;
      }
      case "external_action.grant_created": {
        const grant = data.grant as ExactGrantRecord;
        this.#grants.set(grant.id, clone(grant));
        break;
      }
      case "external_action.grant_revoked": {
        const grant = this.#grants.get(String(data.grantId));
        if (grant) this.#grants.set(grant.id, { ...grant, revokedAtMs: Number(data.atMs), revokedReason: String(data.reason) });
        break;
      }
      case "external_action.approved": {
        const approval = this.#approvals.get(String(data.approvalId));
        if (approval) this.#approvals.set(approval.id, { ...approval, status: "approved", decidedAtMs: Number(data.atMs) });
        break;
      }
      case "external_action.rejected": {
        const approval = this.#approvals.get(String(data.approvalId));
        if (approval) this.#approvals.set(approval.id, { ...approval, status: "rejected", decidedAtMs: Number(data.atMs) });
        break;
      }
      case "external_action.expired": {
        const approval = this.#approvals.get(String(data.approvalId));
        if (approval) this.#approvals.set(approval.id, { ...approval, status: "expired", decidedAtMs: Number(data.atMs) });
        break;
      }
      case "effect.pending": {
        const effect = { approvalId: String(data.approvalId), effectId: String(data.effectId), status: "pending" as const };
        this.#effects.set(effect.approvalId, effect);
        const approval = this.#approvals.get(effect.approvalId);
        if (approval) this.#approvals.set(approval.id, { ...approval, effectId: effect.effectId });
        break;
      }
      case "effect.attempt_failed": break;
      case "effect.completed": {
        const effect = this.#effects.get(String(data.approvalId));
        if (effect) this.#effects.set(effect.approvalId, { ...effect, status: "completed", receipt: clone(data.receipt) });
        const approval = this.#approvals.get(String(data.approvalId));
        if (approval) this.#approvals.set(approval.id, { ...approval, status: "executed", effectId: String(data.effectId) });
        break;
      }
      case "quiet_hours.updated": this.#quietHours = parseQuietHours(data.setting as QuietHoursSetting); break;
      case "quiet_hours.cleared": this.#quietHours = undefined; break;
      case "standing_instruction.created": {
        const rawInstruction = data.instruction as StandingInstructionRecord;
        const linkedMemory = data.memoryEntry as OwnerMemoryEntry | undefined;
        let instruction = clone(rawInstruction);
        if (linkedMemory) this.#ownerMemory.applyAdded(linkedMemory);
        else {
          const memoryEntryId = instruction.memoryEntryId ?? `standing-memory-${createHash("sha256").update(instruction.id).digest("hex").slice(0, 24)}`;
          const memoryPlan = this.#ownerMemory.planAdd({
            id: memoryEntryId, kind: "commitment", key: `standing_instruction.${instruction.id}`, value: `${instruction.key}: ${instruction.value}`, confidence: 1,
            provenance: { source: "standing_instruction", recordedAtMs: instruction.createdAtMs, reference: instruction.id },
            ...(instruction.expiresAtMs === undefined ? {} : { expiresAtMs: instruction.expiresAtMs }), standingInstructionId: instruction.id,
          });
          if (memoryPlan.entry) this.#ownerMemory.applyAdded(memoryPlan.entry);
          instruction = { ...instruction, memoryEntryId };
        }
        this.#standingInstructions.set(instruction.id, instruction);
        break;
      }
      case "standing_instruction.revoked": {
        const id = String(data.instructionId);
        const instruction = this.#standingInstructions.get(id);
        if (instruction) {
          const revokedAtMs = timestamp(Number(data.atMs), "standing-instruction revocation time");
          this.#standingInstructions.set(id, { ...instruction, revokedAtMs });
          const memoryEntryId = instruction.memoryEntryId ?? `standing-memory-${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;
          this.#ownerMemory.revoke(memoryEntryId, revokedAtMs);
        }
        break;
      }
      case "standing_instruction.used": break;
      case "owner_memory.entry_added": {
        const entry = data.entry as OwnerMemoryEntry;
        this.#ownerMemory.applyAdded(entry);
        break;
      }
      case "owner_memory.entry_revoked": this.#ownerMemory.revoke(String(data.entryId), timestamp(Number(data.atMs), "owner-memory revocation time")); break;
      case "owner_memory.deduplicated":
      case "owner_memory.retrieved": break;
      case "memory.fact_added":
      case "memory.decayed": break;
      default: throw new Error(`Unsupported personal-assistant journal event '${event.type}'`);
    }
  }

  #applyMemory(event: JournalEvent): void {
    if (event.type === "memory.fact_added") {
      const data = object(event.data, "memory fact event");
      const raw = object(data.input, "memory fact input");
      const rawProvenance = object(raw.provenance, "memory provenance");
      const atMs = timestamp(new Date(String(rawProvenance.timestamp ?? "")).getTime());
      const category = (MEMORY_CATEGORIES.has(raw.category as MemoryCategory) ? raw.category : "fact") as MemoryCategory;
      const source = (MEMORY_SOURCES.has(raw.source as MemorySource) ? raw.source : "owner_explicit") as MemorySource;
      const result = this.#memory.add({
        subject: "owner", key: String(raw.key), value: String(raw.value), category,
        source, ...(typeof raw.confidence === "number" ? { confidence: raw.confidence } : {}),
        ...(typeof raw.halfLifeDays === "number" ? { halfLifeDays: raw.halfLifeDays } : {}), ...(typeof raw.highImpact === "boolean" ? { highImpact: raw.highImpact } : {}),
        tags: Array.isArray(raw.tags) ? raw.tags as string[] : [],
        provenance: raw.provenance as { speaker?: string; conversationId?: string; excerpt?: string; timestamp?: string },
        now: new Date(atMs),
      });
      const factId = String(data.factId);
      this.#memoryIdMap.set(factId, result.fact.id);
      const kind = category === "preference" || category === "routine" ? "preference" : category === "constraint" ? "commitment" : "fact";
      const ownerPlan = this.#ownerMemory.planAdd({
        id: `legacy-${factId}`, kind, key: String(raw.key), value: String(raw.value),
        confidence: typeof raw.confidence === "number" ? raw.confidence : 0.9,
        provenance: { source, recordedAtMs: atMs, reference: factId },
      });
      if (ownerPlan.entry) this.#ownerMemory.applyAdded(ownerPlan.entry);
    } else if (event.type === "memory.decayed") {
      const data = object(event.data, "memory decay event");
      this.#memory.decay({ now: new Date(timestamp(Number(data.atMs))) });
    }
  }

  #validateEvidence(input: readonly { readonly id: string; readonly kind: EvidenceKind; readonly summary: string }[], atMs: number): EvidenceRecord[] {
    const ids = new Set<string>();
    return input.map((item, index) => {
      const id = validId(item.id, `evidence ID ${index + 1}`);
      if (ids.has(id)) throw new Error("Evidence IDs must be unique within a record");
      ids.add(id);
      if (!EVIDENCE_KINDS.has(item.kind)) throw new TypeError("Invalid evidence kind");
      return Object.freeze({ id, kind: item.kind, summary: text(item.summary, "evidence summary", 2_000), atMs });
    });
  }

  #stableMemoryId(internalId: string): string {
    for (const [stableId, storedId] of this.#memoryIdMap) if (storedId === internalId) return stableId;
    return internalId;
  }

  #isQuietAt(setting: QuietHoursSetting, atMs: number): boolean {
    let formatter = this.#timeZoneFormatters.get(setting.timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat("en-US", { timeZone: setting.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      this.#timeZoneFormatters.set(setting.timeZone, formatter);
    }
    const parts = formatter.formatToParts(new Date(atMs));
    const hour = Number(parts.find(part => part.type === "hour")?.value);
    const minute = Number(parts.find(part => part.type === "minute")?.value);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) throw new Error("Unable to resolve local quiet-hours time");
    const localMinute = (hour % 24) * 60 + minute;
    if (setting.startMinuteOfDay < setting.endMinuteOfDay) return localMinute >= setting.startMinuteOfDay && localMinute < setting.endMinuteOfDay;
    return localMinute >= setting.startMinuteOfDay || localMinute < setting.endMinuteOfDay;
  }

  #nextQuietHoursEnd(atMs: number): number {
    const setting = this.#quietHours;
    if (!setting) return atMs;
    const firstMinute = Math.ceil(atMs / 60_000) * 60_000;
    const deadline = Math.min(MAX_TIMESTAMP, atMs + 48 * 60 * 60_000);
    for (let candidate = firstMinute; candidate <= deadline; candidate += 60_000) {
      if (!this.#isQuietAt(setting, candidate)) return timestamp(candidate, "quiet-hours resume time");
    }
    throw new RangeError("Quiet hours have no representable end within 48 hours");
  }

  #scopeMatches(scope: StandingInstructionScope, context: StandingInstructionContext): boolean {
    if (scope.kind === "owner") return true;
    if (scope.kind === "todo") return context.todoId === scope.todoId;
    return context.channel === scope.channel;
  }

  #ownerMemoryVisible(entry: OwnerMemoryEntry, atMs: number): boolean {
    if (!entry.standingInstructionId) return true;
    const instruction = this.#standingInstructions.get(entry.standingInstructionId);
    return Boolean(instruction && instruction.revokedAtMs === undefined && (instruction.expiresAtMs === undefined || atMs < instruction.expiresAtMs));
  }

  #evaluateCondition(condition: WakeCondition): { readonly satisfied: boolean; readonly evidence: string } {
    if (condition.kind === "always") return Object.freeze({ satisfied: true, evidence: "condition=always" });
    const todo = this.#todos.get(condition.todoId);
    const actual = todo?.state ?? "missing";
    return Object.freeze({ satisfied: actual === condition.equals, evidence: `todo:${condition.todoId}.state=${actual}; expected=${condition.equals}` });
  }

  #nextAfterOccurrence(wake: WakeRecord, occurredAtMs: number): number | null {
    if (wake.kind === "once") return null;
    if (wake.kind === "interval") {
      const nextAtMs = occurredAtMs + wake.intervalMs!;
      return nextAtMs <= MAX_TIMESTAMP ? timestamp(nextAtMs, "next interval wake") : null;
    }
    try { return timestamp(nextCronTime(wake.cron!, occurredAtMs), "next cron wake"); }
    catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }

  #reconcileWatchers(): void {
    for (const event of this.#fakeEvents.values()) {
      for (const watcher of this.#watchers.values()) {
        if (!watcher.enabled || watcher.eventName !== event.name || (this.#fakeEventSeq.get(event.id) ?? 0) <= watcher.createdSeq) continue;
        if (watcher.fieldEquals && !fieldMatches(event, watcher.fieldEquals.field, watcher.fieldEquals.value)) continue;
        const watcherEventKey = `${watcher.id}:${event.id}`;
        if (this.#matchedWatcherEvents.has(watcherEventKey)) continue;
        const wakeId = `watch-${createHash("sha256").update(watcherEventKey).digest("hex").slice(0, 24)}`;
        if (this.#wakes.has(wakeId)) continue;
        const condition: WakeCondition = Object.freeze({ kind: "always" });
        const wake: WakeRecord = Object.freeze({ id: wakeId, kind: "once", dueAtMs: event.atMs, nextAtMs: event.atMs, condition, purpose: "watcher", createdAtMs: event.atMs, status: "scheduled", eventId: event.id, ...(watcher.todoId ? { todoId: watcher.todoId } : {}) });
        this.#append("event_watcher.matched", { watcherEventKey, watcherId: watcher.id, eventId: event.id, wake });
      }
    }
  }
}

/** Require complete verification of the public redacted export chain. */
export type { ExactExternalAction } from "@open-instinct/owner-policy";
