// Copyright (c) the project owner
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+|(?<![@\p{L}\p{N}.-])(?:[\p{L}\p{N}-]+\.)+(?:com|org|net|edu|gov|io|ai|co|uk|eg|example|invalid)(?:[/?#][^\s<>"']*)?/giu;
const MAIL_PATTERN = /[\p{L}\p{N}._%+!#$&'*=/^`{|}~-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;
const PHONE_PATTERN = /(?<![\p{L}\p{N}])(?:\+|00)?(?:\(\p{Nd}{2,4}\)|\p{Nd})[\p{Nd} .()\u00a0-]{5,28}\p{Nd}(?![\p{L}\p{N}])/gu;
const ID_PATTERN = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b(?:[a-z][\w-]*[-_])?id\s*[:=#-]\s*[\w./-]{2,128}|\b(?:usr|msg|acct|cust|contact|record|user|ticket|participant|employee)_[\w-]+/giu;
export function redactEvaluationText(input: string): string {
  if (typeof input !== "string" || input.length > 32_768) throw new Error("Redaction input is invalid or too large");
  return input.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, "")
    .replace(MAIL_PATTERN, "[email]").replace(URL_PATTERN, "[url]").replace(ID_PATTERN, "[id]")
    .replace(PHONE_PATTERN, value => (value.match(/\p{Nd}/gu)?.length ?? 0) >= 7 ? "[phone]" : value);
}
export const DEFAULT_EVALUATION_FIELDS = Object.freeze({ title: "text", body: "text", subject: "text", notes: "text", email: "omit", phone: "omit", url: "omit", id: "omit" } as const);
export function redactEvaluationFields(input: Readonly<Record<string, unknown>>, rules: Readonly<Record<string, "text" | "omit">> = DEFAULT_EVALUATION_FIELDS): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Expected a flat evaluation record");
  const out: [string, string][] = [];
  for (const field of Object.keys(rules)) if (rules[field] === "text" && Object.hasOwn(input, field)) {
    const value = input[field];
    if (typeof value !== "string") throw new Error("Allowed evaluation text fields must be strings");
    out.push([field, redactEvaluationText(value)]);
  }
  return Object.fromEntries(out);
}

export interface EvaluationConsent {
  readonly id: string; readonly subjectId: string; readonly grantedAtMs: number; readonly expiresAtMs: number;
  readonly corpus: readonly string[]; readonly tasks: readonly string[]; readonly primaryProviders: readonly string[]; readonly shadowProviders: readonly string[];
  readonly maxSpendMicros: number; readonly fields: readonly string[];
}
export type EvaluationStopReason = "disabled" | "expired" | "budget" | "task_limit" | "two_timeouts" | "unaccounted_spend" | "kill_switch" | "artifact_failure";
export type EvaluationArtifactStore = { put(id: string, redactedText: string): void; delete(id: string): void };
export interface EvaluationAdmission {
  readonly episodeId: string; readonly consentId: string; readonly corpus: string; readonly task: string;
  readonly provider: string; readonly shadowProvider?: string; readonly reserveMicros: number; readonly fields: Readonly<Record<string, unknown>>;
}
type AdmissionRecord = { consentId: string; subjectId: string; reserveMicros: number };
type AggregateRow = { subjectId: string; passed: boolean; latencyMs: number; spendMicros: number };
const opaque = /^[a-zA-Z0-9._-]{1,120}$/;
const amount = (n: number) => Number.isSafeInteger(n) && n >= 0;

/** No transport. Callers must authenticate consent and pass only returned redacted fields to any future adapter. */
export class LiveEvaluationSafety {
  readonly #consents = new Map<string, EvaluationConsent>();
  readonly #revoked = new Set<string>();
  readonly #seen = new Set<string>();
  readonly #reserved = new Map<string, AdmissionRecord>();
  readonly #episodeCancels = new Map<string, AbortController>();
  readonly #metrics = new Map<string, AggregateRow>();
  readonly #spentByConsent = new Map<string, number>();
  readonly #pendingDeletes = new Map<string, Set<string>>();
  readonly #cancel = new AbortController();
  readonly #clock: () => number;
  #spent = 0;
  #timeouts = 0;
  #reason?: EvaluationStopReason;
  constructor(private readonly policy: OwnerPolicyStore, private readonly artifacts: EvaluationArtifactStore, clock: () => number = Date.now) { this.#clock = clock; }
  get signal(): AbortSignal { return this.#cancel.signal; }
  get stopReason() { this.#poll(); return this.#reason; }
  #stop(reason: EvaluationStopReason): never {
    if (!this.#reason || reason === "unaccounted_spend" || (reason === "kill_switch" && this.#reason === "task_limit")) this.#reason = reason;
    if (this.#reason !== "task_limit") this.#cancel.abort(this.#reason);
    throw new Error(`Evaluation stopped: ${this.#reason}`);
  }
  #reservedMicros(consentId?: string) {
    let total = 0;
    for (const entry of this.#reserved.values()) if (consentId === undefined || entry.consentId === consentId) total += entry.reserveMicros;
    return total;
  }
  #poll() {
    if (this.#reason && this.#reason !== "task_limit") return;
    const settings = this.policy.settings.liveEval;
    if (!settings.enabled) this.#reason = "disabled";
    else if (settings.expiresAtMs === null || this.#clock() >= settings.expiresAtMs) this.#reason = "expired";
    else if (this.#reservedMicros() > settings.maxSpendMicros - this.#spent) this.#reason = "budget";
    if (this.#reason && this.#reason !== "task_limit") this.#cancel.abort(this.#reason);
  }
  tick(): void {
    this.#poll();
    const now = this.#clock();
    for (const [id, active] of this.#reserved) {
      const consent = this.#consents.get(active.consentId);
      if (!consent || now >= consent.expiresAtMs) this.#episodeCancels.get(id)?.abort("consent_expired_or_withdrawn");
    }
  }
  kill(): void { if (!this.#reason || this.#reason === "task_limit") this.#reason = "kill_switch"; this.#cancel.abort(this.#reason); }
  grant(consent: EvaluationConsent): void {
    const validList = (v: readonly string[], required: boolean) => Array.isArray(v) && (!required || v.length > 0) && v.length <= 50 && v.every(s => typeof s === "string" && opaque.test(s));
    if (![consent.id, consent.subjectId].every(v => typeof v === "string" && opaque.test(v)) || this.#consents.has(consent.id) || this.#revoked.has(consent.subjectId) ||
      !amount(consent.grantedAtMs) || !amount(consent.expiresAtMs) || consent.grantedAtMs > this.#clock() || consent.expiresAtMs <= this.#clock() ||
      !amount(consent.maxSpendMicros) || !validList(consent.corpus, true) || !validList(consent.tasks, true) || !validList(consent.primaryProviders, true) ||
      !validList(consent.shadowProviders, false) || !validList(consent.fields, true) || consent.fields.some(f => !Object.hasOwn(DEFAULT_EVALUATION_FIELDS, f) || DEFAULT_EVALUATION_FIELDS[f as keyof typeof DEFAULT_EVALUATION_FIELDS] !== "text")) throw new Error("Invalid evaluation consent");
    this.#consents.set(consent.id, structuredClone(consent));
  }
  prepare(input: EvaluationAdmission): { fields: Record<string, string>; signal: AbortSignal } {
    this.#poll();
    if (this.#reason) throw new Error(`Evaluation stopped: ${this.#reason}`);
    const settings = this.policy.settings.liveEval;
    if (this.#seen.size >= settings.maxTasks) this.#stop("task_limit");
    if (this.#reserved.size >= settings.maxConcurrency) throw new Error("Evaluation concurrency limit reached");
    if (typeof input.episodeId !== "string" || !opaque.test(input.episodeId) || this.#seen.has(input.episodeId) || !amount(input.reserveMicros)) throw new Error("Invalid or duplicate evaluation episode");
    const consent = this.#consents.get(input.consentId);
    if (!consent || this.#revoked.has(consent.subjectId) || this.#clock() >= consent.expiresAtMs) throw new Error("Active evaluation consent required");
    if (!consent.corpus.includes(input.corpus) || !consent.tasks.includes(input.task) || !consent.primaryProviders.includes(input.provider) ||
      (input.shadowProvider !== undefined && (!settings.shadowEnabled || !consent.shadowProviders.includes(input.shadowProvider)))) throw new Error("Evaluation outside consented scope");
    if (input.reserveMicros > settings.maxSpendMicros - this.#spent - this.#reservedMicros()) this.#stop("budget");
    if (input.reserveMicros > consent.maxSpendMicros - (this.#spentByConsent.get(consent.id) ?? 0) - this.#reservedMicros(consent.id)) throw new Error("Consent budget exceeded");
    const fields = redactEvaluationFields(input.fields, Object.fromEntries(consent.fields.map(f => [f, "text"])));
    this.#seen.add(input.episodeId);
    this.#reserved.set(input.episodeId, { consentId: consent.id, subjectId: consent.subjectId, reserveMicros: input.reserveMicros });
    const controller = new AbortController(); this.#episodeCancels.set(input.episodeId, controller);
    return { fields, signal: AbortSignal.any([this.signal, controller.signal]) };
  }
  finish(episodeId: string, result: { outcome: "passed" | "failed" | "timeout"; latencyMs: number; spendMicros: number | null; output?: string }): void {
    const admission = this.#reserved.get(episodeId);
    if (!admission) throw new Error("No outstanding evaluation reservation");
    this.#reserved.delete(episodeId); this.#episodeCancels.delete(episodeId);
    if (result.spendMicros === null || !amount(result.spendMicros)) this.#stop("unaccounted_spend");
    this.#spent += result.spendMicros;
    this.#spentByConsent.set(admission.consentId, (this.#spentByConsent.get(admission.consentId) ?? 0) + result.spendMicros);
    if (!amount(this.#spent) || result.spendMicros > admission.reserveMicros) this.#stop("unaccounted_spend");
    this.#poll();
    if (this.#reason && this.#reason !== "task_limit") return;
    const consent = this.#consents.get(admission.consentId);
    if (!consent || this.#revoked.has(admission.subjectId) || this.#clock() >= consent.expiresAtMs) return;
    if (!["passed", "failed", "timeout"].includes(result.outcome) || !Number.isFinite(result.latencyMs) || result.latencyMs < 0) throw new Error("Invalid evaluation result");
    this.#timeouts = result.outcome === "timeout" ? this.#timeouts + 1 : 0;
    if (result.output !== undefined) {
      try {
        const redacted = redactEvaluationText(result.output);
        this.#deletions(admission.subjectId).add(episodeId);
        this.artifacts.put(episodeId, redacted);
      } catch { this.#stop("artifact_failure"); }
    }
    this.#metrics.set(episodeId, { subjectId: admission.subjectId, passed: result.outcome === "passed", latencyMs: result.latencyMs, spendMicros: result.spendMicros });
    if (this.#timeouts >= 2) this.#stop("two_timeouts");
  }
  #deletions(subjectId: string) {
    const existing = this.#pendingDeletes.get(subjectId);
    if (existing) return existing;
    const next = new Set<string>(); this.#pendingDeletes.set(subjectId, next); return next;
  }
  withdraw(subjectId: string): void {
    if (typeof subjectId !== "string" || !opaque.test(subjectId)) throw new Error("Invalid opaque subject ID");
    this.#revoked.add(subjectId);
    for (const [id, consent] of this.#consents) if (consent.subjectId === subjectId) this.#consents.delete(id);
    for (const [id, active] of this.#reserved) if (active.subjectId === subjectId) this.#episodeCancels.get(id)?.abort("withdrawn");
    for (const [id, row] of this.#metrics) if (row.subjectId === subjectId) this.#metrics.delete(id);
    const pending = this.#deletions(subjectId);
    for (const id of pending) {
      try { this.artifacts.delete(id); pending.delete(id); } catch { /* retry withdrawal; admissions react to stop immediately */ }
    }
    if (pending.size) this.#stop("artifact_failure");
    this.#pendingDeletes.delete(subjectId);
  }
  aggregate() {
    let passed = 0, costMicros = 0, duration = 0;
    for (const row of this.#metrics.values()) { passed += Number(row.passed); costMicros += row.spendMicros; duration += row.latencyMs; }
    return { episodes: this.#metrics.size, passed, costMicros, meanLatencyMs: this.#metrics.size ? duration / this.#metrics.size : null };
  }
}
