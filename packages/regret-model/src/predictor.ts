// Copyright (c) the project owner

import { AUTONOMOUS_OWNER_POLICY_DEFAULTS, type OwnerPolicyStore } from "@open-instinct/owner-policy";

import type { VetoCalibration } from "./calibration.js";

export interface ActionFeatureVector {
  readonly capability: string;
  readonly action?: string;
  readonly reversible: boolean;
  readonly externalRecipientsCount?: number;
  readonly amountUsd?: number;
  readonly domainOrTarget?: string;
  readonly lateNightLocal?: boolean;
}

export interface HistoricalActionEpisode {
  readonly episodeId: string;
  readonly features: ActionFeatureVector;
  readonly outcome: "owner_approved" | "owner_vetoed" | "post_hoc_regret";
}

export interface RegretFactorContribution {
  readonly featureKey: string;
  readonly vetoRate: number;
  readonly sampleCount: number;
  readonly weight: number;
}

export interface RegretPrediction {
  readonly rawVetoProbability: number;
  readonly vetoProbability: number;
  readonly expectedRegret: number;
  readonly triggeredHardFloor: boolean;
  readonly hardFloorReason?: string;
  readonly recommendation: "proceed_autonomous" | "ask_owner";
  readonly factorBreakdown: readonly RegretFactorContribution[];
  readonly transparentExplanation: string;
}

interface BetaStats {
  alphaVeto: number;
  betaAllow: number;
  samples: number;
}

function extractFeatureKeys(f: ActionFeatureVector): Array<{ key: string; weight: number }> {
  const keys: Array<{ key: string; weight: number }> = [
    { key: `cap:${f.capability}`, weight: 1.5 },
    { key: `reversible:${f.reversible ? "yes" : "no"}`, weight: 1.0 },
  ];
  if (f.action) {
    keys.push({ key: `action:${f.action}`, weight: 1.4 });
  }
  if ((f.externalRecipientsCount ?? 0) > 0) {
    keys.push({
      key: (f.externalRecipientsCount ?? 0) > 3 ? "recipients:bulk" : "recipients:external",
      weight: 1.1,
    });
  }
  if (f.amountUsd !== undefined && f.amountUsd > 0) {
    const bucket = f.amountUsd >= 100 ? "spend:high" : f.amountUsd >= 25 ? "spend:med" : "spend:low";
    keys.push({ key: bucket, weight: 1.2 });
  }
  if (f.domainOrTarget) {
    keys.push({ key: `target:${f.domainOrTarget.toLowerCase()}`, weight: 1.3 });
  }
  if (f.lateNightLocal) {
    keys.push({ key: "timing:late_night", weight: 0.8 });
  }
  return keys;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Transparent Beta-Bernoulli feature-weighted veto predictor trained on replayed history.
 *
 * - Default floors are OFF (`AUTONOMOUS_OWNER_POLICY_DEFAULTS.regretModel.enforceHardFloors === false`),
 *   so predictions rely purely on learned owner history and the owner's `vetoThreshold` (advisory, never blocks a run).
 * - When the owner switches `enforceHardFloors: true` (with `hardAskCapabilities` / `hardAskAboveUsd`),
 *   matching actions transparently escalate to `ask_owner`.
 */
export class RegretVetoPredictor {
  private readonly seenEpisodes = new Set<string>();
  private readonly stats = new Map<string, BetaStats>();
  private readonly calibration?: VetoCalibration;
  private readonly ownerPolicy?: OwnerPolicyStore;

  constructor(options?: { ownerPolicy?: OwnerPolicyStore; calibration?: VetoCalibration }) {
    this.calibration = options?.calibration;
    if (options?.ownerPolicy) {
      this.ownerPolicy = options.ownerPolicy;
    }
  }

  public trainOnHistory(episodes: readonly HistoricalActionEpisode[]): void {
    for (const ep of episodes) {
      this.observe(ep);
    }
  }

  public observe(episode: HistoricalActionEpisode): void {
    if (this.seenEpisodes.has(episode.episodeId)) return;
    const features = extractFeatureKeys(episode.features);
    this.seenEpisodes.add(episode.episodeId);
    // Post-hoc regret (owner had to undo/correct after execution) carries 2x veto weight
    const vetoDelta =
      episode.outcome === "post_hoc_regret"
        ? 2.0
        : episode.outcome === "owner_vetoed"
          ? 1.0
          : 0.0;
    const allowDelta = episode.outcome === "owner_approved" ? 1.0 : 0.0;

    for (const { key } of features) {
      const cur = this.stats.get(key) ?? {
        // Asymmetric Beta(0.5, 1.5) prior mildly favoring autonomous flow until vetoed
        alphaVeto: 0.5,
        betaAllow: 1.5,
        samples: 0,
      };
      cur.alphaVeto += vetoDelta;
      cur.betaAllow += allowDelta;
      cur.samples += 1;
      this.stats.set(key, cur);
    }
  }

  public predict(features: ActionFeatureVector): RegretPrediction {
    const floorSettings = this.ownerPolicy?.settings.regretModel ??
      AUTONOMOUS_OWNER_POLICY_DEFAULTS.regretModel;

    const extracted = extractFeatureKeys(features);
    const breakdown: RegretFactorContribution[] = [];
    let weightedSum = 0;
    let totalWeight = 0;

    for (const { key, weight } of extracted) {
      const s = this.stats.get(key);
      const alpha = s?.alphaVeto ?? 0.5;
      const beta = s?.betaAllow ?? 1.5;
      const samples = s?.samples ?? 0;
      const rate = alpha / (alpha + beta);
      // Scale influence by empirical sample support so unseen generic tags don't dominate seen specifics
      const effectiveWeight = weight * (1 + Math.min(3, samples * 0.5));
      weightedSum += rate * effectiveWeight;
      totalWeight += effectiveWeight;
      breakdown.push({
        featureKey: key,
        vetoRate: round4(rate),
        sampleCount: samples,
        weight: round4(effectiveWeight),
      });
    }

    breakdown.sort((a, b) => b.vetoRate * b.weight - a.vetoRate * a.weight);

    const rawVetoProbability = totalWeight > 0 ? round4(weightedSum / totalWeight) : 0.25;
    const vetoProbability = this.calibration?.apply(rawVetoProbability) ?? rawVetoProbability;
    const impactMultiplier = features.reversible ? 0.5 : 1.0;
    const expectedRegret = round4(vetoProbability * impactMultiplier);

    // Owner-configurable hard floor check (DEFAULT = OFF!)
    let triggeredHardFloor = false;
    let hardFloorReason: string | undefined;
    if (floorSettings.enforceHardFloors) {
      if (floorSettings.hardAskCapabilities.includes(features.capability)) {
        triggeredHardFloor = true;
        hardFloorReason = `Owner floor enabled for capability '${features.capability}'`;
      } else if (
        floorSettings.hardAskAboveUsd !== null &&
        features.amountUsd !== undefined &&
        features.amountUsd > floorSettings.hardAskAboveUsd
      ) {
        triggeredHardFloor = true;
        hardFloorReason = `Owner floor enabled above $${floorSettings.hardAskAboveUsd} (got $${features.amountUsd})`;
      }
    }

    const askOwner = triggeredHardFloor || vetoProbability >= floorSettings.vetoThreshold;
    const topFactors = breakdown
      .slice(0, 2)
      .map((b) => `${b.featureKey}=${(b.vetoRate * 100).toFixed(0)}% (n=${b.sampleCount})`)
      .join(", ");

    const transparentExplanation = triggeredHardFloor
      ? `ask_owner — ${hardFloorReason}; learned vetoProbability=${vetoProbability} [${topFactors}]`
      : `${askOwner ? "ask_owner" : "proceed_autonomous"} — vetoProbability=${vetoProbability} (threshold=${floorSettings.vetoThreshold}), expectedRegret=${expectedRegret} [${topFactors}]`;

    return {
      rawVetoProbability,
      vetoProbability,
      expectedRegret,
      triggeredHardFloor,
      ...(hardFloorReason ? { hardFloorReason } : {}),
      recommendation: askOwner ? "ask_owner" : "proceed_autonomous",
      factorBreakdown: breakdown,
      transparentExplanation,
    };
  }
}
