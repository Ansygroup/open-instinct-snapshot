import type { WakeEffectRecord } from "./wake-effects.js";
import type { JournalRow, OutcomeAudit, OutcomeJournal } from "./journal.js";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { SelfAuditVerifier, type SelfAuditVerificationInput } from "./verification.js";
// Copyright (c) the project owner

export type OpenLedgerState = "open" | "in_progress";
export type ClosedLedgerState = "done" | "blocked" | "failed";
export type LedgerTaskState = OpenLedgerState | ClosedLedgerState;

export type EvidenceKind =
  | "test_output"
  | "page_snapshot"
  | "tool_receipt"
  | "command_output"
  | "external_confirmation";

export interface LedgerEvidence {
  readonly kind: EvidenceKind;
  readonly summary: string;
  readonly artifactRef?: string;
  readonly recordedAtMs: number;
}

export interface FollowUpWake {
  readonly wakeId: string;
  readonly wakeAtMs: number;
  readonly reason: string;
  firedAtMs?: number;
}

export interface OutcomeTaskRecord {
  readonly taskId: string;
  readonly ownerId: string;
  readonly requestText: string;
  readonly requiredDeliverables?: readonly string[];
  readonly createdAtMs: number;
  readonly dueAtMs: number;
  state: LedgerTaskState;
  closedAtMs?: number;
  completionVerification?: "passed" | "owner-waived";
  headlineResult?: string;
  blockerOrFailureDetail?: string;
  nextActionRecommended?: string;
  readonly evidence: LedgerEvidence[];
  readonly followUps: FollowUpWake[];
  fastAckSentAtMs?: number;
  fastAckMessage?: string;
  completionReportSentAtMs?: number;
  completionReportMessage?: string;
}

export interface OpenTaskInput {
  readonly taskId?: string;
  readonly ownerId: string;
  readonly requestText: string;
  readonly requiredDeliverables?: readonly string[];
  readonly dueAtMs?: number;
  readonly defaultSlaMs?: number;
  readonly initialFollowUpMs?: number;
}

export interface CloseDoneInput {
  readonly taskId: string;
  readonly headlineResult: string;
  readonly evidence: readonly Omit<LedgerEvidence, "recordedAtMs">[];
}

export interface CloseBlockedOrFailedInput {
  readonly taskId: string;
  readonly state: "blocked" | "failed";
  readonly headlineResult: string;
  readonly detail: string;
  readonly nextActionRecommended?: string;
  readonly evidence?: readonly Omit<LedgerEvidence, "recordedAtMs">[];
}

const PREAMBLE_FLUFF_RE =
  /^(?:(?:sure[,!.]?|certainly[,!.]?|of course[,!.]?|i\s+(?:have|went ahead and|successfully)|here\s+is\s+(?:the\s+)?result[:\s]*)\s*)+/i;

/**
 * Formats a concise, results-first short summary:
 * - Leads directly with the concrete outcome (`DONE`, `BLOCKED`, or `FAILED` + stripped headline).
 * - Appends compact evidence count or recommended next step on at most a second short line.
 * - Caps length (`maxChars`, default 200) without chatty filler.
 */
export function formatResultsFirstSummary(
  task: Pick<
    OutcomeTaskRecord,
    | "state"
    | "headlineResult"
    | "blockerOrFailureDetail"
    | "nextActionRecommended"
    | "evidence"
  >,
  maxChars = 200,
): string {
  const cleanHeadline = (task.headlineResult ?? "Task updated")
    .replace(PREAMBLE_FLUFF_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  const cappedLead =
    cleanHeadline.charAt(0).toUpperCase() + cleanHeadline.slice(1);

  let body: string;
  if (task.state === "done") {
    const evLabel =
      task.evidence.length > 0
        ? ` [evidence: ${task.evidence.map((e) => e.kind).join(", ")}]`
        : "";
    body = `${cappedLead}${evLabel}`;
  } else if (task.state === "blocked") {
    const next = task.nextActionRecommended
      ? ` Next: ${task.nextActionRecommended}`
      : "";
    body = `Blocked — ${cappedLead} (${task.blockerOrFailureDetail ?? "awaiting input"}).${next}`;
  } else if (task.state === "failed") {
    const next = task.nextActionRecommended
      ? ` Next: ${task.nextActionRecommended}`
      : "";
    body = `Failed — ${cappedLead} (${task.blockerOrFailureDetail ?? "unrecoverable error"}).${next}`;
  } else {
    body = `Working — ${cappedLead}`;
  }

  if (body.length <= maxChars) return body;
  return `${body.slice(0, maxChars - 3).trimEnd()}...`;
}

/**
 * Durable in-memory task outcome ledger guaranteeing:
 * 1. Every task tracks `ownerId`, `dueAtMs`, `evidence`, and scheduled `followUps`.
 * 2. Fast initial acknowledgment (`acknowledgeTask`) emitted at most once, followed by
 *    a **single** completion report (`emitCompletionReport`) only when in a closed state (`done`, `blocked`, `failed`).
 * 3. `done` requires at least one concrete `LedgerEvidence` item (`test_output`, `page_snapshot`, `tool_receipt`, etc.).
 * 4. Overdue open tasks without closure automatically surface on `pollDueWakesAndOverdue()` or transition to `failed`/`blocked` via `sweepExpiredTasks()`.
 */
export class OutcomeLedger {
  private readonly nowMs: () => number;
  readonly #tasks = new Map<string, OutcomeTaskRecord>();
  private taskSeq = 1;
  private wakeSeq = 1;

  readonly #ownerPolicy?: OwnerPolicyStore;
  readonly #journal?: OutcomeJournal;
  readonly #effects = new Map<string, WakeEffectRecord>();
  readonly #audit: OutcomeAudit[] = [];
  constructor(options?: { nowMs?: () => number; ownerPolicy?: OwnerPolicyStore; journal?: OutcomeJournal; initialRows?: readonly JournalRow[] }) {
    this.#journal = options?.journal;
    for (const row of options?.initialRows ?? this.#journal?.replay() ?? []) {
      if (row.kind === "audit") this.#audit.push(row.entry);
      else if (row.kind === "effect") this.#effects.set(row.effect.key, row.effect);
      else {
        this.#tasks.set(row.task.taskId, row.task);
        for (const wake of row.task.followUps) this.wakeSeq = Math.max(this.wakeSeq, (Number(wake.wakeId.slice(5)) || 0) + 1);
      }
    }
    this.#ownerPolicy = options?.ownerPolicy;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  public recordAudit(entry: OutcomeAudit): void {
    const owned = structuredClone(entry);
    this.#journal?.append([{ kind: "audit", entry: owned }]);
    this.#audit.push(owned);
  }

  public auditRecords(): readonly OutcomeAudit[] { return structuredClone(this.#audit); }
  public auditRecordCount(): number { return this.#audit.length; }

  public getWakeEffect(key: string): WakeEffectRecord | undefined { return structuredClone(this.#effects.get(key)); }

  public planWakeEffect(effect: WakeEffectRecord): WakeEffectRecord {
    const existing = this.#effects.get(effect.key);
    if (existing) return structuredClone(existing);
    const task = this.requireTask(effect.taskId);
    if (effect.state !== "planned" || !task.followUps.some(wake => wake.wakeId === effect.wakeId && wake.firedAtMs === undefined)) {
      throw new Error("Effects require a pending wake");
    }
    const owned = structuredClone(effect);
    this.#journal?.append([{ kind: "effect", effect: owned }]);
    this.#effects.set(owned.key, owned);
    return structuredClone(owned);
  }

  /** A durable local application receipt. For journal-local effects the receipt payload is the effect. */
  public markWakeEffectApplied(key: string): boolean {
    const effect = this.#effects.get(key);
    if (!effect) throw new Error("Unknown wake effect");
    if (effect.state === "applied") return false;
    const applied = { ...effect, state: "applied" as const };
    this.#journal?.append([{ kind: "effect", effect: applied }]);
    this.#effects.set(key, applied);
    return true;
  }

  #commit(...tasks: OutcomeTaskRecord[]): void {
    if (!tasks.length) return;
    this.#journal?.append(tasks.map(task => ({ kind: "task", task })));
    for (const task of tasks) this.#tasks.set(task.taskId, task);
  }

  public openTask(input: OpenTaskInput): {
    task: OutcomeTaskRecord;
    fastAckMessage: string;
  } {
    const now = this.nowMs();
    let taskId = input.taskId;
    if (taskId === undefined) {
      do { taskId = `task-${this.taskSeq++}`; } while (this.#tasks.has(taskId));
    }
    if (this.#tasks.has(taskId)) throw new Error("Task ID already exists");
    const dueAtMs = input.dueAtMs ?? now + (input.defaultSlaMs ?? 300_000);
    const shortReq =
      input.requestText.length > 64
        ? `${input.requestText.slice(0, 61).trimEnd()}...`
        : input.requestText;
    const fastAckMessage = `On it: ${shortReq}`;

    const followUps: FollowUpWake[] = [];
    if (input.initialFollowUpMs !== undefined && input.initialFollowUpMs > 0) {
      followUps.push({
        wakeId: `wake-${this.wakeSeq++}`,
        wakeAtMs: now + input.initialFollowUpMs,
        reason: "initial_progress_check",
      });
    }

    const rec: OutcomeTaskRecord = {
      taskId,
      ownerId: input.ownerId,
      requestText: input.requestText,
      ...(input.requiredDeliverables ? { requiredDeliverables: [...input.requiredDeliverables] } : {}),
      createdAtMs: now,
      dueAtMs,
      state: "in_progress",
      evidence: [],
      followUps,
      fastAckSentAtMs: now,
      fastAckMessage,
    };

    this.#commit(rec);
    return { task: structuredClone(rec), fastAckMessage };
  }

  public scheduleFollowUp(
    taskId: string,
    wakeAtMs: number,
    reason: string,
  ): FollowUpWake {
    const rec = this.requireTask(taskId);
    if (this.isClosed(rec.state)) {
      throw new Error(`Cannot schedule follow-up on closed task '${taskId}' (${rec.state})`);
    }
    const wake: FollowUpWake = {
      wakeId: `wake-${this.wakeSeq++}`,
      wakeAtMs,
      reason,
    };
    rec.followUps.push(wake);
    this.#commit(rec);
    return structuredClone(wake);
  }

  public addEvidence(
    taskId: string,
    evidence: Omit<LedgerEvidence, "recordedAtMs">,
  ): OutcomeTaskRecord {
    const rec = this.requireTask(taskId);
    rec.evidence.push({
      ...evidence,
      recordedAtMs: this.nowMs(),
    });
    this.#commit(rec);
    return structuredClone(rec);
  }

  public closeDone(input: CloseDoneInput): {
    task: OutcomeTaskRecord;
    completionReport: string;
  } {
    if (this.#ownerPolicy?.requiresTaskVerification(input.taskId) !== false) {
      throw new Error("Verified completion required");
    }
    return this.#sealDone(input, "owner-waived");
  }

  public verifyCompletion(input: SelfAuditVerificationInput) {
    const task = this.requireTask(input.taskId);
    this.assertNotClosed(task);
    const bound = { ...input, originalRequest: task.requestText,
      requiredDeliverables: [...new Set([...(task.requiredDeliverables ?? []), ...(input.requiredDeliverables ?? [])])] };
    const verification = new SelfAuditVerifier().verify(bound);
    if (verification.passedForDone || this.#ownerPolicy?.requiresTaskVerification(task.taskId) === false) {
      const headlineResult = verification.passedForDone
        ? (verification.weakSpotReport.hasWeakSpots ? `${bound.proposedResult} (${verification.weakSpotReport.summaryText})` : bound.proposedResult)
        : `${bound.proposedResult} (owner waived verification; ${verification.weakSpotReport.summaryText})`;
      const closed = this.#sealDone({ taskId: task.taskId, headlineResult, evidence: bound.evidence }, verification.passedForDone ? "passed" : "owner-waived");
      return { verification, closedState: "done" as const, completionReport: closed.completionReport };
    }
    const closed = this.closeBlockedOrFailed({ taskId: task.taskId, state: "blocked", headlineResult: "Verification did not pass",
      detail: verification.weakSpotReport.summaryText, evidence: bound.evidence });
    return { verification, closedState: "blocked" as const, completionReport: closed.completionReport };
  }

  #sealDone(input: CloseDoneInput, verification: "passed" | "owner-waived"): { task: OutcomeTaskRecord; completionReport: string } {
    const rec = this.requireTask(input.taskId);
    this.assertNotClosed(rec);

    const now = this.nowMs();
    for (const ev of input.evidence) {
      rec.evidence.push({ ...ev, recordedAtMs: now });
    }
    if (rec.evidence.length === 0 && this.#ownerPolicy?.requiresTaskVerification(rec.taskId) !== false) {
      throw new Error(
        `Cannot mark task '${input.taskId}' as 'done' without at least one recorded evidence item`,
      );
    }

    rec.state = "done";
    rec.completionVerification = verification;
    rec.closedAtMs = now;
    rec.headlineResult = input.headlineResult;
    const report = this.sealSingleCompletionReport(rec, now);
    this.#commit(rec);
    return { task: structuredClone(rec), completionReport: report };
  }

  public closeBlockedOrFailed(input: CloseBlockedOrFailedInput): {
    task: OutcomeTaskRecord;
    completionReport: string;
  } {
    if (input.state !== "blocked" && input.state !== "failed") throw new Error("Invalid non-success state");
    const rec = this.requireTask(input.taskId);
    this.assertNotClosed(rec);

    const now = this.nowMs();
    if (input.evidence) {
      for (const ev of input.evidence) {
        rec.evidence.push({ ...ev, recordedAtMs: now });
      }
    }

    rec.state = input.state;
    rec.closedAtMs = now;
    rec.headlineResult = input.headlineResult;
    rec.blockerOrFailureDetail = input.detail;
    if (input.nextActionRecommended) {
      rec.nextActionRecommended = input.nextActionRecommended;
    }

    const report = this.sealSingleCompletionReport(rec, now);
    this.#commit(rec);
    return { task: structuredClone(rec), completionReport: report };
  }

  /**
   * Guarantees that a closed task emits its completion report **once and only once**
   * (preventing chatty duplicate completion pings).
   */
  public consumeCompletionReportOnce(taskId: string): string | null {
    const rec = this.requireTask(taskId);
    if (!this.isClosed(rec.state) || !rec.completionReportMessage) return null;
    if ((rec as unknown as { _reportConsumed?: boolean })._reportConsumed) {
      return null;
    }
    (rec as unknown as { _reportConsumed?: boolean })._reportConsumed = true;
    this.#commit(rec);
    return rec.completionReportMessage;
  }

  /**
   * Fires any pending follow-up wakes (`wakeAtMs <= now`) on open tasks and returns
   * both fired wakes and overdue tasks (`dueAtMs < now`).
   */
  public pollDueWakes(): {
    firedWakes: Array<{ taskId: string; ownerId: string; wake: FollowUpWake }>;
    overdueTasks: OutcomeTaskRecord[];
  } {
    const due = this.pendingWakes();
    for (const { taskId, wake } of due) this.acknowledgeWake(taskId, wake.wakeId);
    return {
      firedWakes: due.map(item => ({ ...item, wake: { ...item.wake, firedAtMs: this.nowMs() } })),
      overdueTasks: this.listTasks().filter(task => !this.isClosed(task.state) && task.dueAtMs < this.nowMs()),
    };
  }

  public pendingWakes(): Array<{ taskId: string; ownerId: string; wake: FollowUpWake }> {
    const now = this.nowMs();
    const due: Array<{ taskId: string; ownerId: string; wake: FollowUpWake }> = [];
    for (const task of this.#tasks.values()) if (!this.isClosed(task.state)) {
      for (const wake of task.followUps) if (wake.firedAtMs === undefined && wake.wakeAtMs <= now) {
        due.push({ taskId: task.taskId, ownerId: task.ownerId, wake: structuredClone(wake) });
      }
    }
    return due.sort((a, b) => a.wake.wakeAtMs - b.wake.wakeAtMs);
  }

  public acknowledgeWake(taskId: string, wakeId: string): void {
    const task = this.requireTask(taskId);
    const wake = task.followUps.find(item => item.wakeId === wakeId);
    if (!wake || wake.firedAtMs !== undefined) return;
    wake.firedAtMs = this.nowMs();
    this.#commit(task);
  }

  /**
   * Ensures zero zombie open tasks: closes any overdue unclosed task past `dueAtMs`
   * into `"failed"` (`reason: "due_time_exceeded"`) and seals its single completion report.
   */
  public sweepOverdueToFailed(): OutcomeTaskRecord[] {
    const now = this.nowMs();
    const swept: OutcomeTaskRecord[] = [];
    for (const stored of this.#tasks.values()) {
      if (!this.isClosed(stored.state) && now > stored.dueAtMs) {
        const rec = structuredClone(stored);
        rec.state = "failed";
        rec.closedAtMs = now;
        rec.headlineResult = `Timed out on: ${rec.requestText}`;
        rec.blockerOrFailureDetail = "due_time_exceeded";
        rec.nextActionRecommended = "Retry with narrower scope or higher timeout";
        this.sealSingleCompletionReport(rec, now);
        swept.push(structuredClone(rec));
      }
    }
    this.#commit(...swept);
    return structuredClone(swept);
  }

  public getTask(taskId: string): OutcomeTaskRecord | undefined {
    const rec = this.#tasks.get(taskId);
    if (!rec) return undefined;
    const cloned = structuredClone(rec);
    delete (cloned as unknown as { _reportConsumed?: boolean })._reportConsumed;
    return cloned;
  }

  public listTasks(filter?: { state?: LedgerTaskState; ownerId?: string }): OutcomeTaskRecord[] {
    const out: OutcomeTaskRecord[] = [];
    for (const rec of this.#tasks.values()) {
      if (filter?.state && rec.state !== filter.state) continue;
      if (filter?.ownerId && rec.ownerId !== filter.ownerId) continue;
      const cloned = structuredClone(rec);
      delete (cloned as unknown as { _reportConsumed?: boolean })._reportConsumed;
      out.push(cloned);
    }
    return out;
  }

  private isClosed(state: LedgerTaskState): state is ClosedLedgerState {
    return state === "done" || state === "blocked" || state === "failed";
  }

  private assertNotClosed(rec: OutcomeTaskRecord): void {
    if (this.isClosed(rec.state)) {
      throw new Error(
        `Task '${rec.taskId}' is already closed in state '${rec.state}' and cannot be closed again`,
      );
    }
  }

  private sealSingleCompletionReport(rec: OutcomeTaskRecord, now: number): string {
    if (rec.completionReportMessage !== undefined) {
      return rec.completionReportMessage;
    }
    const summary = formatResultsFirstSummary(rec);
    rec.completionReportSentAtMs = now;
    rec.completionReportMessage = summary;
    return summary;
  }

  private requireTask(taskId: string): OutcomeTaskRecord {
    const rec = this.#tasks.get(taskId);
    if (!rec) throw new Error(`Unknown ledger task '${taskId}'`);
    return structuredClone(rec);
  }
}
