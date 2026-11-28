// Copyright (c) the project owner

import { randomBytes } from "node:crypto";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { ToolAuditRedactor } from "@open-instinct/audit-redaction";
import { approvalRequestDigest } from "./approval-binding.js";
import {
  TRUST_TIER_ORDER,
  type ApprovalGatePort,
  type ApprovalGateStatus,
  type PolicyGateDecision,
  type PolicyGatePort,
  type ToolAuditEntry,
  type ToolAuditOutcome,
  type ToolCallerPrincipal,
  type ToolInvokeResult,
  type ToolSpec,
  type TrustTier,
} from "./types.js";

export function tierRank(tier: TrustTier): number {
  const idx = TRUST_TIER_ORDER.indexOf(tier);
  return idx === -1 ? TRUST_TIER_ORDER.length : idx;
}

/**
 * Default policy gate:
 * - Denies if caller's `tier` is less trusted than `spec.requiredTier`.
 * - Flags `requiresApproval = true` when `approvalRequirement === "always"`, or when
 *   `approvalRequirement === "high_risk"` and `riskLevel` is `"high"` or `"critical"`.
 */
export class DefaultPolicyGate implements PolicyGatePort {
  evaluate(
    spec: ToolSpec<any, any>,
    principal: ToolCallerPrincipal,
    _args: Record<string, unknown>,
  ): PolicyGateDecision {
    if (tierRank(principal.tier) > tierRank(spec.requiredTier)) {
      return {
        allowed: false,
        requiresApproval: false,
        reason: `Principal tier '${principal.tier}' does not meet required tier '${spec.requiredTier}' for '${spec.name}'`,
      };
    }

    const requiresApproval =
      spec.approvalRequirement === "always" ||
      (spec.approvalRequirement === "high_risk" &&
        (spec.riskLevel === "high" || spec.riskLevel === "critical"));

    return {
      allowed: true,
      requiresApproval,
      reason: requiresApproval ? "Approval required by ToolSpec risk policy" : "Allowed by tier policy",
    };
  }
}

const DEFAULT_APPROVAL_TTL_MS = 15 * 60_000;
const MAX_APPROVAL_TTL_MS = 24 * 60 * 60_000;
const MAX_APPROVAL_RECORDS = 10_000;

export interface InMemoryApprovalGateOptions {
  ttlMs?: number;
  nowMs?: () => number;
}

interface InMemoryApprovalRecord {
  token: string;
  toolName: string;
  principalId: string;
  riskLevel: ToolSpec["riskLevel"];
  requestDigest: string;
  expiresAtMs: number;
  status: "pending" | "approved" | "denied";
  reason?: string;
}

/**
 * In-memory approval gate issuing opaque tokens and settling pending approvals explicitly.
 * Each token is bound to one principal, tool, risk level, and canonical argument digest, expires
 * after a short TTL, and can authorize at most one execution. Production approval ports must
 * preserve the same binding/expiry/one-use contract in their own durable store.
 */
export class InMemoryApprovalGate implements ApprovalGatePort {
  private readonly nowMs: () => number;
  private readonly ttlMs: number;
  private readonly records = new Map<string, InMemoryApprovalRecord>();

  constructor(options: InMemoryApprovalGateOptions = {}) {
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? DEFAULT_APPROVAL_TTL_MS;
    if (!Number.isSafeInteger(this.ttlMs) || this.ttlMs < 1 || this.ttlMs > MAX_APPROVAL_TTL_MS) {
      throw new RangeError(`Approval TTL must be an integer from 1 to ${MAX_APPROVAL_TTL_MS} ms`);
    }
  }

  private currentTime(): number {
    const now = this.nowMs();
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError("Approval clock must return a non-negative safe integer");
    return now;
  }

  private expireIfNeeded(record: InMemoryApprovalRecord, now: number): void {
    if ((record.status === "pending" || record.status === "approved") && now >= record.expiresAtMs) {
      record.status = "denied";
      record.reason = "Approval token expired";
    }
  }

  private prune(now: number): void {
    for (const [token, record] of this.records) {
      this.expireIfNeeded(record, now);
      if (record.status === "denied") this.records.delete(token);
    }
  }

  checkOrRequest(params: {
    toolName: string;
    principalId: string;
    riskLevel: ToolSpec["riskLevel"];
    args: Record<string, unknown>;
    requestDigest: string;
    providedToken?: string;
  }): ApprovalGateStatus {
    if (approvalRequestDigest(params.args) !== params.requestDigest) {
      throw new Error("Approval request digest does not match the arguments");
    }
    const now = this.currentTime();

    if (params.providedToken) {
      const existing = this.records.get(params.providedToken);
      if (!existing) {
        return {
          status: "denied",
          token: params.providedToken,
          reason: "Unknown approval token",
        };
      }
      this.expireIfNeeded(existing, now);
      if (
        existing.toolName !== params.toolName ||
        existing.principalId !== params.principalId ||
        existing.riskLevel !== params.riskLevel ||
        existing.requestDigest !== params.requestDigest
      ) {
        return {
          status: "denied",
          token: params.providedToken,
          reason: "Approval token does not match this principal, tool, risk level, and exact arguments",
        };
      }
      if (existing.status === "pending") {
        return { status: "pending", token: existing.token, reason: existing.reason ?? `Pending owner approval (${existing.token})` };
      }
      if (existing.status === "approved") {
        this.records.delete(existing.token);
        return { status: "approved", token: existing.token };
      }
      const reason = existing.reason ?? "Explicitly denied by owner";
      this.records.delete(existing.token);
      return { status: "denied", token: existing.token, reason };
    }

    this.prune(now);
    if (this.records.size >= MAX_APPROVAL_RECORDS) throw new RangeError("In-memory approval request capacity reached");
    const token = `APRV-${randomBytes(32).toString("base64url")}`;
    const expiresAtMs = now + this.ttlMs;
    if (!Number.isSafeInteger(expiresAtMs)) throw new RangeError("Approval expiry exceeds the safe clock range");
    const record: InMemoryApprovalRecord = {
      token,
      toolName: params.toolName,
      principalId: params.principalId,
      riskLevel: params.riskLevel,
      requestDigest: params.requestDigest,
      expiresAtMs: now + this.ttlMs,
      status: "pending",
    };
    this.records.set(token, record);
    return {
      status: "pending",
      token,
      reason: `Pending owner approval (${token})`,
    };
  }

  settle(token: string, approved: boolean): boolean {
    const record = this.records.get(token);
    if (!record) return false;
    this.expireIfNeeded(record, this.currentTime());
    if (record.status !== "pending") {
      if (record.reason !== "Approval token expired") this.records.delete(token);
      return false;
    }
    if (approved) record.status = "approved";
    else {
      record.status = "denied";
      record.reason = "Explicitly denied by owner";
      this.records.delete(token);
    }
    return true;
  }
}

export interface ToolRuntimeOptions {
  ownerPolicy?: OwnerPolicyStore;
  policyGate?: PolicyGatePort;
  approvalGate?: ApprovalGatePort;
  maxBudgetUsd?: number;
  nowMs?: () => number;
}

/**
 * Policy-gated, budget-capped, fully audited tool execution runtime.
 * When `ownerPolicy` (`OwnerPolicyStore`) is attached, its autonomous defaults (`all gates off`)
 * and per-tool / per-action / scoped-rule overrides govern execution. Every `invoke()` call
 * still appends an immutable `ToolAuditEntry`.
 */
export class ToolRuntime {
  private readonly tools = new Map<string, ToolSpec<any, any>>();
  public readonly ownerPolicy?: OwnerPolicyStore;
  private readonly policyGate: PolicyGatePort;
  private readonly approvalGate: ApprovalGatePort;
  private readonly maxBudgetUsd?: number;
  private readonly nowMs: () => number;
  private readonly auditRedactor: ToolAuditRedactor;
  private spentUsd = 0;
  private callCounter = 0;
  private readonly auditLog: ToolAuditEntry[] = [];

  constructor(opts: ToolRuntimeOptions = {}) {
    if (opts.ownerPolicy) {
      this.ownerPolicy = opts.ownerPolicy;
    }
    this.policyGate = opts.policyGate ?? new DefaultPolicyGate();
    this.approvalGate = opts.approvalGate ?? new InMemoryApprovalGate();
    this.maxBudgetUsd = opts.maxBudgetUsd;
    this.nowMs = opts.nowMs ?? (() => Date.now());
    this.auditRedactor = new ToolAuditRedactor();
  }

  register<Args, Result>(spec: ToolSpec<Args, Result>): void {
    this.tools.set(spec.name, spec);
  }

  getSpentUsd(): number {
    return this.spentUsd;
  }

  /** Keep an opaque value out of audit records until released or its one-hour default TTL expires. */
  registerSensitiveValue(value: string): () => void {
    return this.auditRedactor.registerSensitiveValue(value);
  }

  getAuditLog(): readonly ToolAuditEntry[] {
    return this.auditLog;
  }

  private recordAudit(entry: Omit<ToolAuditEntry, "seq">): void {
    const safeEntry = this.auditRedactor.redactValue(entry) as Omit<ToolAuditEntry, "seq">;
    this.auditLog.push({
      seq: this.auditLog.length + 1,
      ...safeEntry,
    });
  }

  async invoke<T = unknown>(params: {
    toolName: string;
    args: Record<string, unknown>;
    principal: ToolCallerPrincipal;
    approvedToken?: string;
  }): Promise<ToolInvokeResult<T>> {
    this.callCounter += 1;
    const callId = `call-${this.callCounter}`;
    const startMs = this.nowMs();
    const spec = this.tools.get(params.toolName);

    if (!spec) {
      this.recordAudit({
        callId,
        timestampMs: startMs,
        toolName: params.toolName,
        principalId: params.principal.id,
        principalTier: params.principal.tier,
        riskLevel: "low",
        budgetCostUsd: 0,
        outcome: "execution_error",
        reason: `Unregistered tool '${params.toolName}'`,
        durationMs: 0,
        argsSummary: params.args,
      });
      return { status: "error", callId, reason: `Unregistered tool '${params.toolName}'` };
    }

    // 1. Policy Gate (OwnerPolicyStore when attached, otherwise legacy PolicyGatePort)
    const actionKey =
      typeof params.args.action === "string" ? params.args.action : undefined;
    let policy: PolicyGateDecision;

    if (this.ownerPolicy) {
      const trs = this.ownerPolicy.settings.toolRuntime;
      const basePolicy = this.policyGate.evaluate(spec, params.principal, params.args);
      if (trs.enforceTierPolicy && !basePolicy.allowed) {
        policy = basePolicy;
      } else {
        const subsystemDefault =
          trs.requireApprovals && basePolicy.requiresApproval
            ? "require_approval"
            : "allow_autonomous";
        const evaluated = this.ownerPolicy.evaluate({
          toolName: spec.name,
          ...(actionKey ? { action: actionKey } : {}),
          principalId: params.principal.id,
          ...(typeof params.args.amountUsd === "number"
            ? { amountUsd: params.args.amountUsd }
            : {}),
          subsystemDefault,
        });
        if (evaluated.effect === "block") {
          policy = { allowed: false, requiresApproval: false, reason: evaluated.reason };
        } else if (evaluated.effect === "require_approval") {
          policy = { allowed: true, requiresApproval: true, reason: evaluated.reason };
        } else {
          policy = { allowed: true, requiresApproval: false, reason: evaluated.reason };
        }
      }
    } else {
      policy = this.policyGate.evaluate(spec, params.principal, params.args);
    }

    if (!policy.allowed) {
      this.recordAudit({
        callId,
        timestampMs: startMs,
        toolName: spec.name,
        principalId: params.principal.id,
        principalTier: params.principal.tier,
        riskLevel: spec.riskLevel,
        budgetCostUsd: 0,
        outcome: "denied_policy",
        reason: policy.reason,
        durationMs: this.nowMs() - startMs,
        argsSummary: params.args,
      });
      return { status: "denied", callId, outcome: "denied_policy", reason: policy.reason };
    }

    // 2. Budget Gate (checked before raising approval or executing)
    const effectiveMaxBudget = this.ownerPolicy
      ? this.ownerPolicy.settings.toolRuntime.enforceBudget
        ? (this.maxBudgetUsd ?? this.ownerPolicy.settings.toolRuntime.maxBudgetUsd ?? undefined)
        : undefined
      : this.maxBudgetUsd;

    if (
      effectiveMaxBudget !== undefined &&
      Number((this.spentUsd + spec.budgetCostUsd).toFixed(6)) > effectiveMaxBudget
    ) {
      const reason = `Budget ceiling ($${effectiveMaxBudget.toFixed(2)}) exceeded: spent $${this.spentUsd.toFixed(2)}, tool requires $${spec.budgetCostUsd.toFixed(2)}`;
      this.recordAudit({
        callId,
        timestampMs: startMs,
        toolName: spec.name,
        principalId: params.principal.id,
        principalTier: params.principal.tier,
        riskLevel: spec.riskLevel,
        budgetCostUsd: 0,
        outcome: "denied_budget",
        reason,
        durationMs: this.nowMs() - startMs,
        argsSummary: params.args,
      });
      return { status: "denied", callId, outcome: "denied_budget", reason };
    }

    // 3. Approval Gate
    let usedApprovalToken: string | undefined;
    if (policy.requiresApproval) {
      let requestDigest: string;
      try {
        requestDigest = approvalRequestDigest(params.args);
      } catch {
        const reason = "Approval denied: arguments must be bounded plain JSON to bind this request safely.";
        this.recordAudit({
          callId,
          timestampMs: startMs,
          toolName: spec.name,
          principalId: params.principal.id,
          principalTier: params.principal.tier,
          riskLevel: spec.riskLevel,
          budgetCostUsd: 0,
          outcome: "denied_approval",
          reason,
          durationMs: this.nowMs() - startMs,
          argsSummary: params.args,
        });
        return { status: "denied", callId, outcome: "denied_approval", reason };
      }

      let gateRes: ApprovalGateStatus;
      try {
        gateRes = this.approvalGate.checkOrRequest({
          toolName: spec.name,
          principalId: params.principal.id,
          riskLevel: spec.riskLevel,
          args: params.args,
          requestDigest,
          providedToken: params.approvedToken,
        });
      } catch {
        const reason = "Approval gate failed closed; no tool was executed.";
        this.recordAudit({
          callId,
          timestampMs: startMs,
          toolName: spec.name,
          principalId: params.principal.id,
          principalTier: params.principal.tier,
          riskLevel: spec.riskLevel,
          budgetCostUsd: 0,
          outcome: "execution_error",
          reason,
          durationMs: this.nowMs() - startMs,
          argsSummary: params.args,
        });
        return { status: "error", callId, reason };
      }
      usedApprovalToken = gateRes.token;

      if (gateRes.status === "pending") {
        const reason = gateRes.reason ?? "Approval pending";
        this.recordAudit({
          callId,
          timestampMs: startMs,
          toolName: spec.name,
          principalId: params.principal.id,
          principalTier: params.principal.tier,
          riskLevel: spec.riskLevel,
          budgetCostUsd: 0,
          outcome: "pending_approval",
          reason,
          approvalToken: gateRes.token,
          durationMs: this.nowMs() - startMs,
          argsSummary: params.args,
        });
        return {
          status: "pending_approval",
          callId,
          approvalToken: gateRes.token,
          reason,
        };
      }

      if (gateRes.status === "denied") {
        const reason = gateRes.reason ?? "Approval denied";
        this.recordAudit({
          callId,
          timestampMs: startMs,
          toolName: spec.name,
          principalId: params.principal.id,
          principalTier: params.principal.tier,
          riskLevel: spec.riskLevel,
          budgetCostUsd: 0,
          outcome: "denied_approval",
          reason,
          approvalToken: gateRes.token,
          durationMs: this.nowMs() - startMs,
          argsSummary: params.args,
        });
        return { status: "denied", callId, outcome: "denied_approval", reason };
      }
    }

    // 4. Execute Tool & Charge Budget
    try {
      const output = (await spec.execute(params.args, {
        callId,
        principal: params.principal,
        approvedToken: usedApprovalToken,
        timestampMs: startMs,
      })) as T;

      this.spentUsd = Number((this.spentUsd + spec.budgetCostUsd).toFixed(6));
      const outcome: ToolAuditOutcome = "executed";
      this.recordAudit({
        callId,
        timestampMs: startMs,
        toolName: spec.name,
        principalId: params.principal.id,
        principalTier: params.principal.tier,
        riskLevel: spec.riskLevel,
        budgetCostUsd: spec.budgetCostUsd,
        outcome,
        ...(usedApprovalToken ? { approvalToken: usedApprovalToken } : {}),
        durationMs: this.nowMs() - startMs,
        argsSummary: params.args,
      });

      return {
        status: "ok",
        callId,
        output,
        costChargedUsd: spec.budgetCostUsd,
      };
    } catch (err) {
      const msg = this.auditRedactor.redactText(err instanceof Error ? err.message : String(err));
      this.recordAudit({
        callId,
        timestampMs: startMs,
        toolName: spec.name,
        principalId: params.principal.id,
        principalTier: params.principal.tier,
        riskLevel: spec.riskLevel,
        budgetCostUsd: 0,
        outcome: "execution_error",
        reason: msg,
        ...(usedApprovalToken ? { approvalToken: usedApprovalToken } : {}),
        durationMs: this.nowMs() - startMs,
        argsSummary: params.args,
      });
      return { status: "error", callId, reason: msg };
    }
  }
}
