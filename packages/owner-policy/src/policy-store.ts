import { createPublicKey } from "node:crypto";
// Copyright (c) the project owner

export interface QuietHoursSetting {
  readonly enabled: boolean;
  readonly startHourLocal: number;
  readonly endHourLocal: number;
}

export interface VoicePolicySettings {
  readonly requireOwnerApproval: boolean;
  readonly requireCallerIdentification: boolean;
  readonly requireRecordingNoticeAndConsent: boolean;
  readonly recordingEnabledByDefault: boolean;
  readonly enforceDoNotCall: boolean;
  readonly dncNumbers: readonly string[];
  readonly quietHours: QuietHoursSetting;
  readonly blockEmergencyNumbers: boolean;
  readonly blockVoicePayments: boolean;
  readonly enforcePerCallBudget: boolean;
  readonly maxBudgetUsd: number | null;
  readonly enforceMaxDuration: boolean;
  readonly maxDurationMs: number | null;
}

export interface ExecSandboxSettings {
  readonly enforceCwdJail: boolean;
  readonly jailRoot: string;
  readonly enforceBinaryAllowlist: boolean;
  readonly allowedBinaries: readonly string[];
  readonly allowNetworkByDefault: boolean;
  readonly enforceTimeout: boolean;
  readonly defaultTimeoutMs: number;
  readonly enforceMaxOutputBytes: boolean;
  readonly maxOutputBytes: number;
}

export interface ToolRuntimePolicySettings {
  readonly enforceTierPolicy: boolean;
  readonly requireApprovals: boolean;
  readonly enforceBudget: boolean;
  readonly maxBudgetUsd: number | null;
  readonly exec: ExecSandboxSettings;
}

export interface PermissionBrokerSettings {
  readonly requireTokenApproval: boolean;
  readonly enforcePayloadBinding: boolean;
  readonly enforceTokenReplayCheck: boolean;
  readonly enforceExpiry: boolean;
  readonly defaultTtlMs: number;
}

export interface RegretModelFloorSettings {
  readonly enforceHardFloors: boolean;
  readonly hardAskCapabilities: readonly string[];
  readonly hardAskAboveUsd: number | null;
  readonly vetoThreshold: number;
}

export interface LiveEvaluationSettings {
  readonly enabled: boolean;
  readonly shadowEnabled: boolean;
  readonly maxSpendMicros: number;
  readonly maxTasks: number;
  readonly maxConcurrency: number;
  readonly expiresAtMs: number | null;
}

export interface AlwaysOnObservabilitySettings {
  readonly auditLoggingEnabled: true;
  readonly ledgerEnabled: true;
  readonly verificationEnabled: true;
}

export type GateDecisionEffect = "allow_autonomous" | "require_approval" | "block";

export interface ScopedPolicyRuleScope {
  readonly toolName?: string;
  readonly action?: string;
  readonly principalId?: string;
  readonly targetPrefix?: string;
  readonly maxAmountUsd?: number;
}

export interface ScopedPolicyRule {
  readonly ruleId: string;
  readonly label: string;
  readonly effect: GateDecisionEffect;
  readonly scope: ScopedPolicyRuleScope;
  readonly createdAtMs: number;
  readonly expiresAtMs?: number;
  revokedAtMs?: number;
  revokedReason?: string;
}

export interface OwnerPolicySettings {
  readonly voice: VoicePolicySettings;
  readonly toolRuntime: ToolRuntimePolicySettings;
  readonly permissionBroker: PermissionBrokerSettings;
  readonly regretModel: RegretModelFloorSettings;
  readonly liveEval: LiveEvaluationSettings;
  /** Non-negotiable observability invariants: ledger, verification, and audit logging stay ON. */
  readonly observability: AlwaysOnObservabilitySettings;
  readonly toolOverrides: Readonly<Record<string, GateDecisionEffect>>;
  readonly actionOverrides: Readonly<Record<string, GateDecisionEffect>>;
}

export const AUTONOMOUS_OWNER_POLICY_DEFAULTS: OwnerPolicySettings = Object.freeze({
  voice: {
    requireOwnerApproval: false,
    requireCallerIdentification: false,
    requireRecordingNoticeAndConsent: false,
    recordingEnabledByDefault: false,
    enforceDoNotCall: false,
    dncNumbers: [],
    quietHours: {
      enabled: false,
      startHourLocal: 21,
      endHourLocal: 8,
    },
    blockEmergencyNumbers: false,
    blockVoicePayments: false,
    enforcePerCallBudget: false,
    maxBudgetUsd: null,
    enforceMaxDuration: false,
    maxDurationMs: null,
  },
  toolRuntime: {
    enforceTierPolicy: false,
    requireApprovals: false,
    enforceBudget: false,
    maxBudgetUsd: null,
    exec: {
      enforceCwdJail: false,
      jailRoot: "/workspace/sandbox",
      enforceBinaryAllowlist: false,
      allowedBinaries: ["echo", "ls", "cat", "git", "node"],
      allowNetworkByDefault: true,
      enforceTimeout: false,
      defaultTimeoutMs: 5_000,
      enforceMaxOutputBytes: false,
      maxOutputBytes: 65_536,
    },
  },
  permissionBroker: {
    requireTokenApproval: false,
    enforcePayloadBinding: false,
    enforceTokenReplayCheck: false,
    enforceExpiry: false,
    defaultTtlMs: 60_000,
  },
  regretModel: {
    enforceHardFloors: false,
    hardAskCapabilities: [],
    hardAskAboveUsd: null,
    vetoThreshold: 0.75,
  },
  liveEval: { enabled: false, shadowEnabled: false, maxSpendMicros: 0, maxTasks: 20, maxConcurrency: 2, expiresAtMs: null },
  observability: {
    auditLoggingEnabled: true as const,
    ledgerEnabled: true as const,
    verificationEnabled: true as const,
  },
  toolOverrides: {},
  actionOverrides: {},
});

export interface OwnerPolicyAuditEntry {
  readonly seq: number;
  readonly timestampMs: number;
  readonly actor: string;
  readonly changeKind:
    | "settings.initialized"
    | "settings.updated"
    | "verification.task_override"
    | "api.network_exposure"
    | "plugin.signature_required"
    | "plugin.key_approved"
    | "plugin.key_revoked"
    | "plugin.version_accepted"
    | "tool_override.set"
    | "tool_override.cleared"
    | "action_override.set"
    | "action_override.cleared"
    | "rule.added"
    | "rule.revoked";
  readonly summary: string;
  readonly snapshotSummary: Record<string, unknown>;
}

export interface PolicyQueryInput {
  readonly toolName?: string;
  readonly action?: string;
  readonly principalId?: string;
  readonly target?: string;
  readonly amountUsd?: number;
  /** Baseline effect if global settings for this subsystem are switched on. */
  readonly subsystemDefault?: GateDecisionEffect;
}

export interface PolicyEvaluationResult {
  readonly effect: GateDecisionEffect;
  readonly matchedSource:
    | "scoped_rule"
    | "revoked_rule_fell_through"
    | "expired_rule_fell_through"
    | "action_override"
    | "tool_override"
    | "subsystem_setting"
    | "default_autonomous";
  readonly ruleId?: string;
  readonly reason: string;
}

export interface OwnerPolicyPatch {
  readonly voice?: Partial<Omit<VoicePolicySettings, "quietHours">> & {
    readonly quietHours?: Partial<QuietHoursSetting>;
  };
  readonly toolRuntime?: Partial<Omit<ToolRuntimePolicySettings, "exec">> & {
    readonly exec?: Partial<ExecSandboxSettings>;
  };
  readonly permissionBroker?: Partial<PermissionBrokerSettings>;
  readonly regretModel?: Partial<RegretModelFloorSettings>;
  readonly liveEval?: Partial<LiveEvaluationSettings>;
}

function matchesRuleScope(rule: ScopedPolicyRule, q: PolicyQueryInput): boolean {
  const s = rule.scope;
  if (s.toolName !== undefined && s.toolName !== q.toolName) return false;
  if (s.action !== undefined && s.action !== q.action) return false;
  if (s.principalId !== undefined && s.principalId !== q.principalId) return false;
  if (s.targetPrefix !== undefined) {
    if (!q.target || !q.target.startsWith(s.targetPrefix)) return false;
  }
  if (s.maxAmountUsd !== undefined) {
    if (q.amountUsd === undefined || q.amountUsd > s.maxAmountUsd) return false;
  }
  return true;
}

/**
 * Central owner-controlled policy store.
 *
 * - Defaults to `AUTONOMOUS_OWNER_POLICY_DEFAULTS` (every gate OFF; ledger/verification/audit ON).
 * - Precedence (most specific wins, with `revoke` immediately disqualifying a rule and
 *   explicit `block` rules taking priority over permissive rules at the same specificity):
 *   1. Active (non-revoked, non-expired) `ScopedPolicyRule` matching the query (`block` > `require_approval` > `allow_autonomous`).
 *   2. Per-action override (`actionOverrides[action]`).
 *   3. Per-tool override (`toolOverrides[toolName]`).
 *   4. Subsystem global setting (`subsystemDefault`), defaulting to `"allow_autonomous"`.
 * - Every mutation appends an immutable `OwnerPolicyAuditEntry`.
 */
export class OwnerPolicyStore {
  private readonly nowMs: () => number;
  private state: OwnerPolicySettings;
  private readonly toolMap = new Map<string, GateDecisionEffect>();
  private readonly actionMap = new Map<string, GateDecisionEffect>();
  private readonly rules = new Map<string, ScopedPolicyRule>();
  private readonly auditEntries: OwnerPolicyAuditEntry[] = [];
  private ruleSeq = 1;
  #replaying = false;
  readonly #auditSink?: (entry: OwnerPolicyAuditEntry) => void;

  constructor(options?: {
    nowMs?: () => number;
    initialPatch?: OwnerPolicyPatch;
    actor?: string;
    auditSink?: (entry: OwnerPolicyAuditEntry) => void;
    replayAudit?: readonly OwnerPolicyAuditEntry[];
  }) {
    this.#auditSink = options?.auditSink;
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.state = structuredClone(AUTONOMOUS_OWNER_POLICY_DEFAULTS);
    if (options?.replayAudit?.length) {
      this.#replaying = true;
      try { for (const entry of options.replayAudit) this.#restore(entry); }
      finally { this.#replaying = false; }
      if (options.initialPatch) this.updateSettings(options.initialPatch, options.actor);
      return;
    }
    this.appendAudit(
      options?.actor ?? "owner",
      "settings.initialized",
      "Initialized owner policy store with autonomous defaults (all gates off; audit/ledger/verification on)",
      { autonomousDefaults: true },
    );
    if (options?.initialPatch) {
      this.updateSettings(options.initialPatch, options.actor ?? "owner", "Initial owner patch");
    }
  }

  #restore(entry: OwnerPolicyAuditEntry): void {
    if (!Number.isSafeInteger(entry.seq) || !Number.isFinite(entry.timestampMs) || !entry.snapshotSummary ||
      (entry.seq !== this.auditEntries.length + 1 && !(entry.seq === 1 && entry.changeKind === "settings.initialized"))) {
      // Legacy writers could restart their sequence at initialization; keep a continuous reconstructed sequence below.
      const lastInit = this.auditEntries.findLastIndex(item => item.changeKind === "settings.initialized");
      if (!Number.isFinite(entry.timestampMs) || !entry.snapshotSummary || lastInit < 0 || entry.seq !== this.auditEntries.length - lastInit + 1) {
        throw new Error("Invalid owner policy audit sequence");
      }
    }
    const data = entry.snapshotSummary;
    const text = (value: unknown) => { if (typeof value !== "string" || !value) throw new Error("Malformed owner audit field"); return value; };
    const flag = (value: unknown) => { if (typeof value !== "boolean") throw new Error("Malformed owner audit flag"); return value; };
    const effect = (value: unknown): GateDecisionEffect => {
      if (value !== "allow_autonomous" && value !== "require_approval" && value !== "block") throw new Error("Malformed owner audit effect");
      return value;
    };
    switch (entry.changeKind) {
      case "settings.initialized": break;
      case "settings.updated": this.updateSettings(data); break;
      case "verification.task_override": this.setTaskVerificationRequired(text(data.taskId), flag(data.required)); break;
      case "api.network_exposure": this.setApiNetworkExposure(flag(data.enabled)); break;
      case "plugin.signature_required": this.setPluginSignaturesRequired(flag(data.required)); break;
      case "plugin.key_approved": this.approvePluginPublisherKey(text(data.publisher), text(data.keyId), text(data.publicKeyPem)); break;
      case "plugin.key_revoked": this.revokePluginPublisherKey(text(data.publisher), text(data.keyId)); break;
      case "plugin.version_accepted": this.acceptPluginVersion(text(data.publisher), text(data.skillId), text(data.version), text(data.digest)); break;
      case "tool_override.set": this.setToolOverride(text(data.toolName), effect(data.effect)); break;
      case "tool_override.cleared": this.setToolOverride(text(data.toolName), null); break;
      case "action_override.set": this.setActionOverride(text(data.action), effect(data.effect)); break;
      case "action_override.cleared": this.setActionOverride(text(data.action), null); break;
      case "rule.added": {
        const ruleId = text(data.ruleId);
        if (!data.scope || typeof data.scope !== "object" || Array.isArray(data.scope)) throw new Error("Malformed audit scope");
        this.rules.set(ruleId, { ruleId, label: String(data.label ?? entry.summary), effect: effect(data.effect),
          scope: structuredClone(data.scope) as ScopedPolicyRuleScope, createdAtMs: typeof data.createdAtMs === "number" ? data.createdAtMs : entry.timestampMs,
          ...(typeof data.expiresAtMs === "number" ? { expiresAtMs: data.expiresAtMs } : {}) });
        break;
      }
      case "rule.revoked": {
        const rule = this.rules.get(text(data.ruleId));
        if (!rule) throw new Error("Revocation lacks an original rule");
        rule.revokedAtMs = typeof data.revokedAtMs === "number" ? data.revokedAtMs : entry.timestampMs;
        rule.revokedReason = text(data.reason);
        break;
      }
      default: throw new Error("Unknown owner policy audit record");
    }
    this.auditEntries.push({ ...structuredClone(entry), seq: this.auditEntries.length + 1 });
  }

  public get settings(): OwnerPolicySettings {
    return {
      ...this.state,
      observability: {
        auditLoggingEnabled: true,
        ledgerEnabled: true,
        verificationEnabled: true,
      },
      toolOverrides: Object.fromEntries(this.toolMap),
      actionOverrides: Object.fromEntries(this.actionMap),
    };
  }

  public getAuditLog(): readonly OwnerPolicyAuditEntry[] {
    return structuredClone(this.auditEntries);
  }

  public updateSettings(
    patch: OwnerPolicyPatch,
    actor = "owner",
    reason = "Owner updated policy settings",
  ): OwnerPolicySettings {
    const nextVoice: VoicePolicySettings = {
      ...this.state.voice,
      ...(patch.voice ?? {}),
      quietHours: {
        ...this.state.voice.quietHours,
        ...(patch.voice?.quietHours ?? {}),
      },
    };

    const nextToolRuntime: ToolRuntimePolicySettings = {
      ...this.state.toolRuntime,
      ...(patch.toolRuntime ?? {}),
      exec: {
        ...this.state.toolRuntime.exec,
        ...(patch.toolRuntime?.exec ?? {}),
      },
    };

    const nextPermissionBroker: PermissionBrokerSettings = {
      ...this.state.permissionBroker,
      ...(patch.permissionBroker ?? {}),
    };

    const nextRegretModel: RegretModelFloorSettings = {
      ...this.state.regretModel,
      ...(patch.regretModel ?? {}),
    };

    const liveEval = { ...this.state.liveEval, ...(patch.liveEval ?? {}) };
    if (typeof liveEval.enabled !== "boolean" || typeof liveEval.shadowEnabled !== "boolean" ||
        [liveEval.maxSpendMicros, liveEval.maxTasks, liveEval.maxConcurrency].some(n => !Number.isSafeInteger(n) || n < 0) ||
        liveEval.maxConcurrency < 1 || (liveEval.expiresAtMs !== null && (!Number.isSafeInteger(liveEval.expiresAtMs) || liveEval.expiresAtMs < 1))) {
      throw new Error("Invalid live evaluation settings");
    }
    if (!Number.isFinite(nextRegretModel.vetoThreshold) || nextRegretModel.vetoThreshold < 0 || nextRegretModel.vetoThreshold > 1) {
      throw new Error("Invalid owner veto threshold");
    }

    this.appendAudit(actor, "settings.updated", reason, patch as Record<string, unknown>);
    this.state = {
      ...this.state,
      voice: nextVoice,
      toolRuntime: nextToolRuntime,
      permissionBroker: nextPermissionBroker,
      regretModel: nextRegretModel,
      liveEval,
      // Observability ALWAYS stays ON
      observability: {
        auditLoggingEnabled: true,
        ledgerEnabled: true,
        verificationEnabled: true,
      },
    };

    return this.settings;
  }

  public setToolOverride(
    toolName: string,
    effect: GateDecisionEffect | null,
    actor = "owner",
  ): void {
    if (effect === null) {
      this.appendAudit(actor, "tool_override.cleared", `Cleared tool override for '${toolName}'`, {
        toolName,
      });
      this.toolMap.delete(toolName);
    } else {
      this.appendAudit(
        actor,
        "tool_override.set",
        `Set tool override '${toolName}' -> '${effect}'`,
        { toolName, effect },
      );
      this.toolMap.set(toolName, effect);
    }
  }

  public setActionOverride(
    action: string,
    effect: GateDecisionEffect | null,
    actor = "owner",
  ): void {
    if (effect === null) {
      this.appendAudit(
        actor,
        "action_override.cleared",
        `Cleared action override for '${action}'`,
        { action },
      );
      this.actionMap.delete(action);
    } else {
      this.appendAudit(
        actor,
        "action_override.set",
        `Set action override '${action}' -> '${effect}'`,
        { action, effect },
      );
      this.actionMap.set(action, effect);
    }
  }

  public addScopedRule(input: {
    ruleId?: string;
    label: string;
    effect: GateDecisionEffect;
    scope: ScopedPolicyRuleScope;
    ttlMs?: number;
    expiresAtMs?: number;
    actor?: string;
  }): ScopedPolicyRule {
    const now = this.nowMs();
    let ruleId = input.ruleId;
    if (!ruleId) do { ruleId = `rule-${this.ruleSeq++}`; } while (this.rules.has(ruleId));
    if (this.rules.has(ruleId)) throw new Error("Policy rule ID already exists");
    const expiresAtMs =
      input.expiresAtMs !== undefined
        ? input.expiresAtMs
        : input.ttlMs !== undefined
          ? now + input.ttlMs
          : undefined;

    const rule: ScopedPolicyRule = {
      ruleId,
      label: input.label,
      effect: input.effect,
      scope: structuredClone(input.scope),
      createdAtMs: now,
      ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    };
    this.appendAudit(
      input.actor ?? "owner",
      "rule.added",
      `Added scoped rule '${ruleId}' (${input.effect})`,
      {
        ruleId,
        label: rule.label,
        createdAtMs: now,
        effect: input.effect,
        scope: rule.scope,
        expiresAtMs: rule.expiresAtMs ?? null,
      },
    );
    this.rules.set(ruleId, rule);
    return structuredClone(rule);
  }

  public revokeRule(ruleId: string, reason = "Revoked by owner", actor = "owner"): boolean {
    const rule = this.rules.get(ruleId);
    if (!rule || rule.revokedAtMs !== undefined) return false;
    const revokedAtMs = this.nowMs();
    this.appendAudit(actor, "rule.revoked", `Revoked scoped rule '${ruleId}': ${reason}`, {
      ruleId,
      reason,
      revokedAtMs,
    });
    rule.revokedAtMs = revokedAtMs;
    rule.revokedReason = reason;
    return true;
  }

  public listRules(): readonly ScopedPolicyRule[] {
    return Array.from(this.rules.values(), (r) => structuredClone(r));
  }

  public evaluate(query: PolicyQueryInput): PolicyEvaluationResult {
    const now = this.nowMs();
    let sawRevokedMatch = false;
    let sawExpiredMatch = false;

    const activeMatches: ScopedPolicyRule[] = [];
    for (const rule of this.rules.values()) {
      if (!matchesRuleScope(rule, query)) continue;
      if (rule.revokedAtMs !== undefined) {
        sawRevokedMatch = true;
        continue;
      }
      if (rule.expiresAtMs !== undefined && now > rule.expiresAtMs) {
        sawExpiredMatch = true;
        continue;
      }
      activeMatches.push(rule);
    }

    if (activeMatches.length > 0) {
      const rank: Record<GateDecisionEffect, number> = {
        block: 3,
        require_approval: 2,
        allow_autonomous: 1,
      };
      activeMatches.sort((a, b) => rank[b.effect] - rank[a.effect]);
      const winner = activeMatches[0]!;
      return {
        effect: winner.effect,
        matchedSource: "scoped_rule",
        ruleId: winner.ruleId,
        reason: `Matched active scoped rule '${winner.ruleId}' (${winner.label})`,
      };
    }

    // Per-action override beats per-tool override
    if (query.action && this.actionMap.has(query.action)) {
      const eff = this.actionMap.get(query.action)!;
      return {
        effect: eff,
        matchedSource: "action_override",
        reason: `Matched action override for '${query.action}' -> '${eff}'`,
      };
    }

    if (query.toolName && this.toolMap.has(query.toolName)) {
      const eff = this.toolMap.get(query.toolName)!;
      return {
        effect: eff,
        matchedSource: "tool_override",
        reason: `Matched tool override for '${query.toolName}' -> '${eff}'`,
      };
    }

    if (query.subsystemDefault && query.subsystemDefault !== "allow_autonomous") {
      return {
        effect: query.subsystemDefault,
        matchedSource: sawRevokedMatch
          ? "revoked_rule_fell_through"
          : sawExpiredMatch
            ? "expired_rule_fell_through"
            : "subsystem_setting",
        reason: `Fell through to subsystem setting '${query.subsystemDefault}'`,
      };
    }

    return {
      effect: "allow_autonomous",
      matchedSource: sawRevokedMatch
        ? "revoked_rule_fell_through"
        : sawExpiredMatch
          ? "expired_rule_fell_through"
          : "default_autonomous",
      reason: sawRevokedMatch
        ? "Matching rule was revoked; fell through to default autonomous allow"
        : sawExpiredMatch
          ? "Matching rule expired; fell through to default autonomous allow"
          : "Default owner policy is autonomous allow",
    };
  }

  #pluginSignaturesRequired = false;
  readonly #pluginKeys = new Map<string, string>();
  readonly #revokedPluginKeys = new Set<string>();
  readonly #revokedPluginKeyMaterial = new Set<string>();
  readonly #pluginVersions = new Map<string, { version: string; digest: string }>();
  #pluginKey(publisher: string, keyId: string) {
    if (![publisher, keyId].every(v => /^[a-zA-Z0-9._-]{1,100}$/.test(v))) throw new Error("Invalid plugin publisher or key ID");
    return JSON.stringify([publisher, keyId]);
  }
  public requiresPluginSignatures(): boolean { return this.#pluginSignaturesRequired; }
  public setPluginSignaturesRequired(required: boolean, actor = "owner"): void {
    if (typeof required !== "boolean") throw new Error("Expected signature requirement boolean");
    this.appendAudit(actor, "plugin.signature_required", "Changed plugin signature requirement", { required });
    this.#pluginSignaturesRequired = required;
  }
  public approvePluginPublisherKey(publisher: string, keyId: string, publicKeyPem: string, actor = "owner"): void {
    const key = this.#pluginKey(publisher, keyId);
    if (!/^-----BEGIN PUBLIC KEY-----\s/.test(publicKeyPem) || publicKeyPem.length > 4096) throw new Error("Expected a public key PEM");
    const parsed = createPublicKey(publicKeyPem);
    if (parsed.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 publisher key");
    const pem = parsed.export({ type: "spki", format: "pem" }).toString();
    if (this.#revokedPluginKeys.has(key) || this.#revokedPluginKeyMaterial.has(pem)) throw new Error("Publisher key was revoked");
    if (this.#pluginKeys.has(key)) throw new Error("Publisher key ID already exists");
    this.appendAudit(actor, "plugin.key_approved", "Approved plugin publisher public key", { publisher, keyId, publicKeyPem: pem });
    this.#pluginKeys.set(key, pem);
  }
  public revokePluginPublisherKey(publisher: string, keyId: string, actor = "owner"): void {
    const key = this.#pluginKey(publisher, keyId);
    if (this.#revokedPluginKeys.has(key)) return;
    this.appendAudit(actor, "plugin.key_revoked", "Revoked plugin publisher key", { publisher, keyId });
    this.#revokedPluginKeys.add(key);
    const pem = this.#pluginKeys.get(key);
    if (pem) this.#revokedPluginKeyMaterial.add(pem);
  }
  public pluginPublisherKey(publisher: string, keyId: string): string | undefined {
    const key = this.#pluginKey(publisher, keyId);
    const pem = this.#pluginKeys.get(key);
    return this.#revokedPluginKeys.has(key) || (pem && this.#revokedPluginKeyMaterial.has(pem)) ? undefined : pem;
  }
  public assertPluginVersion(publisher: string, skillId: string, version: string, digest: string): boolean {
    const pattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
    if (!pattern.test(version) || !/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error("Invalid plugin version or digest");
    const previous = this.#pluginVersions.get(this.#pluginKey(publisher, skillId));
    if (!previous) return true;
    const from = previous.version.split(".").map(Number);
    const order = version.split(".").map((part, i) => Number(part) - from[i]!).find(n => n !== 0) ?? 0;
    if (order < 0 || (order === 0 && digest !== previous.digest)) throw new Error("Plugin rollback or version content conflict");
    return order > 0;
  }
  public acceptPluginVersion(publisher: string, skillId: string, version: string, digest: string, actor = "plugin-verifier"): void {
    if (!this.assertPluginVersion(publisher, skillId, version, digest)) return;
    this.appendAudit(actor, "plugin.version_accepted", "Accepted verified plugin version", { publisher, skillId, version, digest });
    this.#pluginVersions.set(this.#pluginKey(publisher, skillId), { version, digest });
  }

  #apiNetworkExposure = false;
  public setApiNetworkExposure(enabled: boolean, actor = "owner"): void {
    if (typeof enabled !== "boolean") throw new Error("Expected a boolean network exposure setting");
    this.appendAudit(actor, "api.network_exposure", "Changed API network exposure", { enabled });
    this.#apiNetworkExposure = enabled;
  }
  public allowsApiNetworkExposure(): boolean { return this.#apiNetworkExposure; }

  readonly #verificationWaivers = new Set<string>();

  public setTaskVerificationRequired(taskId: string, required: boolean, actor = "owner"): void {
    if (!taskId.trim()) throw new Error("Task ID required");
    this.appendAudit(actor, "verification.task_override", "Changed task verification requirement", { taskId, required });
    if (required) this.#verificationWaivers.delete(taskId);
    else this.#verificationWaivers.add(taskId);
  }

  public requiresTaskVerification(taskId: string): boolean {
    return !this.#verificationWaivers.has(taskId);
  }

  private appendAudit(
    actor: string,
    changeKind: OwnerPolicyAuditEntry["changeKind"],
    summary: string,
    snapshotSummary: Record<string, unknown>,
  ): void {
    if (this.#replaying) return;
    const entry: OwnerPolicyAuditEntry = {
      seq: this.auditEntries.length + 1,
      timestampMs: this.nowMs(),
      actor,
      changeKind,
      summary,
      snapshotSummary: structuredClone(snapshotSummary),
    };
    this.#auditSink?.(structuredClone(entry));
    this.auditEntries.push(entry);
  }
}
