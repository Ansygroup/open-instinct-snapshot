// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  FINANCE_FIXTURE_FORMAT,
  FINANCE_FIXTURE_IDS,
  FINANCE_FIXTURE_PROVENANCE,
  FINANCE_FIXTURE_UNIT,
  getFinanceFixture,
  listFinanceFixtures,
} from "../src/index.js";

const ohlcvFixtures = () => listFinanceFixtures("ohlcv");
const quoteFixtures = () => listFinanceFixtures("quotes");
const executionFixtures = () => listFinanceFixtures("execution");
const ledgerFixtures = () => listFinanceFixtures("cash-ledger");

function deeplyFrozen(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  return Object.isFrozen(value) && Object.values(value).every(deeplyFrozen);
}

describe("synthetic finance fixture catalog", () => {
  it("exposes the fixed eight-case catalog, stable IDs, and no unknown data", () => {
    const all = listFinanceFixtures();
    expect(all).toHaveLength(8);
    expect(Object.isFrozen(FINANCE_FIXTURE_IDS)).toBe(true);
    expect(all.map((fixture) => fixture.id)).toEqual(FINANCE_FIXTURE_IDS);
    expect(new Set(all.map((fixture) => fixture.id)).size).toBe(all.length);
    expect(getFinanceFixture("ohlcv-gap-and-fade")).toBe(all[1]);
    expect(getFinanceFixture("not-in-catalog")).toBeUndefined();
    expect(listFinanceFixtures("ohlcv")).toHaveLength(5);
    expect(listFinanceFixtures("quotes")).toHaveLength(1);
    expect(listFinanceFixtures("execution")).toHaveLength(1);
    expect(listFinanceFixtures("cash-ledger")).toHaveLength(1);
  });

  it("labels every row as synthetic, fictional-unit, and relative-step only", () => {
    for (const fixture of listFinanceFixtures()) {
      expect(fixture.format).toBe(FINANCE_FIXTURE_FORMAT);
      expect(fixture.provenance).toBe(FINANCE_FIXTURE_PROVENANCE);
      expect(fixture.unit).toBe(FINANCE_FIXTURE_UNIT);
      expect(fixture.timeBasis).toBe("relative-step");
      expect(fixture.title.length).toBeGreaterThan(0);
      expect(fixture.purpose.length).toBeGreaterThan(0);
      expect(deeplyFrozen(fixture)).toBe(true);
    }
  });

  it.each(ohlcvFixtures())("keeps $id bars finite, well-formed, and strictly step-ordered", (fixture) => {
    expect(fixture.bars.length).toBeGreaterThan(0);
    let previousStep = -1;
    for (const bar of fixture.bars) {
      expect(Number.isSafeInteger(bar.step)).toBe(true);
      expect(bar.step).toBeGreaterThan(previousStep);
      previousStep = bar.step;
      for (const value of [bar.open, bar.high, bar.low, bar.close, bar.volume]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close, bar.low));
      expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close, bar.high));
      expect(bar.volume).toBeGreaterThanOrEqual(0);
    }
  });

  it("includes explicit gap, sparse-step, and zero-volume cases without inventing wall-clock time", () => {
    const gap = getFinanceFixture("ohlcv-gap-and-fade");
    expect(gap?.kind).toBe("ohlcv");
    if (gap?.kind !== "ohlcv") throw new Error("Expected OHLCV fixture");
    expect(gap.bars[1]!.open).toBeGreaterThan(gap.bars[0]!.close);

    const sparse = getFinanceFixture("ohlcv-sparse-steps");
    expect(sparse?.kind).toBe("ohlcv");
    if (sparse?.kind !== "ohlcv") throw new Error("Expected OHLCV fixture");
    expect(sparse.bars.map((bar) => bar.step)).toEqual([0, 2, 5]);

    const stale = getFinanceFixture("ohlcv-stale-zero-volume");
    expect(stale?.kind).toBe("ohlcv");
    if (stale?.kind !== "ohlcv") throw new Error("Expected OHLCV fixture");
    expect(stale.bars.slice(0, 3).map((bar) => bar.volume)).toEqual([0, 0, 0]);
    expect(stale.bars.slice(0, 3).map((bar) => bar.close)).toEqual([50, 50, 50]);
  });

  it("keeps quote rows uncrossed, sizes non-negative, and the wide-spread case deliberate", () => {
    const [fixture] = quoteFixtures();
    expect(fixture).toBeDefined();
    if (!fixture) throw new Error("Expected quote fixture");
    for (const quote of fixture.snapshots) {
      expect(quote.ask).toBeGreaterThanOrEqual(quote.bid);
      expect(quote.bidSize).toBeGreaterThanOrEqual(0);
      expect(quote.askSize).toBeGreaterThanOrEqual(0);
    }
    expect(fixture.snapshots[1]!.ask - fixture.snapshots[1]!.bid).toBe(4);
  });

  it("keeps the recorded execution trace ineligible before its later step and within order quantity", () => {
    const [fixture] = executionFixtures();
    expect(fixture).toBeDefined();
    if (!fixture) throw new Error("Expected execution fixture");
    const [order] = fixture.orders;
    expect(order).toBeDefined();
    if (!order) throw new Error("Expected fixture order");
    expect(order.eligibleFromStep).toBeGreaterThan(order.submittedStep);

    const orderEvents = fixture.events.filter((event) => event.orderId === order.orderId);
    const fillEvents = orderEvents.filter((event) => event.kind === "partial-fill" || event.kind === "filled");
    expect(orderEvents[0]?.kind).toBe("submitted");
    expect(fillEvents.every((event) => event.step >= order.eligibleFromStep)).toBe(true);
    expect(fillEvents.reduce((sum, event) => sum + event.quantity, 0)).toBe(order.quantity);
    expect(fixture.events.map((event) => event.step)).toEqual([0, 1, 1, 2]);
  });

  it("reconciles the fictional ledger's trade deltas and final synthetic cash balance", () => {
    const [fixture] = ledgerFixtures();
    expect(fixture).toBeDefined();
    if (!fixture) throw new Error("Expected cash-ledger fixture");
    let cash = fixture.openingCash;
    for (const entry of fixture.entries) {
      if (entry.kind === "trade") {
        const expectedDelta = entry.side === "buy"
          ? -(entry.quantity * entry.unitPrice + entry.fee)
          : entry.quantity * entry.unitPrice - entry.fee;
        expect(entry.cashDelta).toBe(expectedDelta);
      }
      cash += entry.cashDelta;
    }
    expect(cash).toBe(1383);
  });
});
