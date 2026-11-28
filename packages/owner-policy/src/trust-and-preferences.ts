// Copyright (c) the project owner

// ---------------------------------------------------------------------------
// 1. Standing Permissions (owner-set scope, expiry, revoke + audit trail)
// ---------------------------------------------------------------------------

export interface StandingPermissionScope {
  readonly capability: string;
  readonly action?: string;
  readonly targetPrefix?: string;
  readonly maxAmountUsd?: number;
  readonly allowedPeerId?: string;
}

export interface StandingPermissionGrant {
  readonly grantId: string;
  readonly label: string;
  readonly scope: StandingPermissionScope;
  readonly createdAtMs: number;
  readonly expiresAtMs?: number;
  revokedAtMs?: number;
  revokedReason?: string;
}

export interface StandingPermissionAudit {
  readonly seq: number;
  readonly timestampMs: number;
  readonly event: "grant.created" | "grant.revoked";
  readonly grantId: string;
  readonly detail: string;
}

export class StandingPermissionRegistry {
  private readonly nowMs: () => number;
  private readonly grants = new Map<string, StandingPermissionGrant>();
  private readonly audit: StandingPermissionAudit[] = [];
  private seq = 1;

  constructor(options?: { nowMs?: () => number }) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  public grant(input: {
    grantId?: string;
    label: string;
    scope: StandingPermissionScope;
    ttlMs?: number;
    expiresAtMs?: number;
  }): StandingPermissionGrant {
    const now = this.nowMs();
    const grantId = input.grantId ?? `sp-${this.seq++}`;
    const expiresAtMs =
      input.expiresAtMs !== undefined
        ? input.expiresAtMs
        : input.ttlMs !== undefined
          ? now + input.ttlMs
          : undefined;

    const record: StandingPermissionGrant = {
      grantId,
      label: input.label,
      scope: structuredClone(input.scope),
      createdAtMs: now,
      ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    };
    this.grants.set(grantId, record);
    this.audit.push({
      seq: this.audit.length + 1,
      timestampMs: now,
      event: "grant.created",
      grantId,
      detail: `${input.label} (${input.scope.capability})`,
    });
    return structuredClone(record);
  }

  public revoke(grantId: string, reason = "Revoked by owner"): boolean {
    const rec = this.grants.get(grantId);
    if (!rec || rec.revokedAtMs !== undefined) return false;
    const now = this.nowMs();
    rec.revokedAtMs = now;
    rec.revokedReason = reason;
    this.audit.push({
      seq: this.audit.length + 1,
      timestampMs: now,
      event: "grant.revoked",
      grantId,
      detail: reason,
    });
    return true;
  }

  public matchActive(query: {
    capability: string;
    action?: string;
    target?: string;
    amountUsd?: number;
    peerId?: string;
  }): { matched: boolean; grant?: StandingPermissionGrant; reason: string } {
    const now = this.nowMs();
    let sawRevoked = false;
    let sawExpired = false;

    for (const rec of this.grants.values()) {
      const s = rec.scope;
      if (s.capability !== query.capability) continue;
      if (s.action !== undefined && s.action !== query.action) continue;
      if (s.targetPrefix !== undefined && (!query.target || !query.target.startsWith(s.targetPrefix))) {
        continue;
      }
      if (s.maxAmountUsd !== undefined && (query.amountUsd === undefined || query.amountUsd > s.maxAmountUsd)) {
        continue;
      }
      if (s.allowedPeerId !== undefined && s.allowedPeerId !== query.peerId) {
        continue;
      }

      if (rec.revokedAtMs !== undefined) {
        sawRevoked = true;
        continue;
      }
      if (rec.expiresAtMs !== undefined && now > rec.expiresAtMs) {
        sawExpired = true;
        continue;
      }
      return {
        matched: true,
        grant: structuredClone(rec),
        reason: `Authorized by standing permission '${rec.grantId}'`,
      };
    }

    return {
      matched: false,
      reason: sawRevoked
        ? "standing_permission_revoked"
        : sawExpired
          ? "standing_permission_expired"
          : "no_matching_standing_permission",
    };
  }

  public listGrants(): readonly StandingPermissionGrant[] {
    return Array.from(this.grants.values(), (g) => structuredClone(g));
  }

  public getAuditLog(): readonly StandingPermissionAudit[] {
    return this.audit;
  }
}

// ---------------------------------------------------------------------------
// 2. Per-Person Trust Levels for Other People's Assistants
// ---------------------------------------------------------------------------

export type PeerAssistantTrustLevel =
  | "trusted_partner_assistant"
  | "known_colleague_assistant"
  | "verified_vendor_assistant"
  | "unknown_assistant"
  | "blocked_assistant";

export interface PeerAssistantProfile {
  readonly personId: string;
  readonly personName: string;
  readonly assistantHandle: string;
  readonly level: PeerAssistantTrustLevel;
  readonly allowedCapabilities: readonly string[];
  readonly canReadAvailabilityFreeBusy: boolean;
  readonly canProposeHolds: boolean;
  readonly canTriggerExternalSpendOrCalls: false;
}

const DEFAULT_CAPABILITIES_BY_ASSISTANT_LEVEL: Readonly<
  Record<PeerAssistantTrustLevel, { caps: readonly string[]; freeBusy: boolean; holds: boolean }>
> = {
  trusted_partner_assistant: {
    caps: ["calendar.free_busy", "calendar.propose_hold", "message.leave_note"],
    freeBusy: true,
    holds: true,
  },
  known_colleague_assistant: {
    caps: ["calendar.free_busy", "message.leave_note"],
    freeBusy: true,
    holds: false,
  },
  verified_vendor_assistant: {
    caps: ["message.leave_note", "order.status_update"],
    freeBusy: false,
    holds: false,
  },
  unknown_assistant: {
    caps: ["message.leave_note"],
    freeBusy: false,
    holds: false,
  },
  blocked_assistant: {
    caps: [],
    freeBusy: false,
    holds: false,
  },
};

export class PeerAssistantTrustRegistry {
  private readonly profiles = new Map<string, PeerAssistantProfile>();

  public setPeerAssistant(input: {
    personId: string;
    personName: string;
    assistantHandle: string;
    level: PeerAssistantTrustLevel;
    customCapabilities?: readonly string[];
  }): PeerAssistantProfile {
    const defaults = DEFAULT_CAPABILITIES_BY_ASSISTANT_LEVEL[input.level];
    const profile: PeerAssistantProfile = {
      personId: input.personId,
      personName: input.personName,
      assistantHandle: input.assistantHandle.toLowerCase(),
      level: input.level,
      allowedCapabilities: input.customCapabilities ?? defaults.caps,
      canReadAvailabilityFreeBusy: defaults.freeBusy,
      canProposeHolds: defaults.holds,
      canTriggerExternalSpendOrCalls: false,
    };
    this.profiles.set(profile.assistantHandle, profile);
    return structuredClone(profile);
  }

  public evaluatePeerRequest(params: {
    assistantHandle: string;
    requestedCapability: string;
  }): {
    allowed: boolean;
    level: PeerAssistantTrustLevel;
    reason: string;
  } {
    const profile = this.profiles.get(params.assistantHandle.toLowerCase());
    const level: PeerAssistantTrustLevel = profile?.level ?? "unknown_assistant";
    if (level === "blocked_assistant") {
      return {
        allowed: false,
        level,
        reason: "Peer assistant is explicitly blocked by owner",
      };
    }

    const allowedCaps =
      profile?.allowedCapabilities ??
      DEFAULT_CAPABILITIES_BY_ASSISTANT_LEVEL.unknown_assistant.caps;

    if (allowedCaps.includes(params.requestedCapability)) {
      return {
        allowed: true,
        level,
        reason: `Capability '${params.requestedCapability}' permitted for '${level}'`,
      };
    }

    return {
      allowed: false,
      level,
      reason: `Capability '${params.requestedCapability}' not permitted for '${level}'`,
    };
  }
}

// ---------------------------------------------------------------------------
// 3. Preference Memory from Owner Corrections (date + source; conflicts surfaced
//    as ONE short question with a recommended option, NEVER silently chosen!)
// ---------------------------------------------------------------------------

export interface PreferenceObservation {
  readonly observationId: string;
  readonly key: string;
  readonly value: string;
  readonly observedDateIso: string;
  readonly source: string;
  readonly isExplicitOwnerCorrection: boolean;
}

export interface PreferenceConflictPrompt {
  readonly key: string;
  readonly candidates: readonly PreferenceObservation[];
  /** Exactly ONE short question presented to the owner. */
  readonly shortQuestion: string;
  readonly recommendedValue: string;
  readonly recommendedReason: string;
}

export type PreferenceLookupResult =
  | {
      readonly status: "resolved";
      readonly key: string;
      readonly active: PreferenceObservation;
    }
  | {
      readonly status: "conflict_needs_owner_choice";
      readonly key: string;
      readonly conflict: PreferenceConflictPrompt;
    }
  | {
      readonly status: "missing";
      readonly key: string;
    };

export class OwnerPreferenceMemory {
  private readonly historyByKey = new Map<string, PreferenceObservation[]>();
  private readonly ownerResolvedByKey = new Map<string, PreferenceObservation>();
  private obsSeq = 1;

  public recordCorrectionOrPreference(input: {
    key: string;
    value: string;
    observedDateIso: string;
    source: string;
    isExplicitOwnerCorrection?: boolean;
  }): PreferenceLookupResult {
    const obs: PreferenceObservation = {
      observationId: `pref-${this.obsSeq++}`,
      key: input.key,
      value: input.value.trim(),
      observedDateIso: input.observedDateIso,
      source: input.source,
      isExplicitOwnerCorrection: input.isExplicitOwnerCorrection ?? true,
    };

    const existing = this.historyByKey.get(input.key) ?? [];
    existing.push(obs);
    this.historyByKey.set(input.key, existing);

    // If conflicting distinct values exist and the owner hasn't explicitly adjudicated the conflict yet,
    // surface the conflict rather than silently picking one!
    this.ownerResolvedByKey.delete(input.key);
    return this.get(input.key);
  }

  public resolveConflictByOwner(
    key: string,
    chosenValue: string,
    resolvedDateIso: string,
    source: string,
  ): PreferenceObservation {
    const obs: PreferenceObservation = {
      observationId: `pref-${this.obsSeq++}`,
      key,
      value: chosenValue.trim(),
      observedDateIso: resolvedDateIso,
      source,
      isExplicitOwnerCorrection: true,
    };
    const existing = this.historyByKey.get(key) ?? [];
    existing.push(obs);
    this.historyByKey.set(key, existing);
    this.ownerResolvedByKey.set(key, obs);
    return structuredClone(obs);
  }

  public get(key: string): PreferenceLookupResult {
    const adjudicated = this.ownerResolvedByKey.get(key);
    if (adjudicated) {
      return { status: "resolved", key, active: structuredClone(adjudicated) };
    }

    const list = this.historyByKey.get(key);
    if (!list || list.length === 0) {
      return { status: "missing", key };
    }

    // Deduplicate latest observation per distinct value
    const byValue = new Map<string, PreferenceObservation>();
    for (const item of list) {
      const prev = byValue.get(item.value.toLowerCase());
      if (!prev || Date.parse(item.observedDateIso) >= Date.parse(prev.observedDateIso)) {
        byValue.set(item.value.toLowerCase(), item);
      }
    }

    const distinct = Array.from(byValue.values());
    if (distinct.length === 1) {
      return { status: "resolved", key, active: structuredClone(distinct[0]!) };
    }

    // Conflict detected! Sort by explicit owner correction first, then most recent date
    distinct.sort((a, b) => {
      if (a.isExplicitOwnerCorrection !== b.isExplicitOwnerCorrection) {
        return a.isExplicitOwnerCorrection ? -1 : 1;
      }
      return Date.parse(b.observedDateIso) - Date.parse(a.observedDateIso);
    });

    const recommended = distinct[0]!;
    const optionsList = distinct
      .map((d) => `'${d.value}' (${d.observedDateIso.slice(0, 10)}, ${d.source})`)
      .join(" vs ");

    const shortQuestion = `For ${key}, keep ${optionsList}? (Recommended: '${recommended.value}')`;

    return {
      status: "conflict_needs_owner_choice",
      key,
      conflict: {
        key,
        candidates: structuredClone(distinct),
        shortQuestion,
        recommendedValue: recommended.value,
        recommendedReason: recommended.isExplicitOwnerCorrection
          ? `Latest explicit owner correction on ${recommended.observedDateIso.slice(0, 10)} (${recommended.source})`
          : `Most recent observation on ${recommended.observedDateIso.slice(0, 10)} (${recommended.source})`,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// 4. Smart Escalation (ONLY owner decisions escalate; ALWAYS with a recommended option)
// ---------------------------------------------------------------------------

export type EscalationCategory =
  | "technical_retry_or_formatting"
  | "routine_lookup_or_parsing"
  | "owner_tradeoff_or_value_judgment"
  | "irreversible_commitment_above_scope"
  | "preference_conflict";

export interface EscalationCandidate {
  readonly category: EscalationCategory;
  readonly summary: string;
  readonly options?: readonly string[];
  readonly recommendedOption?: string;
  readonly recommendedWhy?: string;
}

export type SmartEscalationOutcome =
  | {
      readonly shouldEscalateToOwner: false;
      readonly handleAutonomouslyReason: string;
    }
  | {
      readonly shouldEscalateToOwner: true;
      readonly oneShortQuestion: string;
      readonly recommendedOption: string;
      readonly recommendedWhy: string;
    };

export function evaluateSmartEscalation(
  candidate: EscalationCandidate,
): SmartEscalationOutcome {
  if (
    candidate.category === "technical_retry_or_formatting" ||
    candidate.category === "routine_lookup_or_parsing"
  ) {
    return {
      shouldEscalateToOwner: false,
      handleAutonomouslyReason: `Category '${candidate.category}' is an agent execution detail, not an owner decision`,
    };
  }

  const fallbackRecommended =
    candidate.recommendedOption?.trim() ||
    candidate.options?.[0]?.trim() ||
    "Proceed with safe default";
  const why =
    candidate.recommendedWhy?.trim() || "Best balance of speed, cost, and reversibility";

  const oneShortQuestion = `${candidate.summary.trim().replace(/\?+$/, "")}? (Recommended: ${fallbackRecommended} — ${why})`;

  return {
    shouldEscalateToOwner: true,
    oneShortQuestion,
    recommendedOption: fallbackRecommended,
    recommendedWhy: why,
  };
}
