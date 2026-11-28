// Copyright (c) the project owner

export { getFinanceFixture, listFinanceFixtures } from "./fixtures.js";
export {
  FINANCE_FIXTURE_FORMAT,
  FINANCE_FIXTURE_IDS,
  FINANCE_FIXTURE_PROVENANCE,
  FINANCE_FIXTURE_UNIT,
} from "./types.js";
export type {
  CashLedgerEntry,
  CashLedgerFixture,
  ExecutionFixture,
  FinanceFixture,
  FinanceFixtureBase,
  FinanceFixtureId,
  FinanceFixtureKind,
  FixtureExecutionEvent,
  FixtureOrder,
  OhlcvBar,
  OhlcvFixture,
  QuoteFixture,
  QuoteSnapshot,
} from "./types.js";

export {
  atr,
  bollingerBands,
  ema,
  macd,
  MAX_INDICATOR_POINTS,
  rsi,
  sma,
  type BollingerBands,
  type IndicatorSeries,
  type MacdResult,
} from "./indicators.js";
export {
  calculateRiskMetrics,
  evaluateRiskGates,
  OwnerRiskGateStore,
  validateOwnerRiskGates,
  type FinanceRiskGateOwnerPort,
  type OwnerRiskGates,
  type RiskGateFailure,
  type RiskGateResult,
  type RiskMetrics,
} from "./risk.js";
export { walkForwardWindows, type WalkForwardOptions, type WalkForwardWindow } from "./walk-forward.js";
export {
  FakePaperBroker,
  PaperOnlyOrderAdapter,
  type PaperLedgerEntry,
  type PaperLedgerSnapshot,
  type PaperOrderEvent,
  type PaperOrderReceipt,
  type PaperOrderRequest,
} from "./paper-broker.js";
export {
  runEventDrivenBacktest,
  runSmaCrossoverBacktest,
  type BacktestConfig,
  type BacktestEquityPoint,
  type BacktestEvent,
  type BacktestSignal,
  type EventDrivenBacktestResult,
} from "./backtest.js";
export { readLoopbackMarketData, startLoopbackMarketDataServer, type LoopbackMarketDataServer } from "./loopback-market-data.js";
export { executeFinanceFixtureTool, FINANCE_FIXTURE_TOOL_IDS, type FinanceFixtureToolId, type FinanceToolPorts } from "./tools.js";
