// Copyright (c) the project owner

import { expect, it } from "vitest";
import { getFinanceFixture, runSmaCrossoverBacktest } from "@open-instinct/finance-fixtures";
import { createCatalog, MockCatalogTransport, PLACEHOLDER_BEARER, toConsoleFinanceSummary, type ConsoleSnapshot } from "../src/index.js";

it("projects a synthetic backtest to a bounded console view and serves it through the fixture snapshot", () => {
  const fixture = getFinanceFixture("ohlcv-trend-pullback");
  if (!fixture || fixture.kind !== "ohlcv") throw new Error("Expected the built-in OHLCV fixture");
  const result = runSmaCrossoverBacktest({ bars: fixture.bars, initialCash: 1_000, fastPeriod: 2, slowPeriod: 4 });
  const finance = toConsoleFinanceSummary(fixture.id, result);
  expect(finance).toMatchObject({ provenance: "synthetic-fixture", unit: "synthetic-unit", fixtureId: fixture.id, backtestStatus: "completed",
    finalCash: expect.any(Number), finalEquity: expect.any(Number), maxDrawdown: expect.any(Number), riskGatesPassed: expect.any(Boolean) });
  expect(Object.keys(finance).sort()).toEqual(["backtestStatus", "finalCash", "finalEquity", "fixtureId", "historicalCVaR", "historicalVaR", "maxDrawdown", "positions", "provenance", "riskGatesPassed", "sharpe", "sortino", "unit"].sort());
  expect(Object.isFrozen(finance)).toBe(true);
  expect(Object.isFrozen(finance.positions)).toBe(true);

  const empty = { chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [] };
  const snapshot: ConsoleSnapshot = { ...empty, finance };
  const transport = new MockCatalogTransport(createCatalog([], PLACEHOLDER_BEARER, { snapshot: () => snapshot }));
  const response = transport.request({ method: "GET", path: "/console/state", authorization: `Bearer ${PLACEHOLDER_BEARER}` });
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ finance: { provenance: "synthetic-fixture", unit: "synthetic-unit", fixtureId: fixture.id } });
});

it("rejects non-OHLCV fixture IDs and non-synthetic positions from projection", () => {
  const fixture = getFinanceFixture("ohlcv-trend-pullback");
  if (!fixture || fixture.kind !== "ohlcv") throw new Error("Expected the built-in OHLCV fixture");
  const result = runSmaCrossoverBacktest({ bars: fixture.bars, initialCash: 1_000, fastPeriod: 2, slowPeriod: 4 });
  expect(() => toConsoleFinanceSummary("execution-next-step-partial-fill", result)).toThrow(/synthetic finance backtest result/);
  const unsafe = { ...result, ledger: { ...result.ledger, positions: { "REAL-ABC": 1 } } } as typeof result;
  expect(() => toConsoleFinanceSummary(fixture.id, unsafe)).toThrow(/synthetic finance position/);
});
