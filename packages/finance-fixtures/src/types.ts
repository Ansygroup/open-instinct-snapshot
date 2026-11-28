// Copyright (c) the project owner

export const FINANCE_FIXTURE_FORMAT = "oi-finance-fixture-v1" as const;
export const FINANCE_FIXTURE_PROVENANCE = "synthetic-fixture" as const;
export const FINANCE_FIXTURE_UNIT = "synthetic-unit" as const;

export const FINANCE_FIXTURE_IDS = Object.freeze([
  "ohlcv-trend-pullback",
  "ohlcv-gap-and-fade",
  "ohlcv-volatility-burst",
  "ohlcv-stale-zero-volume",
  "ohlcv-sparse-steps",
  "quotes-wide-spread",
  "execution-next-step-partial-fill",
  "ledger-fees-and-cashflows",
] as const);

export type FinanceFixtureId = (typeof FINANCE_FIXTURE_IDS)[number];
export type FinanceFixtureKind = "ohlcv" | "quotes" | "execution" | "cash-ledger";

export interface FinanceFixtureBase {
  readonly format: typeof FINANCE_FIXTURE_FORMAT;
  readonly id: FinanceFixtureId;
  readonly kind: FinanceFixtureKind;
  readonly title: string;
  readonly purpose: string;
  readonly provenance: typeof FINANCE_FIXTURE_PROVENANCE;
  readonly unit: typeof FINANCE_FIXTURE_UNIT;
  /** `step` is an ordinal in a fictional sequence, not a date or wall-clock timestamp. */
  readonly timeBasis: "relative-step";
}

export interface OhlcvBar {
  readonly step: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export interface OhlcvFixture extends FinanceFixtureBase {
  readonly kind: "ohlcv";
  /** A deliberately fictional identifier; it does not name a listed instrument. */
  readonly seriesId: "SIM-ALPHA" | "SIM-BETA";
  readonly bars: readonly OhlcvBar[];
}

export interface QuoteSnapshot {
  readonly step: number;
  readonly bid: number;
  readonly ask: number;
  readonly bidSize: number;
  readonly askSize: number;
}

export interface QuoteFixture extends FinanceFixtureBase {
  readonly kind: "quotes";
  readonly bookId: "SIM-BOOK";
  readonly snapshots: readonly QuoteSnapshot[];
}

export interface FixtureOrder {
  readonly orderId: string;
  readonly side: "buy" | "sell";
  readonly orderType: "limit";
  readonly quantity: number;
  readonly submittedStep: number;
  readonly eligibleFromStep: number;
  readonly limitPrice: number;
}

export type FixtureExecutionEvent =
  | { readonly step: number; readonly orderId: string; readonly kind: "submitted" | "accepted" | "cancelled" }
  | { readonly step: number; readonly orderId: string; readonly kind: "partial-fill" | "filled"; readonly quantity: number; readonly price: number };

export interface ExecutionFixture extends FinanceFixtureBase {
  readonly kind: "execution";
  readonly orders: readonly FixtureOrder[];
  /** Recorded synthetic events only. This package does not simulate or route orders. */
  readonly events: readonly FixtureExecutionEvent[];
}

export type CashLedgerEntry =
  | { readonly step: number; readonly kind: "deposit" | "withdrawal"; readonly cashDelta: number }
  | {
      readonly step: number;
      readonly kind: "trade";
      readonly side: "buy" | "sell";
      readonly assetId: "SIM-ALPHA" | "SIM-BETA";
      readonly quantity: number;
      readonly unitPrice: number;
      readonly fee: number;
      readonly cashDelta: number;
    };

export interface CashLedgerFixture extends FinanceFixtureBase {
  readonly kind: "cash-ledger";
  readonly openingCash: number;
  readonly entries: readonly CashLedgerEntry[];
}

export type FinanceFixture = OhlcvFixture | QuoteFixture | ExecutionFixture | CashLedgerFixture;
