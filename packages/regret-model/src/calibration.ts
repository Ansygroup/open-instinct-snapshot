// Copyright (c) the project owner
import type { HistoricalActionEpisode } from "./predictor.js";
export interface CalibrationSample { readonly score: number; readonly veto: boolean }
export interface ReliabilityBin { readonly lower: number; readonly upper: number; readonly count: number; readonly meanPrediction: number | null; readonly observedVetoRate: number | null }
export interface CalibrationReport { readonly samples: number; readonly brierScore: number | null; readonly reliability: readonly ReliabilityBin[] }
export interface VetoCalibration { apply(score: number): number }
function index(score: number, bins: number) {
  if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error("Expected probability in [0, 1]");
  return Math.min(bins - 1, Math.floor(score * bins));
}
function validateBins(bins: number) {
  if (!Number.isInteger(bins) || bins < 2 || bins > 100) throw new Error("Expected 2–100 reliability bins");
}
export function reliabilityReport(samples: readonly CalibrationSample[], bins = 10): CalibrationReport {
  validateBins(bins);
  const hist = Array.from({ length: bins }, () => ({ count: 0, sum: 0, vetoes: 0 }));
  let error = 0;
  for (const { score, veto } of samples) {
    const b = hist[index(score, bins)]!;
    b.count++; b.sum += score; b.vetoes += Number(veto); error += (score - Number(veto)) ** 2;
  }
  return { samples: samples.length, brierScore: samples.length ? error / samples.length : null,
    reliability: hist.map((b, i) => ({ lower: i / bins, upper: (i + 1) / bins, count: b.count,
      meanPrediction: b.count ? b.sum / b.count : null, observedVetoRate: b.count ? b.vetoes / b.count : null })) };
}

/** Fit a monotone piecewise constant mapping with pooled adjacent violators over populated bins. */
export function fitVetoCalibration(samples: readonly CalibrationSample[], bins = 10): VetoCalibration {
  validateBins(bins);
  const reliable = reliabilityReport(samples, bins);
  if (!reliable.samples) throw new Error("Calibration needs labeled replay rows");
  const blocks: { hi: number; weight: number; sum: number }[] = [];
  for (const [i, b] of reliable.reliability.entries()) {
    if (b.observedVetoRate === null) continue;
    // Two center-of-bin pseudocounts dampen extreme estimates from small samples.
    blocks.push({ hi: i, weight: b.count + 2, sum: b.observedVetoRate * b.count + b.lower + b.upper });
    while (blocks.length > 1) {
      const a = blocks.at(-2)!, z = blocks.at(-1)!;
      if (a.sum / a.weight <= z.sum / z.weight) break;
      blocks.splice(-2, 2, { hi: z.hi, sum: a.sum + z.sum, weight: a.weight + z.weight });
    }
  }
  const table = Array.from({ length: bins }, (_, i) => {
    const b = blocks.find(item => i <= item.hi) ?? blocks.at(-1)!;
    return b.sum / b.weight;
  });
  return { apply: score => table[index(score, bins)]! };
}

/** Predict before observing each chronological episode to avoid training on the label being scored. */
export function scoreReplay(history: readonly HistoricalActionEpisode[], predictor: {
  predict(features: HistoricalActionEpisode["features"]): { rawVetoProbability: number };
  observe(episode: HistoricalActionEpisode): void;
}): CalibrationSample[] {
  const seen = new Set<string>();
  const scores: CalibrationSample[] = [];
  for (const episode of history) {
    if (seen.has(episode.episodeId)) throw new Error("Duplicate calibration episode");
    seen.add(episode.episodeId);
    scores.push({ score: predictor.predict(episode.features).rawVetoProbability, veto: episode.outcome !== "owner_approved" });
    predictor.observe(episode);
  }
  return scores;
}

/** History must be chronological. Fit earlier rows and report both raw and calibrated scores on later held-out rows. */
export function calibrateReplay(samples: readonly CalibrationSample[], trainingRows: number, bins = 10) {
  if (!Number.isInteger(trainingRows) || trainingRows < 1 || trainingRows >= samples.length) throw new Error("Calibration requires a chronologically held-out evaluation set");
  const calibration = fitVetoCalibration(samples.slice(0, trainingRows), bins);
  const heldOut = samples.slice(trainingRows);
  return { calibration, before: reliabilityReport(heldOut, bins), after: reliabilityReport(heldOut.map(row => ({ ...row, score: calibration.apply(row.score) })), bins) };
}
