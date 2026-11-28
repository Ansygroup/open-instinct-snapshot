// Copyright (c) the project owner

// ---------------------------------------------------------------------------
// 1. Message Control: Ping Budget, Batching, and Quiet Hours by Owner Timezone
//    (All owner-configurable; default = autonomous/unrestricted unless switched on)
// ---------------------------------------------------------------------------

export interface MessageControlSettings {
  readonly enforcePingBudget: boolean;
  readonly maxPingsPerWindow: number;
  readonly pingWindowMs: number;
  readonly batchNonUrgent: boolean;
  readonly quietHoursEnabled: boolean;
  readonly ownerTimeZone: string;
  readonly quietStartHourLocal: number;
  readonly quietEndHourLocal: number;
}

export const DEFAULT_MESSAGE_CONTROL_SETTINGS: MessageControlSettings = Object.freeze({
  enforcePingBudget: false,
  maxPingsPerWindow: 5,
  pingWindowMs: 3_600_000,
  batchNonUrgent: false,
  quietHoursEnabled: false,
  ownerTimeZone: "UTC",
  quietStartHourLocal: 22,
  quietEndHourLocal: 8,
});

export interface OutboundOwnerNotification {
  readonly id: string;
  readonly text: string;
  readonly urgent?: boolean;
  readonly directReplyToOwner?: boolean;
}

export type MessageDispatchResult =
  | { readonly action: "sent_immediately"; readonly message: string }
  | {
      readonly action: "batched_for_digest";
      readonly reason: "quiet_hours" | "ping_budget_exhausted" | "batch_non_urgent";
      readonly queuedCount: number;
    };

function getLocalHour(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  return Number.parseInt(hourStr, 10) % 24;
}

function isInOwnerQuietHours(
  date: Date,
  tz: string,
  startHour: number,
  endHour: number,
): boolean {
  if (startHour === endHour) return false;
  const hour = getLocalHour(date, tz);
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

export class MessagePressureController {
  private readonly nowMs: () => number;
  private cfg: MessageControlSettings;
  private readonly sentPingTimestamps: number[] = [];
  private readonly digestQueue: OutboundOwnerNotification[] = [];

  constructor(options?: {
    nowMs?: () => number;
    settings?: Partial<MessageControlSettings>;
  }) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.cfg = {
      ...DEFAULT_MESSAGE_CONTROL_SETTINGS,
      ...(options?.settings ?? {}),
    };
  }

  public get settings(): MessageControlSettings {
    return { ...this.cfg };
  }

  public updateSettings(patch: Partial<MessageControlSettings>): MessageControlSettings {
    this.cfg = { ...this.cfg, ...patch };
    return this.settings;
  }

  public submit(notification: OutboundOwnerNotification): MessageDispatchResult {
    const now = this.nowMs();
    this.pruneWindow(now);

    // Direct replies to a live owner request or urgent alerts always deliver immediately
    if (notification.directReplyToOwner || notification.urgent) {
      this.sentPingTimestamps.push(now);
      return { action: "sent_immediately", message: notification.text };
    }

    if (
      this.cfg.quietHoursEnabled &&
      isInOwnerQuietHours(
        new Date(now),
        this.cfg.ownerTimeZone,
        this.cfg.quietStartHourLocal,
        this.cfg.quietEndHourLocal,
      )
    ) {
      this.digestQueue.push(notification);
      return {
        action: "batched_for_digest",
        reason: "quiet_hours",
        queuedCount: this.digestQueue.length,
      };
    }

    if (
      this.cfg.enforcePingBudget &&
      this.sentPingTimestamps.length >= this.cfg.maxPingsPerWindow
    ) {
      this.digestQueue.push(notification);
      return {
        action: "batched_for_digest",
        reason: "ping_budget_exhausted",
        queuedCount: this.digestQueue.length,
      };
    }

    if (this.cfg.batchNonUrgent) {
      this.digestQueue.push(notification);
      return {
        action: "batched_for_digest",
        reason: "batch_non_urgent",
        queuedCount: this.digestQueue.length,
      };
    }

    this.sentPingTimestamps.push(now);
    return { action: "sent_immediately", message: notification.text };
  }

  public flushDigest(): { count: number; digestText: string | null } {
    if (this.digestQueue.length === 0) {
      return { count: 0, digestText: null };
    }
    const items = this.digestQueue.splice(0, this.digestQueue.length);
    const lines = items.map((item, idx) => `${idx + 1}. ${item.text}`);
    this.sentPingTimestamps.push(this.nowMs());
    return {
      count: items.length,
      digestText: `Digest (${items.length} updates):\n${lines.join("\n")}`,
    };
  }

  private pruneWindow(now: number): void {
    const cutoff = now - this.cfg.pingWindowMs;
    while (this.sentPingTimestamps.length > 0 && this.sentPingTimestamps[0]! <= cutoff) {
      this.sentPingTimestamps.shift();
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Anticipation Buffer: Pre-runs read-only investigations on likely next asks
//    and holds results silently until the right moment (trigger event or owner ask)
// ---------------------------------------------------------------------------

export interface HeldAnticipationBrief {
  readonly topicKey: string;
  readonly preparedAtMs: number;
  readonly expiresAtMs: number;
  readonly triggerCondition: string;
  readonly summary: string;
}

export class AnticipationEngine {
  private readonly nowMs: () => number;
  private readonly held = new Map<string, HeldAnticipationBrief>();

  constructor(options?: { nowMs?: () => number }) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  /**
   * Runs a background investigation eagerly and holds the result silently in memory
   * without pinging the owner prematurely.
   */
  public async preRunAndHold(input: {
    topicKey: string;
    triggerCondition: string;
    ttlMs?: number;
    investigate: () => Promise<string>;
  }): Promise<HeldAnticipationBrief> {
    const summary = await input.investigate();
    const now = this.nowMs();
    const brief: HeldAnticipationBrief = {
      topicKey: input.topicKey,
      preparedAtMs: now,
      expiresAtMs: now + (input.ttlMs ?? 3_600_000),
      triggerCondition: input.triggerCondition,
      summary,
    };
    this.held.set(input.topicKey, brief);
    return structuredClone(brief);
  }

  public getHeldCount(): number {
    return this.held.size;
  }

  /**
   * Releases a held investigation ONLY when the owner asks about the topic or the
   * right-moment trigger fires (and the brief has not gone stale).
   */
  public releaseAtRightMoment(topicKey: string): HeldAnticipationBrief | null {
    const brief = this.held.get(topicKey);
    if (!brief) return null;
    this.held.delete(topicKey);
    if (this.nowMs() > brief.expiresAtMs) {
      return null;
    }
    return structuredClone(brief);
  }
}

// ---------------------------------------------------------------------------
// 3. Failure-Aware Routing: Primary + at most ONE safe alternative, bounded retry
//    budget, then stop cleanly and report (never infinite retry loops!)
// ---------------------------------------------------------------------------

export interface FailureAwareRoutePlan<T> {
  readonly taskName: string;
  /** Max retries on primary before switching to safeAlternative (default 0). */
  readonly primaryRetryBudget?: number;
  readonly primary: {
    readonly id: string;
    readonly run: () => Promise<T>;
  };
  /** Optional SINGLE safe alternative; never chains unbounded fallbacks. */
  readonly safeAlternative?: {
    readonly id: string;
    readonly run: () => Promise<T>;
  };
}

export type FailureAwareRouteResult<T> =
  | {
      readonly status: "succeeded";
      readonly usedRouteId: string;
      readonly usedAlternative: boolean;
      readonly attemptsUsed: number;
      readonly output: T;
    }
  | {
      readonly status: "stopped_and_reported";
      readonly attemptsUsed: number;
      readonly failures: readonly { routeId: string; error: string }[];
      readonly report: string;
    };

export async function runWithFailureAwareRouting<T>(
  plan: FailureAwareRoutePlan<T>,
): Promise<FailureAwareRouteResult<T>> {
  const maxPrimaryAttempts = 1 + Math.max(0, plan.primaryRetryBudget ?? 0);
  const failures: Array<{ routeId: string; error: string }> = [];
  let attemptsUsed = 0;

  for (let i = 0; i < maxPrimaryAttempts; i++) {
    attemptsUsed += 1;
    try {
      const output = await plan.primary.run();
      return {
        status: "succeeded",
        usedRouteId: plan.primary.id,
        usedAlternative: false,
        attemptsUsed,
        output,
      };
    } catch (err) {
      failures.push({
        routeId: plan.primary.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Try at most ONE safe alternative, then stop and report
  if (plan.safeAlternative) {
    attemptsUsed += 1;
    try {
      const output = await plan.safeAlternative.run();
      return {
        status: "succeeded",
        usedRouteId: plan.safeAlternative.id,
        usedAlternative: true,
        attemptsUsed,
        output,
      };
    } catch (err) {
      failures.push({
        routeId: plan.safeAlternative.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const trail = failures.map((f) => `${f.routeId}: ${f.error}`).join("; ");
  return {
    status: "stopped_and_reported",
    attemptsUsed,
    failures,
    report: `Stopped '${plan.taskName}' after ${attemptsUsed} attempt(s) (${trail}).`,
  };
}

// ---------------------------------------------------------------------------
// 4. Cost-Aware Mode: Daily USD budget throttles background/speculative work
//    FIRST, and NEVER throttles or blocks direct owner requests!
// ---------------------------------------------------------------------------

export type WorkOrigin = "direct_owner_request" | "background_anticipation" | "background_maintenance";

export interface CostAwareBudgetConfig {
  readonly dailyBudgetUsd: number;
  /** Fraction (0..1) of daily budget at which background work starts throttling (default 0.8). */
  readonly backgroundThrottleFraction?: number;
}

export interface CostAdmissionDecision {
  readonly allowed: boolean;
  readonly mode: "full_speed" | "economy_direct_owner" | "throttled_background";
  readonly spentTodayUsd: number;
  readonly dailyBudgetUsd: number;
  readonly reason: string;
}

export class CostAwareController {
  private readonly nowMs: () => number;
  private dailyBudgetUsd: number;
  private backgroundThrottleFraction: number;
  private currentDayKey: string;
  private spentTodayUsd = 0;

  constructor(
    config: CostAwareBudgetConfig,
    options?: { nowMs?: () => number },
  ) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.dailyBudgetUsd = config.dailyBudgetUsd;
    this.backgroundThrottleFraction = config.backgroundThrottleFraction ?? 0.8;
    this.currentDayKey = this.dayKeyOf(this.nowMs());
  }

  public admit(origin: WorkOrigin, estimatedCostUsd: number): CostAdmissionDecision {
    this.rollDayIfNeeded();
    const projected = Number((this.spentTodayUsd + estimatedCostUsd).toFixed(6));
    const bgCeiling = Number(
      (this.dailyBudgetUsd * this.backgroundThrottleFraction).toFixed(6),
    );

    if (origin === "direct_owner_request") {
      // NEVER throttle or deny a direct owner request!
      const overDaily = projected > this.dailyBudgetUsd;
      this.spentTodayUsd = projected;
      return {
        allowed: true,
        mode: overDaily ? "economy_direct_owner" : "full_speed",
        spentTodayUsd: this.spentTodayUsd,
        dailyBudgetUsd: this.dailyBudgetUsd,
        reason: overDaily
          ? "Direct owner request always admitted (running above daily soft budget)"
          : "Direct owner request admitted at full speed",
      };
    }

    // Background work throttles first when projected spend exceeds background ceiling or daily budget
    if (projected > bgCeiling || projected > this.dailyBudgetUsd) {
      return {
        allowed: false,
        mode: "throttled_background",
        spentTodayUsd: this.spentTodayUsd,
        dailyBudgetUsd: this.dailyBudgetUsd,
        reason: `Background work '${origin}' throttled to preserve daily budget ($${this.spentTodayUsd.toFixed(2)} / $${this.dailyBudgetUsd.toFixed(2)})`,
      };
    }

    this.spentTodayUsd = projected;
    return {
      allowed: true,
      mode: "full_speed",
      spentTodayUsd: this.spentTodayUsd,
      dailyBudgetUsd: this.dailyBudgetUsd,
      reason: "Background work admitted within budget",
    };
  }

  private dayKeyOf(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
  }

  private rollDayIfNeeded(): void {
    const key = this.dayKeyOf(this.nowMs());
    if (key !== this.currentDayKey) {
      this.currentDayKey = key;
      this.spentTodayUsd = 0;
    }
  }
}
