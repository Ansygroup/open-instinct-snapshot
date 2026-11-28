// Copyright (c) the project owner
// Original Open Instinct implementation; metric conventions are documented for reproducibility.

export interface RiskMetrics {
  readonly observationCount: number;
  readonly maxDrawdown: number;
  readonly sharpe: number | null;
  readonly sortino: number | null;
  readonly historicalVaR: number | null;
  readonly historicalCVaR: number | null;
  readonly confidenceLevel: number;
}

export interface OwnerRiskGates {
  /** Fractional peak-to-trough loss, in [0, 1]. */
  readonly maxDrawdown?: number;
  readonly minSharpe?: number;
  readonly minSortino?: number;
  /** Fractional historical loss at confidenceLevel, in [0, 1]. */
  readonly maxHistoricalVaR?: number;
  readonly maxHistoricalCVaR?: number;
  readonly confidenceLevel?: number;
}

export type RiskGateFailure =
  | { readonly gate: "maxDrawdown" | "maxHistoricalVaR" | "maxHistoricalCVaR"; readonly actual: number; readonly limit: number }
  | { readonly gate: "minSharpe" | "minSortino"; readonly actual: number | null; readonly limit: number };
export interface RiskGateResult {
  readonly passed: boolean;
  readonly failures: readonly RiskGateFailure[];
  readonly gates: OwnerRiskGates;
  readonly metrics: RiskMetrics;
}

const MAX_POINTS = 1_000_000;
const MIN_EQUITY = 1e-15;
const MAX_EQUITY = 1e15;
function finitePositiveSeries(equity: readonly number[]): void {
  if (!Array.isArray(equity) || equity.length < 2 || equity.length > MAX_POINTS) throw new RangeError(`equity must contain 2 to ${MAX_POINTS} bounded positive observations`);
  for (let index = 0; index < equity.length; index += 1) {
    if (!Number.isFinite(equity[index]) || equity[index]! < MIN_EQUITY || equity[index]! > MAX_EQUITY) {
      throw new RangeError(`equity[${index}] must be between ${MIN_EQUITY} and ${MAX_EQUITY} synthetic units`);
    }
  }
}

/**
 * Computes per-observation returns (no calendar annualization, risk-free rate 0),
 * sample-standard-deviation Sharpe, population downside-deviation Sortino, peak-to-trough
 * drawdown, and empirical loss-tail VaR/CVaR. CVaR averages the worst ceil((1-confidence)*N)
 * losses; losses are max(0, -return), so gains do not offset a bad observation.
 */
export function calculateRiskMetrics(equity: readonly number[], confidenceLevel = 0.95): RiskMetrics {
  finitePositiveSeries(equity);
  if (!Number.isFinite(confidenceLevel) || confidenceLevel < 0.5 || confidenceLevel >= 1) throw new RangeError("confidenceLevel must be in [0.5, 1)");
  const returns = equity.slice(1).map((value, index) => value / equity[index]! - 1);
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const squaredDeviation = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const sampleStdDev = returns.length > 1 ? Math.sqrt(squaredDeviation / (returns.length - 1)) : 0;
  const sharpe = sampleStdDev > 0 ? mean / sampleStdDev : null;
  const downsideSquares = returns.reduce((sum, value) => sum + Math.min(value, 0) ** 2, 0);
  const downsideDeviation = Math.sqrt(downsideSquares / returns.length);
  const sortino = downsideDeviation > 0 ? mean / downsideDeviation : null;

  let peak = equity[0]!;
  let maxDrawdown = 0;
  for (const value of equity) {
    if (value > peak) peak = value;
    const drawdown = (peak - value) / peak;
    if (drawdown > maxDrawdown) maxDrawdown = drawdown;
  }
  const losses = returns.map(value => Math.max(0, -value)).sort((left, right) => right - left);
  const tailCount = Math.max(1, Math.ceil((1 - confidenceLevel) * losses.length));
  const historicalVaR = losses[tailCount - 1]!;
  const historicalCVaR = losses.slice(0, tailCount).reduce((sum, value) => sum + value, 0) / tailCount;
  return Object.freeze({ observationCount: returns.length, maxDrawdown, sharpe, sortino, historicalVaR, historicalCVaR, confidenceLevel });
}

/** Validate and freeze owner-provided thresholds; omitted values leave that gate inactive. */
export function validateOwnerRiskGates(input: unknown): OwnerRiskGates {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Risk gates must be an object");
  const row = input as Record<string, unknown>;
  const allowed = new Set(["maxDrawdown", "minSharpe", "minSortino", "maxHistoricalVaR", "maxHistoricalCVaR", "confidenceLevel"]);
  for (const key of Object.keys(row)) if (!allowed.has(key)) throw new TypeError(`Unknown risk gate '${key}'`);
  const result: { maxDrawdown?: number; minSharpe?: number; minSortino?: number; maxHistoricalVaR?: number; maxHistoricalCVaR?: number; confidenceLevel?: number } = {};
  for (const key of ["maxDrawdown", "maxHistoricalVaR", "maxHistoricalCVaR"] as const) {
    const value = row[key];
    if (value !== undefined) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`${key} must be a finite fraction from 0 to 1`);
      result[key] = value;
    }
  }
  for (const key of ["minSharpe", "minSortino"] as const) {
    const value = row[key];
    if (value !== undefined) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < -100 || value > 100) throw new RangeError(`${key} must be finite and between -100 and 100`);
      result[key] = value;
    }
  }
  const confidenceLevel = row.confidenceLevel;
  if (confidenceLevel !== undefined) {
    if (typeof confidenceLevel !== "number" || !Number.isFinite(confidenceLevel) || confidenceLevel < 0.5 || confidenceLevel >= 1) throw new RangeError("confidenceLevel must be in [0.5, 1)");
    result.confidenceLevel = confidenceLevel;
  }
  return Object.freeze(result);
}

export function evaluateRiskGates(metrics: RiskMetrics, input: OwnerRiskGates): RiskGateResult {
  const gates = validateOwnerRiskGates(input);
  const failures: RiskGateFailure[] = [];
  if (gates.maxDrawdown !== undefined && metrics.maxDrawdown > gates.maxDrawdown) failures.push({ gate: "maxDrawdown", actual: metrics.maxDrawdown, limit: gates.maxDrawdown });
  if (gates.minSharpe !== undefined && (metrics.sharpe === null || metrics.sharpe < gates.minSharpe)) failures.push({ gate: "minSharpe", actual: metrics.sharpe, limit: gates.minSharpe });
  if (gates.minSortino !== undefined && (metrics.sortino === null || metrics.sortino < gates.minSortino)) failures.push({ gate: "minSortino", actual: metrics.sortino, limit: gates.minSortino });
  if (gates.maxHistoricalVaR !== undefined && (metrics.historicalVaR === null || metrics.historicalVaR > gates.maxHistoricalVaR)) failures.push({ gate: "maxHistoricalVaR", actual: metrics.historicalVaR!, limit: gates.maxHistoricalVaR });
  if (gates.maxHistoricalCVaR !== undefined && (metrics.historicalCVaR === null || metrics.historicalCVaR > gates.maxHistoricalCVaR)) failures.push({ gate: "maxHistoricalCVaR", actual: metrics.historicalCVaR!, limit: gates.maxHistoricalCVaR });
  return Object.freeze({ passed: failures.length === 0, failures: Object.freeze(failures), gates, metrics });
}

export interface FinanceRiskGateOwnerPort {
  /** The host must delegate this to its authenticated owner-policy boundary. */
  assertOwner(action: "finance.risk-gates.set"): void;
}

/** In-memory, owner-authorized threshold store. No default authority is supplied by this package. */
export class OwnerRiskGateStore {
  #gates: OwnerRiskGates;
  constructor(private readonly owner: FinanceRiskGateOwnerPort, initial: OwnerRiskGates = {}) {
    if (!owner || typeof owner.assertOwner !== "function") throw new TypeError("An owner-policy port is required to manage risk gates");
    this.#gates = validateOwnerRiskGates(initial);
  }
  snapshot(): OwnerRiskGates { return this.#gates; }
  set(input: unknown): OwnerRiskGates {
    this.owner.assertOwner("finance.risk-gates.set");
    this.#gates = validateOwnerRiskGates(input);
    return this.#gates;
  }
  evaluate(equity: readonly number[]): RiskGateResult {
    const metrics = calculateRiskMetrics(equity, this.#gates.confidenceLevel ?? 0.95);
    return evaluateRiskGates(metrics, this.#gates);
  }
}
