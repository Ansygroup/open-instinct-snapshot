// Copyright (c) the project owner
import { createHash } from "node:crypto";

export type ExactExternalAction =
  | { readonly kind: "owner_message"; readonly recipient: string; readonly exactWords: string }
  | { readonly kind: "data_share"; readonly recipient: string; readonly exactData: string }
  | { readonly kind: "money"; readonly recipient: string; readonly amountMinor: number; readonly currency: string };

export interface ExactActionGrant {
  readonly grantId: string;
  readonly label: string;
  readonly actionHash: string;
  readonly actionKind: ExactExternalAction["kind"];
  readonly recipient: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  revokedAtMs?: number;
  revokedReason?: string;
}

export interface ExactActionGrantDecision {
  readonly matched: boolean;
  readonly reason: "exact_grant" | "explicit_money_approval_required" | "no_matching_grant" | "grant_expired" | "grant_revoked";
  readonly grant?: ExactActionGrant;
}

const MAX_RECIPIENT = 320;
const MAX_WORDS = 8_000;
const MAX_DATA = 32_000;
const ISO_CURRENCY = /^[A-Z]{3}$/;

/** Validate and retain the exact owner-facing action shape; no fuzzy prefix matching is allowed. */
export function normalizeExactExternalAction(input: ExactExternalAction): ExactExternalAction {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid external action");
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError("External action must be plain data");
  const ownKeys = Reflect.ownKeys(input);
  const permitted = input.kind === "owner_message" ? ["kind", "recipient", "exactWords"] : input.kind === "data_share" ? ["kind", "recipient", "exactData"] : ["kind", "recipient", "amountMinor", "currency"];
  if (ownKeys.some(field => typeof field !== "string" || !permitted.includes(field))) throw new TypeError("External action contains unknown fields");
  for (const field of ownKeys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(input, field);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError("External action must contain plain values");
  }
  const recipient = typeof input.recipient === "string" ? input.recipient.trim() : "";
  if (!recipient || recipient.length > MAX_RECIPIENT || /[\r\n\0]/.test(recipient)) throw new TypeError("Invalid recipient");
  if (input.kind === "owner_message") {
    if (typeof input.exactWords !== "string" || !input.exactWords.trim() || input.exactWords.length > MAX_WORDS) throw new TypeError("Invalid exact message words");
    return Object.freeze({ kind: input.kind, recipient, exactWords: input.exactWords });
  }
  if (input.kind === "data_share") {
    if (typeof input.exactData !== "string" || !input.exactData.trim() || input.exactData.length > MAX_DATA) throw new TypeError("Invalid exact shared data");
    return Object.freeze({ kind: input.kind, recipient, exactData: input.exactData });
  }
  if (input.kind === "money") {
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || input.amountMinor > 10_000_000_000 || !ISO_CURRENCY.test(input.currency)) throw new TypeError("Invalid money action");
    return Object.freeze({ kind: input.kind, recipient, amountMinor: input.amountMinor, currency: input.currency });
  }
  throw new TypeError("Unsupported external action kind");
}

/** Stable digest over every effect-relevant field. Text and recipient are intentionally exact. */
export function exactExternalActionHash(input: ExactExternalAction): string {
  const action = normalizeExactExternalAction(input);
  return createHash("sha256").update(JSON.stringify(action)).digest("hex");
}

/**
 * Exact-shape grants are an optimization for previously approved, non-money actions only.
 * This registry is intentionally in-memory; durable callers must persist its grant/revoke events.
 */
export class ExactActionGrantRegistry {
  readonly #grants = new Map<string, ExactActionGrant>();
  #sequence = 0;
  constructor(private readonly options: { readonly nowMs?: () => number } = {}) {}

  grant(input: { readonly grantId?: string; readonly label: string; readonly action: ExactExternalAction; readonly expiresAtMs?: number; readonly ttlMs?: number }): ExactActionGrant {
    const now = this.#now();
    const action = normalizeExactExternalAction(input.action);
    if (action.kind === "money") throw new Error("Money actions cannot be covered by standing grants");
    const label = input.label.trim();
    if (!label || label.length > 200) throw new TypeError("Invalid grant label");
    const expiresAtMs = input.expiresAtMs ?? (input.ttlMs === undefined ? undefined : now + input.ttlMs);
    if (expiresAtMs === undefined || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now) throw new TypeError("Grant expiry must be a future integer timestamp");
    if (input.ttlMs !== undefined && (!Number.isSafeInteger(input.ttlMs) || input.ttlMs <= 0)) throw new TypeError("Grant TTL must be a positive integer");
    const grantId = input.grantId ?? `exact-${++this.#sequence}`;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(grantId) || this.#grants.has(grantId)) throw new TypeError("Invalid or duplicate grant ID");
    const grant: ExactActionGrant = Object.freeze({ grantId, label, actionHash: exactExternalActionHash(action), actionKind: action.kind, recipient: action.recipient, createdAtMs: now, expiresAtMs });
    this.#grants.set(grantId, grant);
    return structuredClone(grant);
  }

  evaluate(input: ExactExternalAction): ExactActionGrantDecision {
    const action = normalizeExactExternalAction(input);
    if (action.kind === "money") return { matched: false, reason: "explicit_money_approval_required" };
    const digest = exactExternalActionHash(action);
    let sawExpired = false;
    let sawRevoked = false;
    for (const grant of this.#grants.values()) {
      if (grant.actionHash !== digest) continue;
      if (grant.revokedAtMs !== undefined) { sawRevoked = true; continue; }
      if (this.#now() >= grant.expiresAtMs) { sawExpired = true; continue; }
      return { matched: true, reason: "exact_grant", grant: structuredClone(grant) };
    }
    return { matched: false, reason: sawRevoked ? "grant_revoked" : sawExpired ? "grant_expired" : "no_matching_grant" };
  }

  revoke(grantId: string, reason = "Revoked by owner"): boolean {
    const grant = this.#grants.get(grantId);
    if (!grant || grant.revokedAtMs !== undefined) return false;
    const revokedAtMs = this.#now();
    this.#grants.set(grantId, { ...grant, revokedAtMs, revokedReason: reason.slice(0, 500) });
    return true;
  }

  list(): readonly ExactActionGrant[] { return [...this.#grants.values()].map(grant => structuredClone(grant)); }

  #now(): number {
    const value = this.options.nowMs?.() ?? Date.now();
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("Invalid clock value");
    return value;
  }
}
