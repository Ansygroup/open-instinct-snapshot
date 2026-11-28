// Copyright (c) the project owner

import {
  FINANCE_FIXTURE_FORMAT,
  FINANCE_FIXTURE_IDS,
  FINANCE_FIXTURE_PROVENANCE,
  FINANCE_FIXTURE_UNIT,
  type FinanceFixture,
  type FinanceFixtureKind,
} from "./types.js";

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const builtIns = deepFreeze([
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ohlcv-trend-pullback",
    kind: "ohlcv",
    title: "Gradual rise with a pullback",
    purpose: "Exercise time-series consumers across a quiet rise and a small reversal.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    seriesId: "SIM-ALPHA",
    bars: [
      { step: 0, open: 100, high: 101, low: 99.5, close: 100.5, volume: 10 },
      { step: 1, open: 100.5, high: 102, low: 100, close: 101.7, volume: 12 },
      { step: 2, open: 101.7, high: 103, low: 101.2, close: 102.6, volume: 13 },
      { step: 3, open: 102.6, high: 104, low: 102, close: 103.5, volume: 16 },
      { step: 4, open: 103.5, high: 103.8, low: 101.9, close: 102.4, volume: 19 },
      { step: 5, open: 102.4, high: 104.5, low: 102.2, close: 104.1, volume: 22 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ohlcv-gap-and-fade",
    kind: "ohlcv",
    title: "Gap up followed by a fade",
    purpose: "Exercise consumers that distinguish the prior close from a later opening price.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    seriesId: "SIM-BETA",
    bars: [
      { step: 0, open: 99, high: 101, low: 98, close: 100, volume: 10 },
      { step: 1, open: 109, high: 112, low: 108, close: 111, volume: 15 },
      { step: 2, open: 111, high: 112, low: 106, close: 107, volume: 18 },
      { step: 3, open: 106, high: 108, low: 99, close: 100, volume: 30 },
      { step: 4, open: 100, high: 102, low: 98, close: 101, volume: 25 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ohlcv-volatility-burst",
    kind: "ohlcv",
    title: "Quiet steps then a volatility burst",
    purpose: "Exercise range/volume consumers around a synthetic regime change.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    seriesId: "SIM-ALPHA",
    bars: [
      { step: 0, open: 20, high: 20.5, low: 19.5, close: 20, volume: 20 },
      { step: 1, open: 20, high: 20.4, low: 19.8, close: 20.1, volume: 19 },
      { step: 2, open: 20.1, high: 22, low: 20, close: 21.7, volume: 50 },
      { step: 3, open: 21.7, high: 21.9, low: 18.7, close: 19, volume: 80 },
      { step: 4, open: 19, high: 21.2, low: 18.8, close: 20.8, volume: 75 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ohlcv-stale-zero-volume",
    kind: "ohlcv",
    title: "Repeated prices with zero volume",
    purpose: "Exercise staleness handling without replacing absent activity with invented volume.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    seriesId: "SIM-BETA",
    bars: [
      { step: 0, open: 50, high: 50, low: 50, close: 50, volume: 0 },
      { step: 1, open: 50, high: 50, low: 50, close: 50, volume: 0 },
      { step: 2, open: 50, high: 50, low: 50, close: 50, volume: 0 },
      { step: 3, open: 50, high: 50.5, low: 49.8, close: 50.2, volume: 10 },
      { step: 4, open: 50.2, high: 50.3, low: 50.1, close: 50.2, volume: 5 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ohlcv-sparse-steps",
    kind: "ohlcv",
    title: "Sparse, increasing observations",
    purpose: "Exercise consumers that must not assume every ordinal step is present.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    seriesId: "SIM-ALPHA",
    bars: [
      { step: 0, open: 10, high: 10.4, low: 9.8, close: 10.2, volume: 3 },
      { step: 2, open: 10.2, high: 10.7, low: 10, close: 10.5, volume: 4 },
      { step: 5, open: 10.5, high: 10.6, low: 10.1, close: 10.3, volume: 2 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "quotes-wide-spread",
    kind: "quotes",
    title: "Uncrossed quotes with a wide-spread case",
    purpose: "Exercise bid/ask and displayed-size handling, including an intentionally wide synthetic spread.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    bookId: "SIM-BOOK",
    snapshots: [
      { step: 0, bid: 100, ask: 100.1, bidSize: 4, askSize: 3 },
      { step: 1, bid: 98, ask: 102, bidSize: 1, askSize: 2 },
      { step: 2, bid: 100.2, ask: 100.4, bidSize: 2, askSize: 6 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "execution-next-step-partial-fill",
    kind: "execution",
    title: "Later-eligible order with two recorded fills",
    purpose: "Exercise event consumers that distinguish submission from later eligibility and partial fills.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    orders: [
      { orderId: "sim-order-1", side: "buy", orderType: "limit", quantity: 5, submittedStep: 0, eligibleFromStep: 1, limitPrice: 101 },
    ],
    events: [
      { step: 0, orderId: "sim-order-1", kind: "submitted" },
      { step: 1, orderId: "sim-order-1", kind: "accepted" },
      { step: 1, orderId: "sim-order-1", kind: "partial-fill", quantity: 2, price: 100.8 },
      { step: 2, orderId: "sim-order-1", kind: "filled", quantity: 3, price: 101 },
    ],
  },
  {
    format: FINANCE_FIXTURE_FORMAT,
    id: "ledger-fees-and-cashflows",
    kind: "cash-ledger",
    title: "Cash movements with explicit trade fees",
    purpose: "Exercise cash-ledger consumers without a real account, currency, or transaction history.",
    provenance: FINANCE_FIXTURE_PROVENANCE,
    unit: FINANCE_FIXTURE_UNIT,
    timeBasis: "relative-step",
    openingCash: 1000,
    entries: [
      { step: 0, kind: "deposit", cashDelta: 500 },
      { step: 1, kind: "trade", side: "buy", assetId: "SIM-ALPHA", quantity: 2, unitPrice: 100, fee: 1, cashDelta: -201 },
      { step: 2, kind: "trade", side: "sell", assetId: "SIM-ALPHA", quantity: 1, unitPrice: 110, fee: 1, cashDelta: 109 },
      { step: 3, kind: "withdrawal", cashDelta: -25 },
    ],
  },
] satisfies readonly FinanceFixture[]);

const ids = new Set<string>();
for (const fixture of builtIns) {
  if (ids.has(fixture.id)) throw new Error(`Duplicate built-in finance fixture '${fixture.id}'`);
  ids.add(fixture.id);
}
if (builtIns.length !== FINANCE_FIXTURE_IDS.length || FINANCE_FIXTURE_IDS.some((id) => !ids.has(id))) {
  throw new Error("Built-in finance fixture IDs do not match the public catalog");
}

const byId = new Map<string, FinanceFixture>(builtIns.map((fixture) => [fixture.id, fixture]));

/** Lists immutable, local-only synthetic fixture records in stable catalog order. */
export function listFinanceFixtures(): readonly FinanceFixture[];
export function listFinanceFixtures<K extends FinanceFixtureKind>(kind: K): readonly Extract<FinanceFixture, { readonly kind: K }>[];
export function listFinanceFixtures(kind?: FinanceFixtureKind): readonly FinanceFixture[] {
  if (kind === undefined) return builtIns;
  return Object.freeze(builtIns.filter((fixture) => fixture.kind === kind));
}

/** Returns one immutable built-in fixture, or `undefined` when the ID is not in this package. */
export function getFinanceFixture(id: string): FinanceFixture | undefined {
  return byId.get(id);
}
