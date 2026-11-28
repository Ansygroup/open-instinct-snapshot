// Copyright (c) the project owner
// Data-only finance tool façade; every market-data path is synthetic and/or exact IPv4 loopback.

import { getFinanceFixture } from "./fixtures.js";
import { atr, bollingerBands, ema, macd, rsi, sma } from "./indicators.js";
import { readLoopbackMarketData } from "./loopback-market-data.js";
import { PaperOnlyOrderAdapter, type PaperOrderRequest } from "./paper-broker.js";
import { evaluateRiskGates, calculateRiskMetrics, OwnerRiskGateStore, type OwnerRiskGates } from "./risk.js";
import { runSmaCrossoverBacktest } from "./backtest.js";
import { walkForwardWindows } from "./walk-forward.js";
import type { OhlcvFixture } from "./types.js";

export const FINANCE_FIXTURE_TOOL_IDS = Object.freeze([
  "finance.indicator.calculate",
  "finance.backtest.run",
  "finance.risk.evaluate",
  "finance.risk-gates.set",
  "finance.walk-forward.split",
  "finance.market-data.fixture",
  "finance.market-data.loopback",
  "finance.paper-order.submit",
] as const);
export type FinanceFixtureToolId = (typeof FINANCE_FIXTURE_TOOL_IDS)[number];
const RISK_GATE_FIELDS = ["maxDrawdown", "minSharpe", "minSortino", "maxHistoricalVaR", "maxHistoricalCVaR", "confidenceLevel"] as const;
const BACKTEST_FIELDS = ["fixtureId", "initialCash", "fastPeriod", "slowPeriod", "quantity", "feeRate", "slippageBps", "assetId", ...RISK_GATE_FIELDS] as const;

export interface FinanceToolPorts {
  /** Optional per-session paper ledger; if omitted, an isolated ledger is created for this call. */
  readonly paperOrders?: PaperOnlyOrderAdapter;
  /** This store performs its own injected owner-policy check when thresholds are changed. */
  readonly riskGateStore?: OwnerRiskGateStore;
  readonly loopbackFetch?: typeof fetch;
}

function inputRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Finance tool input must be a plain object");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Finance tool input must be a plain object");
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length > 32) throw new RangeError("Finance tool input has too many fields");
  return record;
}
function onlyFields(input: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw new TypeError(`Unknown finance tool input field '${key}'`);
}
function requiredText(value: unknown, name: string, max = 200): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(`Invalid ${name}`);
  return value.trim();
}
function finiteNumber(value: unknown, name: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new RangeError(`Invalid ${name}`);
  return value;
}
function integer(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new RangeError(`Invalid ${name}`);
  return Number(value);
}
function bool(value: unknown, name: string, defaultValue = false): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") throw new TypeError(`Invalid ${name}`);
  return value;
}
function ohlcvFixture(id: unknown): OhlcvFixture {
  const fixture = getFinanceFixture(requiredText(id, "fixtureId", 64));
  if (!fixture || fixture.kind !== "ohlcv") throw new Error("Unknown synthetic OHLCV fixture");
  return fixture;
}
function riskGateInput(input: Record<string, unknown>): OwnerRiskGates {
  const result: Record<string, unknown> = {};
  for (const key of RISK_GATE_FIELDS) if (input[key] !== undefined) result[key] = input[key];
  return result as OwnerRiskGates;
}

function calculateIndicator(input: Record<string, unknown>) {
  const fixture = ohlcvFixture(input.fixtureId);
  const indicator = requiredText(input.indicator, "indicator", 20);
  const period = integer(input.period ?? 3, "period", 1, 1_000_000);
  const closes = fixture.bars.map(bar => bar.close);
  let values: unknown;
  switch (indicator) {
    case "sma": values = sma(closes, period); break;
    case "ema": values = ema(closes, period); break;
    case "rsi": values = rsi(closes, period); break;
    case "macd": {
      const fastPeriod = integer(input.fastPeriod ?? 2, "fastPeriod", 1, 1_000_000);
      const slowPeriod = integer(input.slowPeriod ?? 3, "slowPeriod", 2, 1_000_000);
      const signalPeriod = integer(input.signalPeriod ?? 2, "signalPeriod", 1, 1_000_000);
      values = macd(closes, fastPeriod, slowPeriod, signalPeriod);
      break;
    }
    case "atr": values = atr(fixture.bars, period); break;
    case "bollinger": {
      const deviations = finiteNumber(input.standardDeviations ?? 2, "standardDeviations", 0.000001, 10);
      values = bollingerBands(closes, period, deviations);
      break;
    }
    default: throw new TypeError("Unsupported indicator; use sma, ema, rsi, macd, atr, or bollinger");
  }
  return Object.freeze({ fixtureId: fixture.id, indicator, steps: Object.freeze(fixture.bars.map(bar => bar.step)), values, provenance: fixture.provenance, unit: fixture.unit });
}

function evaluateRisk(input: Record<string, unknown>) {
  const series = requiredText(input.equity, "equity", 2_048).split(",").map((part, index) => {
    const value = Number(part.trim());
    if (!Number.isFinite(value) || value <= 0) throw new TypeError(`Invalid equity observation ${index + 1}`);
    return value;
  });
  if (series.length > 10_000) throw new RangeError("At most 10000 equity observations are allowed");
  const gates = riskGateInput(input);
  const confidenceLevel = finiteNumber(input.confidenceLevel ?? 0.95, "confidenceLevel", 0.5, 0.999999);
  const metrics = calculateRiskMetrics(series, confidenceLevel);
  return evaluateRiskGates(metrics, gates);
}

/** Execute a finance tool by its data-only catalog ID. Runtime authorization is the host's responsibility. */
export async function executeFinanceFixtureTool(id: FinanceFixtureToolId, rawInput: unknown, ports: FinanceToolPorts = {}): Promise<unknown> {
  if (!(FINANCE_FIXTURE_TOOL_IDS as readonly string[]).includes(id)) throw new TypeError("Unknown finance fixture tool ID");
  const input = inputRecord(rawInput);
  switch (id) {
    case "finance.indicator.calculate":
      onlyFields(input, ["fixtureId", "indicator", "period", "fastPeriod", "slowPeriod", "signalPeriod", "standardDeviations"]);
      return calculateIndicator(input);
    case "finance.backtest.run": {
      onlyFields(input, BACKTEST_FIELDS);
      const fixture = ohlcvFixture(input.fixtureId);
      const result = runSmaCrossoverBacktest({
        bars: fixture.bars,
        initialCash: finiteNumber(input.initialCash, "initialCash", 0.00000001, 1e15),
        fastPeriod: integer(input.fastPeriod, "fastPeriod", 1, 999_999),
        slowPeriod: integer(input.slowPeriod, "slowPeriod", 2, 1_000_000),
        quantity: integer(input.quantity ?? 1, "quantity", 1, 1_000_000),
        feeRate: finiteNumber(input.feeRate ?? 0, "feeRate", 0, 0.1),
        slippageBps: finiteNumber(input.slippageBps ?? 0, "slippageBps", 0, 1_000),
        ...(input.assetId === undefined ? {} : { assetId: requiredText(input.assetId, "assetId", 40) }),
        riskGates: ports.riskGateStore?.snapshot() ?? riskGateInput(input),
      });
      return Object.freeze({ fixtureId: fixture.id, provenance: fixture.provenance, unit: fixture.unit, assetId: result.assetId,
        finalCash: result.ledger.cash, finalPosition: result.ledger.positions[result.assetId] ?? 0,
        finalEquity: result.equityCurve.at(-1)!.equity, orderCount: result.orders.length,
        fills: result.orders.filter(order => order.filledQuantity > 0).length, metrics: result.metrics, riskGate: result.riskGate });
    }
    case "finance.risk.evaluate":
      onlyFields(input, ["equity", ...RISK_GATE_FIELDS]);
      return evaluateRisk(input);
    case "finance.risk-gates.set": {
      onlyFields(input, RISK_GATE_FIELDS);
      if (!ports.riskGateStore) throw new Error("An owner-authorized risk gate store is required");
      const gates = riskGateInput(input);
      if (!Object.keys(gates).length) throw new TypeError("At least one risk gate must be supplied");
      // The store delegates authorization to its injected, host-owned policy boundary.
      return ports.riskGateStore.set(gates);
    }
    case "finance.walk-forward.split": {
      onlyFields(input, ["fixtureId", "trainSize", "testSize", "stepSize", "expanding"]);
      const fixture = ohlcvFixture(input.fixtureId);
      const windows = walkForwardWindows(fixture.bars, {
        trainSize: integer(input.trainSize, "trainSize", 1, fixture.bars.length),
        testSize: integer(input.testSize, "testSize", 1, fixture.bars.length),
        ...(input.stepSize === undefined ? {} : { stepSize: integer(input.stepSize, "stepSize", 1, fixture.bars.length) }),
        expanding: bool(input.expanding, "expanding"),
      });
      return Object.freeze({ fixtureId: fixture.id, windows: Object.freeze(windows.map(window => Object.freeze({ index: window.index,
        trainStart: window.trainStart, trainEnd: window.trainEnd, testStart: window.testStart, testEnd: window.testEnd,
        trainSteps: Object.freeze(window.train.map(bar => bar.step)), testSteps: Object.freeze(window.test.map(bar => bar.step)) }))), provenance: fixture.provenance });
    }
    case "finance.market-data.fixture": {
      onlyFields(input, ["fixtureId"]);
      const fixture = ohlcvFixture(input.fixtureId);
      return structuredClone(fixture);
    }
    case "finance.market-data.loopback": {
      onlyFields(input, ["fixtureId", "origin"]);
      const fixtureId = requiredText(input.fixtureId, "fixtureId", 64);
      const origin = requiredText(input.origin, "origin", 128);
      return readLoopbackMarketData(origin, fixtureId, ports.loopbackFetch ?? globalThis.fetch.bind(globalThis));
    }
    case "finance.paper-order.submit": {
      onlyFields(input, ["initialCash", "orderId", "assetId", "side", "quantity", "submittedStep", "fillStep", "openPrice", "feeRate", "slippageBps"]);
      const initialCash = finiteNumber(input.initialCash, "initialCash", 0, 1e15);
      const feeRate = finiteNumber(input.feeRate ?? 0, "feeRate", 0, 0.1);
      const slippageBps = finiteNumber(input.slippageBps ?? 0, "slippageBps", 0, 1_000);
      const adapter = ports.paperOrders ?? new PaperOnlyOrderAdapter({ initialCash, feeRate, slippageBps });
      const order: PaperOrderRequest = {
        orderId: requiredText(input.orderId, "orderId", 64),
        assetId: requiredText(input.assetId, "assetId", 40),
        side: input.side === "buy" || input.side === "sell" ? input.side : (() => { throw new TypeError("Invalid side"); })(),
        quantity: integer(input.quantity, "quantity", 1, 1_000_000),
        submittedStep: integer(input.submittedStep, "submittedStep", 0, Number.MAX_SAFE_INTEGER - 1),
      };
      const receipt = adapter.submitAtOpen(order, finiteNumber(input.openPrice, "openPrice", 0.00000001, 1e12), integer(input.fillStep, "fillStep", 1, Number.MAX_SAFE_INTEGER));
      return Object.freeze({ receipt, ledger: adapter.snapshot() });
    }
  }
}
