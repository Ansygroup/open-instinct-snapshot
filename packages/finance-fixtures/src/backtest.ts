// Copyright (c) the project owner
// Original deterministic event-driven simulator; execution prices come only from supplied fixtures.

import type { OhlcvBar } from "./types.js";
import { sma } from "./indicators.js";
import { calculateRiskMetrics, evaluateRiskGates, type OwnerRiskGates, type RiskGateResult, type RiskMetrics } from "./risk.js";
import { FakePaperBroker, type PaperOrderReceipt } from "./paper-broker.js";

export interface BacktestSignal {
  readonly orderId: string;
  readonly step: number;
  readonly side: "buy" | "sell";
  readonly quantity: number;
}
export interface BacktestConfig {
  readonly bars: readonly OhlcvBar[];
  readonly signals: readonly BacktestSignal[];
  readonly initialCash: number;
  readonly feeRate?: number;
  readonly slippageBps?: number;
  readonly assetId?: string;
  readonly riskGates?: OwnerRiskGates;
}
export type BacktestEvent =
  | { readonly kind: "bar.open" | "bar.close"; readonly step: number; readonly price: number }
  | { readonly kind: "order.submitted"; readonly step: number; readonly orderId: string; readonly side: "buy" | "sell"; readonly quantity: number; readonly eligibleFromStep?: number }
  | { readonly kind: "order.accepted"; readonly step: number; readonly orderId: string }
  | { readonly kind: "order.filled" | "order.partial-fill"; readonly step: number; readonly orderId: string; readonly quantity: number; readonly price: number; readonly fee: number; readonly cashAfter: number; readonly positionAfter: number }
  | { readonly kind: "order.rejected"; readonly step: number; readonly orderId: string; readonly reason: "insufficient-cash" | "no-position" }
  | { readonly kind: "order.expired"; readonly step: number; readonly orderId: string; readonly reason: "no-next-bar" }
  | { readonly kind: "bar.marked"; readonly step: number; readonly close: number; readonly cash: number; readonly positionQuantity: number; readonly equity: number };
export interface BacktestEquityPoint {
  readonly step: number;
  readonly cash: number;
  readonly positionQuantity: number;
  readonly close: number;
  readonly equity: number;
}
export interface EventDrivenBacktestResult {
  readonly provenance: "synthetic-fixture";
  readonly unit: "synthetic-unit";
  readonly assetId: string;
  readonly events: readonly BacktestEvent[];
  readonly equityCurve: readonly BacktestEquityPoint[];
  readonly orders: readonly PaperOrderReceipt[];
  readonly ledger: ReturnType<FakePaperBroker["snapshot"]>;
  readonly metrics: RiskMetrics;
  readonly riskGate: RiskGateResult;
}

const MAX_BARS = 1_000_000;
const MAX_SIGNALS = 100_000;
const ASSET_ID = /^SIM-[A-Z0-9-]{1,31}$/;

function validateBars(bars: readonly OhlcvBar[]): void {
  if (!Array.isArray(bars) || bars.length < 2 || bars.length > MAX_BARS) throw new RangeError(`Backtest bars must contain 2 to ${MAX_BARS} observations`);
  let previous = -1;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (!bar || !Number.isSafeInteger(bar.step) || bar.step < 0 || bar.step <= previous ||
        ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(value => Number.isFinite(value) && Math.abs(value) <= 1e12) ||
        bar.open <= 0 || bar.close <= 0 || bar.low <= 0 || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high) || bar.volume < 0) {
      throw new TypeError(`Invalid backtest OHLCV bar at index ${index}`);
    }
    previous = bar.step;
  }
}

function validateSignals(signals: readonly BacktestSignal[], steps: ReadonlySet<number>): void {
  if (!Array.isArray(signals) || signals.length > MAX_SIGNALS) throw new RangeError(`signals must contain at most ${MAX_SIGNALS} orders`);
  const ids = new Set<string>();
  for (const signal of signals) {
    if (!signal || typeof signal !== "object" || !/^[a-z][a-z0-9-]{0,63}$/.test(signal.orderId) || ids.has(signal.orderId) ||
        !steps.has(signal.step) || (signal.side !== "buy" && signal.side !== "sell") || !Number.isSafeInteger(signal.quantity) || signal.quantity < 1 || signal.quantity > 1_000_000) {
      throw new TypeError("Invalid or duplicate backtest signal");
    }
    ids.add(signal.orderId);
  }
}

/**
 * Replay close-generated signals against the next observed bar's open, then mark holdings at that
 * bar's close. Sparse ordinal steps are allowed: eligibility means the next row, not step + 1.
 */
export function runEventDrivenBacktest(config: BacktestConfig): EventDrivenBacktestResult {
  validateBars(config.bars);
  if (!Number.isFinite(config.initialCash) || config.initialCash <= 0 || config.initialCash > 1e15) throw new RangeError("initialCash must be finite and positive synthetic cash");
  const assetId = config.assetId ?? "SIM-ALPHA";
  if (!ASSET_ID.test(assetId)) throw new TypeError("Backtest assetId must use the SIM- prefix");
  const steps = new Set(config.bars.map(bar => bar.step));
  validateSignals(config.signals, steps);
  const byStep = new Map<number, BacktestSignal[]>();
  for (const signal of config.signals) {
    const list = byStep.get(signal.step) ?? [];
    list.push(signal);
    byStep.set(signal.step, list);
  }
  const broker = new FakePaperBroker({ initialCash: config.initialCash, feeRate: config.feeRate, slippageBps: config.slippageBps });
  const events: BacktestEvent[] = [];
  const equityCurve: BacktestEquityPoint[] = [];
  const receipts: PaperOrderReceipt[] = [];
  let pending: BacktestSignal[] = [];

  for (let index = 0; index < config.bars.length; index += 1) {
    const bar = config.bars[index]!;
    events.push(Object.freeze({ kind: "bar.open", step: bar.step, price: bar.open }));
    for (const signal of pending) {
      events.push(Object.freeze({ kind: "order.accepted", step: bar.step, orderId: signal.orderId }));
      const receipt = broker.submitAtOpen({ orderId: signal.orderId, assetId, side: signal.side, quantity: signal.quantity, submittedStep: signal.step }, bar.open, bar.step);
      receipts.push(receipt);
      if (receipt.status === "rejected") {
        const event = broker.snapshot().events.at(-1)!;
        events.push(Object.freeze({ kind: "order.rejected", step: bar.step, orderId: signal.orderId, reason: event.reason ?? "insufficient-cash" }));
      } else {
        const fill = receipt.status === "filled" ? "order.filled" as const : "order.partial-fill" as const;
        events.push(Object.freeze({ kind: fill, step: bar.step, orderId: signal.orderId, quantity: receipt.filledQuantity,
          price: receipt.fillPrice!, fee: receipt.fee!, cashAfter: receipt.cashAfter, positionAfter: receipt.positionAfter }));
      }
    }
    pending = [];
    events.push(Object.freeze({ kind: "bar.close", step: bar.step, price: bar.close }));
    const ledger = broker.snapshot();
    const positionQuantity = ledger.positions[assetId] ?? 0;
    const equity = ledger.cash + positionQuantity * bar.close;
    if (!Number.isFinite(equity) || equity <= 0) throw new RangeError(`Backtest equity is not positive at step ${bar.step}`);
    const point = Object.freeze({ step: bar.step, cash: ledger.cash, positionQuantity, close: bar.close, equity });
    equityCurve.push(point);
    events.push(Object.freeze({ kind: "bar.marked", step: bar.step, close: bar.close, cash: ledger.cash, positionQuantity, equity }));
    const signalsAtClose = byStep.get(bar.step) ?? [];
    for (const signal of signalsAtClose) {
      const next = config.bars[index + 1];
      events.push(Object.freeze({ kind: "order.submitted", step: signal.step, orderId: signal.orderId, side: signal.side,
        quantity: signal.quantity, ...(next ? { eligibleFromStep: next.step } : {}) }));
      pending.push(signal);
    }
  }
  for (const signal of pending) events.push(Object.freeze({ kind: "order.expired", step: signal.step, orderId: signal.orderId, reason: "no-next-bar" }));

  const metrics = calculateRiskMetrics(equityCurve.map(point => point.equity));
  const riskGate = evaluateRiskGates(metrics, config.riskGates ?? {});
  const ledger = broker.snapshot();
  return Object.freeze({ provenance: "synthetic-fixture", unit: "synthetic-unit", assetId,
    events: Object.freeze(events), equityCurve: Object.freeze(equityCurve), orders: Object.freeze(receipts), ledger, metrics, riskGate });
}

/** Generate long-only SMA crossover intents at close; fills still occur only on the next observed open. */
export function runSmaCrossoverBacktest(input: {
  readonly bars: readonly OhlcvBar[];
  readonly initialCash: number;
  readonly fastPeriod: number;
  readonly slowPeriod: number;
  readonly quantity?: number;
  readonly feeRate?: number;
  readonly slippageBps?: number;
  readonly assetId?: string;
  readonly riskGates?: OwnerRiskGates;
}): EventDrivenBacktestResult {
  validateBars(input.bars);
  if (!Number.isSafeInteger(input.fastPeriod) || !Number.isSafeInteger(input.slowPeriod) || input.fastPeriod < 1 || input.fastPeriod >= input.slowPeriod) {
    throw new RangeError("fastPeriod must be positive and less than slowPeriod");
  }
  const quantity = input.quantity ?? 1;
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) throw new RangeError("quantity must be an integer from 1 to 1000000");
  const closes = input.bars.map(bar => bar.close);
  const fast = sma(closes, input.fastPeriod);
  const slow = sma(closes, input.slowPeriod);
  const signals: BacktestSignal[] = [];
  for (let index = 1; index < input.bars.length; index += 1) {
    const previousFast = fast[index - 1];
    const previousSlow = slow[index - 1];
    const currentFast = fast[index];
    const currentSlow = slow[index];
    if (previousFast === null || previousFast === undefined || previousSlow === null || previousSlow === undefined ||
        currentFast === null || currentFast === undefined || currentSlow === null || currentSlow === undefined) continue;
    const previousDifference = previousFast - previousSlow;
    const currentDifference = currentFast - currentSlow;
    const side = previousDifference <= 0 && currentDifference > 0 ? "buy" : previousDifference >= 0 && currentDifference < 0 ? "sell" : undefined;
    if (side) signals.push({ orderId: `sim-cross-${String(signals.length + 1).padStart(4, "0")}`, step: input.bars[index]!.step, side, quantity });
  }
  return runEventDrivenBacktest({ ...input, signals });
}
