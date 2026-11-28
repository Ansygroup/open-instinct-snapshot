// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  OwnerRiskGateStore,
  PaperOnlyOrderAdapter,
  atr,
  bollingerBands,
  calculateRiskMetrics,
  ema,
  evaluateRiskGates,
  executeFinanceFixtureTool,
  getFinanceFixture,
  macd,
  readLoopbackMarketData,
  rsi,
  runEventDrivenBacktest,
  runSmaCrossoverBacktest,
  sma,
  startLoopbackMarketDataServer,
  walkForwardWindows,
} from "../src/index.js";
import type { OhlcvBar } from "../src/index.js";

const barsFromCloses = (closes: readonly number[], steps = closes.map((_, index) => index)): OhlcvBar[] => closes.map((close, index) => ({
  step: steps[index]!, open: close, high: close + 0.5, low: close - 0.5, close, volume: 10,
}));

describe("offline synthetic finance helpers", () => {
  it("calculates indicator series with documented warm-up and seed conventions", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(ema([2, 4, 6, 8], 3)).toEqual([null, null, 4, 6]);
    expect(rsi([10, 11, 10, 12], 2)).toEqual([null, null, 50, 83.33333333333333]);
    const result = macd([1, 2, 3, 4, 5, 6], 2, 3, 2);
    expect(result.macdLine.slice(0, 2)).toEqual([null, null]);
    expect(result.signalLine.slice(0, 3)).toEqual([null, null, null]);
    expect(result.histogram.at(-1)).not.toBeNull();
    expect(() => macd([1, 2], 3, 2, 1)).toThrow(/fastPeriod/);
  });

  it("uses Wilder ATR and population Bollinger bands with bounded inputs", () => {
    const bars: OhlcvBar[] = [
      { step: 0, open: 10, high: 12, low: 8, close: 10, volume: 1 },
      { step: 1, open: 12, high: 14, low: 11, close: 12, volume: 1 },
      { step: 2, open: 12, high: 13, low: 10, close: 11, volume: 1 },
    ];
    expect(atr(bars, 2)).toEqual([null, 4, 3.5]);
    const bands = bollingerBands([1, 2, 3], 3);
    expect(bands.middle).toEqual([null, null, 2]);
    expect(bands.upper[2]).toBeCloseTo(3.632993161855452, 12);
    expect(bands.lower[2]).toBeCloseTo(0.367006838144548, 12);
    expect(bands.bandwidth[2]).toBeCloseTo(1.632993161855452, 12);
    expect(() => sma([1, Number.NaN], 2)).toThrow(/finite/);
  });

  it("computes per-step risk metrics and returns explicit threshold failures", () => {
    const metrics = calculateRiskMetrics([100, 110, 99, 108.9], 0.5);
    expect(metrics.observationCount).toBe(3);
    expect(metrics.maxDrawdown).toBeCloseTo(0.1, 12);
    expect(metrics.historicalVaR).toBe(0);
    expect(metrics.historicalCVaR).toBeCloseTo(0.05, 12);
    expect(metrics.confidenceLevel).toBe(0.5);
    const result = evaluateRiskGates(metrics, { maxDrawdown: 0.05, maxHistoricalCVaR: 0.01, minSharpe: 100 });
    expect(result.passed).toBe(false);
    expect(result.failures.map(failure => failure.gate)).toEqual(["maxDrawdown", "minSharpe", "maxHistoricalCVaR"]);
    expect(() => calculateRiskMetrics([100])).toThrow(/2 to/);
  });

  it("requires its injected owner boundary before changing risk-gate settings", () => {
    const calls: string[] = [];
    const store = new OwnerRiskGateStore({ assertOwner(action) { calls.push(action); } });
    expect(store.set({ maxDrawdown: 0.2 })).toEqual({ maxDrawdown: 0.2 });
    expect(store.snapshot()).toEqual({ maxDrawdown: 0.2 });
    expect(calls).toEqual(["finance.risk-gates.set"]);
    expect(() => store.set({ maxDrawdown: 2 })).toThrow(/finite fraction/);
    expect(() => store.set({ unexpected: true })).toThrow(/Unknown risk gate/);
  });

  it("creates rolling and expanding walk-forward windows without shuffling", () => {
    const series = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    const rolling = walkForwardWindows(series, { trainSize: 4, testSize: 2, stepSize: 2 });
    expect(rolling.map(window => [window.trainStart, window.trainEnd, window.testStart, window.testEnd])).toEqual([[0, 4, 4, 6], [2, 6, 6, 8], [4, 8, 8, 10]]);
    expect(rolling[0]?.train).toEqual(["a", "b", "c", "d"]);
    expect(rolling[0]?.test).toEqual(["e", "f"]);
    const expanding = walkForwardWindows(series, { trainSize: 4, testSize: 2, stepSize: 2, expanding: true });
    expect(expanding.map(window => window.trainStart)).toEqual([0, 0, 0]);
    expect(() => walkForwardWindows([1, 2, 3], { trainSize: 2, testSize: 2 })).toThrow(/too short/);
  });

  it("keeps paper fills long-only, idempotent, fee-aware, and in memory", () => {
    const broker = new PaperOnlyOrderAdapter({ initialCash: 1_000, feeRate: 0.01, slippageBps: 100 });
    const buy = { orderId: "paper-buy", assetId: "SIM-ALPHA", side: "buy" as const, quantity: 3, submittedStep: 0 };
    const receipt = broker.submitAtOpen(buy, 100, 1);
    expect(receipt).toMatchObject({ status: "filled", filledQuantity: 3, fillPrice: 101, fee: 3.03, cashAfter: 693.97, positionAfter: 3, paperOnly: true });
    expect(broker.submitAtOpen(buy, 100, 1)).toBe(receipt);
    const sell = broker.submitAtOpen({ orderId: "paper-sell", assetId: "SIM-ALPHA", side: "sell", quantity: 10, submittedStep: 1 }, 100, 2);
    expect(sell).toMatchObject({ status: "partial", filledQuantity: 3, fillPrice: 99, fee: 2.97, positionAfter: 0 });
    expect(broker.snapshot()).toMatchObject({ mode: "paper-only", cash: 988, positions: {} });
    expect(broker.snapshot().entries.every(entry => entry.provenance === "synthetic-fixture" && entry.paperOnly)).toBe(true);
    expect(() => broker.submitAtOpen({ ...buy, quantity: 2 }, 100, 1)).toThrow(/already used/);
    expect(() => broker.submitAtOpen({ orderId: "paper-invalid", assetId: "SIM-ALPHA", side: "sell", quantity: 1, submittedStep: 2 }, 100, 2))
      .toThrow(/fillStep/);
    const rejected = broker.submitAtOpen({ orderId: "paper-short", assetId: "SIM-ALPHA", side: "sell", quantity: 1, submittedStep: 2 }, 100, 4);
    expect(rejected.status).toBe("rejected");
    expect(() => broker.submitAtOpen({ orderId: "paper-backwards", assetId: "SIM-ALPHA", side: "buy", quantity: 1, submittedStep: 0 }, 100, 3))
      .toThrow(/non-decreasing/);
    const tinyPriceBroker = new PaperOnlyOrderAdapter({ initialCash: 1 });
    expect(() => tinyPriceBroker.submitAtOpen({ orderId: "paper-tiny", assetId: "SIM-ALPHA", side: "buy", quantity: 1, submittedStep: 0 }, 1e-10, 1))
      .toThrow(/supported precision/);
    const emptyBroker = new PaperOnlyOrderAdapter({ initialCash: 0 });
    expect(emptyBroker.submitAtOpen({ orderId: "paper-empty", assetId: "SIM-ALPHA", side: "buy", quantity: 1, submittedStep: 0 }, 1e-8, 1))
      .toMatchObject({ status: "rejected", cashAfter: 0 });
    const boundedBroker = new PaperOnlyOrderAdapter({ initialCash: 200_000 });
    boundedBroker.submitAtOpen({ orderId: "paper-cap-buy", assetId: "SIM-ALPHA", side: "buy", quantity: 1_001, submittedStep: 0 }, 100, 1);
    const beforeOverflow = boundedBroker.snapshot();
    const sellAtExtremePrice = { orderId: "paper-cap-sell", assetId: "SIM-ALPHA", side: "sell" as const, quantity: 1_001, submittedStep: 1 };
    expect(() => boundedBroker.submitAtOpen(sellAtExtremePrice, 1e12, 2)).toThrow(/outside supported bounds/);
    expect(boundedBroker.snapshot()).toEqual(beforeOverflow);
    expect(boundedBroker.submitAtOpen(sellAtExtremePrice, 200, 2)).toMatchObject({ status: "filled", cashAfter: 300_100 });
  });

  it("fills close-generated SMA crossover intents at the next observed open and marks equity at close", () => {
    const result = runSmaCrossoverBacktest({ bars: barsFromCloses([3, 2, 1, 2, 3, 2, 1]), initialCash: 1_000, fastPeriod: 2, slowPeriod: 3, quantity: 2,
      riskGates: { maxDrawdown: 0 } });
    const firstFill = result.events.find(event => event.kind === "order.filled");
    expect(firstFill).toMatchObject({ step: 5, orderId: "sim-cross-0001", price: 2, quantity: 2 });
    expect(result.events).toContainEqual({ kind: "order.submitted", step: 4, orderId: "sim-cross-0001", side: "buy", quantity: 2, eligibleFromStep: 5 });
    expect(result.events).toContainEqual({ kind: "bar.marked", step: 5, close: 2, cash: 996, positionQuantity: 2, equity: 1_000 });
    expect(result.events).toContainEqual({ kind: "order.expired", step: 6, orderId: "sim-cross-0002", reason: "no-next-bar" });
    expect(result.ledger).toMatchObject({ mode: "paper-only", cash: 996, positions: { "SIM-ALPHA": 2 } });
    expect(result.riskGate.passed).toBe(false);
    expect(result.provenance).toBe("synthetic-fixture");
  });

  it("interprets next-row eligibility correctly for sparse ordinal bar steps", () => {
    const result = runEventDrivenBacktest({ bars: barsFromCloses([10, 12, 14], [0, 2, 5]), initialCash: 100,
      signals: [{ orderId: "sparse-buy", step: 2, side: "buy", quantity: 1 }] });
    expect(result.events).toContainEqual({ kind: "order.submitted", step: 2, orderId: "sparse-buy", side: "buy", quantity: 1, eligibleFromStep: 5 });
    expect(result.events).toContainEqual(expect.objectContaining({ kind: "order.filled", step: 5, orderId: "sparse-buy" }));
  });

  it("executes the metadata-backed tools only against built-in fixtures and rejects unknown fields", async () => {
    const fixture = await executeFinanceFixtureTool("finance.market-data.fixture", { fixtureId: "ohlcv-trend-pullback" });
    expect(fixture).toMatchObject({ id: "ohlcv-trend-pullback", provenance: "synthetic-fixture", unit: "synthetic-unit" });
    const backtest = await executeFinanceFixtureTool("finance.backtest.run", { fixtureId: "ohlcv-trend-pullback", initialCash: 1_000, fastPeriod: 2, slowPeriod: 4 });
    expect(backtest).toMatchObject({ fixtureId: "ohlcv-trend-pullback", provenance: "synthetic-fixture", unit: "synthetic-unit", finalCash: expect.any(Number), finalEquity: expect.any(Number) });
    const risk = await executeFinanceFixtureTool("finance.risk.evaluate", { equity: "100,90,95", confidenceLevel: 0.5, maxDrawdown: 0.05 });
    expect(risk).toMatchObject({ passed: false });
    expect((risk as { metrics: { maxDrawdown: number; historicalVaR: number | null } }).metrics.maxDrawdown).toBeCloseTo(0.1, 12);
    expect((risk as { metrics: { maxDrawdown: number; historicalVaR: number | null } }).metrics.historicalVaR).toBeCloseTo(0.1, 12);
    await expect(executeFinanceFixtureTool("finance.market-data.fixture", { fixtureId: "ohlcv-trend-pullback", providerUrl: "https://example.invalid" }))
      .rejects.toThrow(/Unknown finance tool input field/);
    await expect(executeFinanceFixtureTool("finance.market-data.fixture", { fixtureId: "not-a-built-in" })).rejects.toThrow(/Unknown synthetic/);
    await expect(executeFinanceFixtureTool("finance.risk-gates.set", { maxDrawdown: 0.2 })).rejects.toThrow(/owner-authorized/);
    const ownerCalls: string[] = [];
    const store = new OwnerRiskGateStore({ assertOwner(action) { ownerCalls.push(action); } });
    const updated = await executeFinanceFixtureTool("finance.risk-gates.set", { maxDrawdown: 0.2 }, { riskGateStore: store });
    expect(updated).toEqual({ maxDrawdown: 0.2 });
    expect(ownerCalls).toEqual(["finance.risk-gates.set"]);
  });

  it("serves only built-in synthetic fixtures over exact IPv4 loopback and refuses other origins before fetch", async () => {
    const server = await startLoopbackMarketDataServer();
    try {
      const fixture = await readLoopbackMarketData(server.origin, "ohlcv-sparse-steps");
      expect(fixture).toMatchObject({ id: "ohlcv-sparse-steps", provenance: "synthetic-fixture", timeBasis: "relative-step" });
      expect(fixture.bars.map(bar => bar.step)).toEqual([0, 2, 5]);
      await expect(readLoopbackMarketData(server.origin, "quotes-wide-spread")).rejects.toThrow(/\(404\)/);
    } finally {
      await server.close();
    }

    let called = false;
    await expect(readLoopbackMarketData("http://localhost:1234", "ohlcv-trend-pullback", async () => {
      called = true;
      throw new Error("unexpected request");
    })).rejects.toThrow(/exact http:\/\/127\.0\.0\.1/);
    expect(called).toBe(false);

    const trustedFixture = getFinanceFixture("ohlcv-trend-pullback");
    if (!trustedFixture || trustedFixture.kind !== "ohlcv") throw new Error("Expected the built-in OHLCV fixture");
    await expect(readLoopbackMarketData("http://127.0.0.1:1234", "ohlcv-trend-pullback", async () =>
      Response.json({ ...trustedFixture, leakedField: "must-be-rejected" })))
      .rejects.toThrow(/Invalid loopback fixture response/);
    const oversizedBody = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(1_048_577)); controller.close(); } });
    await expect(readLoopbackMarketData("http://127.0.0.1:1234", "ohlcv-trend-pullback", async () =>
      new Response(oversizedBody, { headers: { "content-type": "application/json" } })))
      .rejects.toThrow(/1 MiB fixture limit/);
  });

  it("keeps fixture lookup immutable and unknown IDs inert", () => {
    expect(getFinanceFixture("ohlcv-trend-pullback")?.kind).toBe("ohlcv");
    expect(getFinanceFixture("not-a-fixture")).toBeUndefined();
  });
});
