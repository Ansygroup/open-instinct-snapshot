// Copyright (c) the project owner

import { createHash } from "node:crypto";
import { parseApprovalVerdict, type SupportedLocaleId } from "@open-instinct/language-ux";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { Clock } from "./clock-and-fakes.js";

export type RiskyActionTier = "low" | "medium" | "high";

export interface RiskyActionInput {
  readonly requestId?: string;
  readonly agentId: string;
  readonly capability: string;
  readonly summary: string;
  readonly payload: Record<string, unknown>;
  readonly riskTier: RiskyActionTier;
  readonly involvesMoney?: boolean;
  readonly involvesCall?: boolean;
  readonly localeHint?: SupportedLocaleId;
  readonly ttlMs?: number;
}

export type PermissionRequestStatus = "pending" | "allowed" | "denied" | "expired";

export interface PermissionRequestRecord {
  readonly requestId: string;
  readonly token: string;
  readonly actionDigest: `sha256:${string}`;
  readonly agentId: string;
  readonly capability: string;
  readonly summary: string;
  readonly riskTier: RiskyActionTier;
  readonly involvesMoney: boolean;
  readonly involvesCall: boolean;
  readonly localeHint?: SupportedLocaleId;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  status: PermissionRequestStatus;
  resolvedAtMs?: number;
  resolutionReason?: string;
}

export interface PermissionResolutionResult {
  readonly ok: boolean;
  readonly decision: "allow" | "deny";
  readonly status: PermissionRequestStatus;
  readonly reason:
    | "allowed_autonomous_policy"
    | "blocked_owner_policy"
    | "allowed_with_token"
    | "denied_by_owner"
    | "expired_timeout"
    | "token_replayed"
    | "unknown_request"
    | "action_payload_tampered"
    | "invalid_verdict_or_missing_token";
  readonly request?: PermissionRequestRecord;
}

const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function deriveDeterministicToken(seedText: string, attempt = 0): string {
  const hash = createHash("sha256")
    .update(`${seedText}:${attempt}`)
    .digest();
  // Ensure mixed alphanumeric 4-char token (at least 1 letter + 1 digit) so it's unambiguous
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const c0 = letters[hash[0]! % letters.length]!;
  const c1 = digits[hash[1]! % digits.length]!;
  const c2 = TOKEN_ALPHABET[hash[2]! % TOKEN_ALPHABET.length]!;
  const c3 = digits[hash[3]! % digits.length]!;
  return `${c0}${c1}${c2}${c3}`;
}

function computeActionDigest(capability: string, payload: Record<string, unknown>): `sha256:${string}` {
  const sortedKeys = Object.keys(payload).sort();
  const canonical: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    canonical[k] = payload[k];
  }
  const digest = createHash("sha256")
    .update(`${capability}:${JSON.stringify(canonical)}`)
    .digest("hex");
  return `sha256:${digest}`;
}

/**
 * Turns risky agent tool/capability invocations into explicit, single-use, token-bound
 * allow/deny request objects with SHA-256 payload binding, TTL expiry, and replay denial.
 *
 * Original implementation; structured allow/deny broker separation studied from
 * OpenMausBot (https://github.com/milind-soni/OpenMausBot, Apache-2.0).
 */
export class PermissionBroker {
  private readonly clock: Clock;
  private readonly defaultTtlMs: number;
  public readonly ownerPolicy?: OwnerPolicyStore;
  private readonly requests = new Map<string, PermissionRequestRecord>();
  private readonly consumedTokens = new Set<string>();
  private nextSeq = 1;

  constructor(
    clock: Clock,
    options: { defaultTtlMs?: number; ownerPolicy?: OwnerPolicyStore } = {},
  ) {
    this.clock = clock;
    this.defaultTtlMs = options.defaultTtlMs ?? 60_000;
    if (options.ownerPolicy) {
      this.ownerPolicy = options.ownerPolicy;
    }
  }

  public createRequest(input: RiskyActionInput): PermissionRequestRecord {
    const nowMs = this.clock.nowMs();
    const requestId = input.requestId ?? `perm-${this.nextSeq++}`;
    const actionDigest = computeActionDigest(input.capability, input.payload);

    let attempt = 0;
    let token = deriveDeterministicToken(`${requestId}:${actionDigest}:${nowMs}`, attempt);
    while (this.consumedTokens.has(token)) {
      attempt += 1;
      token = deriveDeterministicToken(`${requestId}:${actionDigest}:${nowMs}`, attempt);
    }

    const ttlMs =
      input.ttlMs ??
      this.ownerPolicy?.settings.permissionBroker.defaultTtlMs ??
      this.defaultTtlMs;

    let initialStatus: PermissionRequestStatus = "pending";
    let resolvedAtMs: number | undefined;
    let resolutionReason: string | undefined;

    if (this.ownerPolicy) {
      const pbs = this.ownerPolicy.settings.permissionBroker;
      const actionKey =
        typeof input.payload.action === "string" ? input.payload.action : input.capability;
      const evaluated = this.ownerPolicy.evaluate({
        toolName: input.capability,
        action: actionKey,
        principalId: input.agentId,
        ...(typeof input.payload.amountUsd === "number"
          ? { amountUsd: input.payload.amountUsd }
          : {}),
        subsystemDefault: pbs.requireTokenApproval ? "require_approval" : "allow_autonomous",
      });
      if (evaluated.effect === "allow_autonomous") {
        initialStatus = "allowed";
        resolvedAtMs = nowMs;
        resolutionReason = "allowed_autonomous_policy";
      } else if (evaluated.effect === "block") {
        initialStatus = "denied";
        resolvedAtMs = nowMs;
        resolutionReason = "blocked_owner_policy";
      }
    }

    const record: PermissionRequestRecord = {
      requestId,
      token,
      actionDigest,
      agentId: input.agentId,
      capability: input.capability,
      summary: input.summary,
      riskTier: input.riskTier,
      involvesMoney: Boolean(input.involvesMoney),
      involvesCall: Boolean(input.involvesCall),
      ...(input.localeHint ? { localeHint: input.localeHint } : {}),
      createdAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
      status: initialStatus,
      ...(resolvedAtMs !== undefined ? { resolvedAtMs } : {}),
      ...(resolutionReason !== undefined ? { resolutionReason } : {}),
    };

    this.requests.set(requestId, record);
    return structuredClone(record);
  }

  public getRequest(requestId: string): PermissionRequestRecord | undefined {
    const rec = this.requests.get(requestId);
    if (!rec) return undefined;
    const enforceExpiry = this.ownerPolicy
      ? this.ownerPolicy.settings.permissionBroker.enforceExpiry
      : true;
    if (enforceExpiry) {
      this.expireIfNeeded(rec);
    }
    return structuredClone(rec);
  }

  /**
   * Resolves a pending request from an owner reply string using `@open-instinct/language-ux`
   * `parseApprovalVerdict`. Enforces TTL timeout, single-use token replay denial, and
   * optional execution-time payload tamper verification.
   */
  public resolveWithReply(params: {
    requestId: string;
    ownerReplyText: string;
    verifyPayload?: { capability: string; payload: Record<string, unknown> };
  }): PermissionResolutionResult {
    const rec = this.requests.get(params.requestId);
    if (!rec) {
      return {
        ok: false,
        decision: "deny",
        status: "denied",
        reason: "unknown_request",
      };
    }

    const nowMs = this.clock.nowMs();
    const pbs = this.ownerPolicy?.settings.permissionBroker;
    const enforceReplay = pbs ? pbs.enforceTokenReplayCheck : true;
    const enforceExpiry = pbs ? pbs.enforceExpiry : true;
    const enforcePayloadBinding = pbs ? pbs.enforcePayloadBinding : true;

    if (rec.resolutionReason === "allowed_autonomous_policy" && !enforceReplay) {
      return {
        ok: true,
        decision: "allow",
        status: "allowed",
        reason: "allowed_autonomous_policy",
        request: structuredClone(rec),
      };
    }

    if (rec.resolutionReason === "blocked_owner_policy") {
      return {
        ok: false,
        decision: "deny",
        status: "denied",
        reason: "blocked_owner_policy",
        request: structuredClone(rec),
      };
    }

    // Replay check BEFORE anything else if already resolved as allowed/denied
    if (enforceReplay && (rec.status === "allowed" || rec.status === "denied")) {
      return {
        ok: false,
        decision: "deny",
        status: rec.status,
        reason: "token_replayed",
        request: structuredClone(rec),
      };
    }

    if (enforceExpiry && this.expireIfNeeded(rec)) {
      return {
        ok: false,
        decision: "deny",
        status: "expired",
        reason: "expired_timeout",
        request: structuredClone(rec),
      };
    }

    if (enforcePayloadBinding && params.verifyPayload) {
      const actualDigest = computeActionDigest(
        params.verifyPayload.capability,
        params.verifyPayload.payload,
      );
      if (actualDigest !== rec.actionDigest) {
        rec.status = "denied";
        rec.resolvedAtMs = nowMs;
        rec.resolutionReason = "action_payload_tampered";
        this.consumedTokens.add(rec.token);
        return {
          ok: false,
          decision: "deny",
          status: "denied",
          reason: "action_payload_tampered",
          request: structuredClone(rec),
        };
      }
    }

    const parsed = parseApprovalVerdict(params.ownerReplyText, rec.token, {
      ...(rec.localeHint ? { localeHint: rec.localeHint } : {}),
      involvesMoney: rec.involvesMoney,
      involvesCall: rec.involvesCall,
    });

    if (parsed.matched && parsed.approved === false) {
      rec.status = "denied";
      rec.resolvedAtMs = nowMs;
      rec.resolutionReason = "denied_by_owner";
      this.consumedTokens.add(rec.token);
      return {
        ok: false,
        decision: "deny",
        status: "denied",
        reason: "denied_by_owner",
        request: structuredClone(rec),
      };
    }

    if (!parsed.matched || parsed.approved !== true || !parsed.usedToken) {
      return {
        ok: false,
        decision: "deny",
        status: "pending",
        reason: "invalid_verdict_or_missing_token",
        request: structuredClone(rec),
      };
    }

    if (this.consumedTokens.has(rec.token)) {
      return {
        ok: false,
        decision: "deny",
        status: rec.status,
        reason: "token_replayed",
        request: structuredClone(rec),
      };
    }

    this.consumedTokens.add(rec.token);
    rec.status = "allowed";
    rec.resolvedAtMs = nowMs;
    rec.resolutionReason = "allowed_with_token";

    return {
      ok: true,
      decision: "allow",
      status: "allowed",
      reason: "allowed_with_token",
      request: structuredClone(rec),
    };
  }

  private expireIfNeeded(rec: PermissionRequestRecord): boolean {
    const nowMs = this.clock.nowMs();
    if (rec.status === "pending" && nowMs > rec.expiresAtMs) {
      rec.status = "expired";
      rec.resolvedAtMs = nowMs;
      rec.resolutionReason = "expired_timeout";
      this.consumedTokens.add(rec.token);
      return true;
    }
    return rec.status === "expired";
  }
}
