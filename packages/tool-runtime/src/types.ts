// Copyright (c) the project owner

export type TrustTier =
  | "owner"
  | "staff"
  | "partner"
  | "family"
  | "friend"
  | "contact"
  | "stranger";

export const TRUST_TIER_ORDER: readonly TrustTier[] = [
  "owner",
  "staff",
  "partner",
  "family",
  "friend",
  "contact",
  "stranger",
];

export type RiskLevel = "low" | "medium" | "high" | "critical";
export type ApprovalRequirement = "none" | "high_risk" | "always";

export interface ToolSpec<Args = Record<string, unknown>, Result = unknown> {
  name: string;
  description: string;
  riskLevel: RiskLevel;
  requiredTier: TrustTier;
  budgetCostUsd: number;
  approvalRequirement: ApprovalRequirement;
  execute(args: Args, ctx: ToolExecutionContext): Promise<Result>;
}

export interface ToolCallerPrincipal {
  id: string;
  tier: TrustTier;
}

export interface ToolExecutionContext {
  callId: string;
  principal: ToolCallerPrincipal;
  approvedToken?: string;
  timestampMs: number;
}

export interface PolicyGateDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
}

export interface PolicyGatePort {
  evaluate(spec: ToolSpec<any, any>, principal: ToolCallerPrincipal, args: Record<string, unknown>): PolicyGateDecision;
}

export interface ApprovalGateStatus {
  status: "approved" | "pending" | "denied";
  token: string;
  reason?: string;
}

export interface ApprovalGatePort {
  /**
   * The returned token must be bound to tool, principal, risk level, and requestDigest; an approved
   * token must be consumed at most once. The digest is a stable hash of bounded JSON arguments so
   * an approval cannot silently authorize a different target, amount, or payload.
   */
  checkOrRequest(params: {
    toolName: string;
    principalId: string;
    riskLevel: RiskLevel;
    args: Record<string, unknown>;
    requestDigest: string;
    providedToken?: string;
  }): ApprovalGateStatus;
}

export type ToolAuditOutcome =
  | "executed"
  | "denied_policy"
  | "denied_budget"
  | "denied_approval"
  | "pending_approval"
  | "execution_error";

export interface ToolAuditEntry {
  seq: number;
  callId: string;
  timestampMs: number;
  toolName: string;
  principalId: string;
  principalTier: TrustTier;
  riskLevel: RiskLevel;
  budgetCostUsd: number;
  outcome: ToolAuditOutcome;
  reason?: string;
  approvalToken?: string;
  durationMs: number;
  argsSummary: Record<string, unknown>;
}

export type ToolInvokeResult<T = unknown> =
  | { status: "ok"; callId: string; output: T; costChargedUsd: number }
  | { status: "pending_approval"; callId: string; approvalToken: string; reason: string }
  | { status: "denied"; callId: string; outcome: "denied_policy" | "denied_budget" | "denied_approval"; reason: string }
  | { status: "error"; callId: string; reason: string };

// ---------------------------------------------------------------------------
// BrowserPort Contract (Accessibility Snapshot + Ref-Based Actions + Self-Healing)
// ---------------------------------------------------------------------------

export interface AccessibilityNodeRef {
  /** Short snapshot-scoped ref such as "@e1", "@e2". */
  ref: string;
  /** Stable semantic locator key across re-snapshots (role + accessible name). */
  semanticKey: string;
  role: "button" | "textbox" | "link" | "heading" | "text" | "checkbox";
  name: string;
  value?: string;
  disabled?: boolean;
}

export interface BrowserAccessibilitySnapshot {
  url: string;
  title: string;
  version: number;
  elements: readonly AccessibilityNodeRef[];
}

export interface BrowserActionResult {
  ok: boolean;
  snapshotVersionUsed: number;
  resolvedRef: string;
  healedFromStaleRef: boolean;
  usedCachedSelector: boolean;
  value?: string;
}

export interface BrowserPort {
  navigate(url: string): Promise<BrowserAccessibilitySnapshot>;
  snapshot(): Promise<BrowserAccessibilitySnapshot>;
  click(ref: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult>;
  type(ref: string, text: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult>;
  read(ref: string, opts?: { semanticHint?: string }): Promise<BrowserActionResult>;
}

// ---------------------------------------------------------------------------
// ExecPort Contract (Sandboxed Runner: cwd jail, allowlist, timeout, cap, no-net)
// ---------------------------------------------------------------------------

export interface ExecPolicyConstraints {
  jailRoot: string;
  allowedBinaries: readonly string[];
  defaultTimeoutMs: number;
  maxOutputBytes: number;
  allowNetworkByDefault: boolean;
}

export interface ExecCommandRequest {
  binary: string;
  args?: readonly string[];
  cwd?: string;
  timeoutMs?: number;
  requiresNetwork?: boolean;
  allowNetworkOverride?: boolean;
}

export interface ExecCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
  blockedReason?: "cwd_jail_violation" | "binary_not_allowed" | "network_disabled";
}

export interface ExecPort {
  readonly constraints: ExecPolicyConstraints;
  run(req: ExecCommandRequest): Promise<ExecCommandResult>;
}
