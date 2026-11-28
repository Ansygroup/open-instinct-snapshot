// Copyright (c) the project owner

/**
 * Tiny zero-dependency statistical benchmark runner inspired by `tinybench`
 * (https://github.com/tinylibs/tinybench, MIT).
 *
 * Measures synchronous or async tasks with warmup iterations, records per-sample latencies,
 * and computes `meanMs`, `p50Ms`, `p95Ms`, `p99Ms`, `minMs`, `maxMs`, and `opsPerSec`.
 */

export interface BenchTaskOptions {
  iterations?: number;
  warmupIterations?: number;
  /** Optional custom timer (e.g. `() => fakeClock.nowMs()`) when benchmarking simulated-time pipelines. */
  nowMs?: () => number;
}

export interface BenchTaskResult {
  name: string;
  samples: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
  opsPerSec: number;
}

export interface RegisteredBenchTask {
  name: string;
  fn: () => unknown | Promise<unknown>;
  opts?: BenchTaskOptions;
}

function percentile(sortedAsc: readonly number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const pos = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(q * sortedAsc.length) - 1));
  return sortedAsc[pos]!;
}

export class MicroBench {
  private readonly tasks: RegisteredBenchTask[] = [];
  private readonly defaultIterations: number;
  private readonly defaultWarmup: number;

  constructor(opts: { iterations?: number; warmupIterations?: number } = {}) {
    this.defaultIterations = opts.iterations ?? 100;
    this.defaultWarmup = opts.warmupIterations ?? 15;
  }

  add(name: string, fn: () => unknown | Promise<unknown>, opts?: BenchTaskOptions): this {
    this.tasks.push({ name, fn, opts });
    return this;
  }

  async run(): Promise<BenchTaskResult[]> {
    const results: BenchTaskResult[] = [];

    for (const task of this.tasks) {
      const warmup = task.opts?.warmupIterations ?? this.defaultWarmup;
      const iterations = task.opts?.iterations ?? this.defaultIterations;
      const now = task.opts?.nowMs ?? (() => performance.now());

      for (let w = 0; w < warmup; w++) {
        await task.fn();
      }

      const durations: number[] = [];
      for (let i = 0; i < iterations; i++) {
        const t0 = now();
        await task.fn();
        const t1 = now();
        durations.push(Math.max(0, t1 - t0));
      }

      durations.sort((a, b) => a - b);
      const sum = durations.reduce((acc, d) => acc + d, 0);
      const meanMs = durations.length > 0 ? sum / durations.length : 0;
      const opsPerSec = meanMs > 0 ? 1000 / meanMs : Number.POSITIVE_INFINITY;

      results.push({
        name: task.name,
        samples: durations.length,
        meanMs: Number(meanMs.toFixed(4)),
        p50Ms: Number(percentile(durations, 0.5).toFixed(4)),
        p95Ms: Number(percentile(durations, 0.95).toFixed(4)),
        p99Ms: Number(percentile(durations, 0.99).toFixed(4)),
        minMs: Number((durations[0] ?? 0).toFixed(4)),
        maxMs: Number((durations[durations.length - 1] ?? 0).toFixed(4)),
        opsPerSec: Number.isFinite(opsPerSec) ? Math.round(opsPerSec) : 0,
      });
    }

    return results;
  }
}

export interface MetricBudgetRule {
  maxMeanMs?: number;
  maxP95Ms?: number;
  maxP99Ms?: number;
  /** Allowed fractional tolerance above the budget ceiling before failing (e.g. 0.15 = +15%). */
  toleranceFraction?: number;
}

export interface BudgetSuiteConfig {
  toleranceFractionDefault: number;
  metrics: Record<string, MetricBudgetRule>;
}

export interface BudgetViolation {
  metric: string;
  field: "meanMs" | "p95Ms" | "p99Ms" | "missing";
  measured: number;
  budget: number;
  effectiveCeiling: number;
  message: string;
}

/**
 * Compare measured `BenchTaskResult[]` against `BudgetSuiteConfig` (`bench/budgets.json`)
 * and return any budget regressions exceeding `budget * (1 + tolerance)`.
 */
export function evaluateBenchBudgets(
  results: readonly BenchTaskResult[],
  config: BudgetSuiteConfig,
): BudgetViolation[] {
  const byName = new Map(results.map((r) => [r.name, r]));
  const violations: BudgetViolation[] = [];

  for (const [metricName, rule] of Object.entries(config.metrics)) {
    const measured = byName.get(metricName);
    if (!measured) {
      violations.push({
        metric: metricName,
        field: "missing",
        measured: Number.NaN,
        budget: 0,
        effectiveCeiling: 0,
        message: `Missing benchmark measurement for budgeted metric '${metricName}'`,
      });
      continue;
    }

    const tol = rule.toleranceFraction ?? config.toleranceFractionDefault ?? 0;

    const checks: Array<{ field: "meanMs" | "p95Ms" | "p99Ms"; limit?: number }> = [
      { field: "meanMs", limit: rule.maxMeanMs },
      { field: "p95Ms", limit: rule.maxP95Ms },
      { field: "p99Ms", limit: rule.maxP99Ms },
    ];

    for (const c of checks) {
      if (c.limit === undefined) continue;
      const ceiling = Number((c.limit * (1 + tol)).toFixed(4));
      const actual = measured[c.field];
      if (actual > ceiling) {
        violations.push({
          metric: metricName,
          field: c.field,
          measured: actual,
          budget: c.limit,
          effectiveCeiling: ceiling,
          message: `Metric '${metricName}' ${c.field}=${actual}ms exceeded budget ${c.limit}ms (ceiling ${ceiling}ms with ${Math.round(tol * 100)}% tolerance)`,
        });
      }
    }
  }

  return violations;
}
