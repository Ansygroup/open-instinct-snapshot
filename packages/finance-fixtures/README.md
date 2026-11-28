<!-- Copyright (c) the project owner -->
# `@open-instinct/finance-fixtures`

A synthetic-only offline finance toolkit for software tests and demos. The package includes eight immutable, invented fixture records plus original deterministic indicator, risk, walk-forward, paper-ledger, and event-driven backtest helpers. Importing it performs no I/O. It has no external runtime dependencies and never contacts a market-data provider, account, exchange, broker, or hosted service.

## Fixture catalog

```ts
import { getFinanceFixture, listFinanceFixtures } from "@open-instinct/finance-fixtures";

const ramp = getFinanceFixture("ohlcv-trend-pullback");
const quoteCases = listFinanceFixtures("quotes");
```

`getFinanceFixture` returns `undefined` for an unknown ID. `listFinanceFixtures()` returns the eight built-ins in stable order; an optional kind narrows that list. The returned objects and all nested arrays/rows are frozen. Copy a fixture yourself (for example with `structuredClone`) if a test needs a mutable copy.

| ID | Kind | Purpose |
| --- | --- | --- |
| `ohlcv-trend-pullback` | OHLCV | A gradual rise with one small pullback. |
| `ohlcv-gap-and-fade` | OHLCV | A fictional gap up followed by a reversal. |
| `ohlcv-volatility-burst` | OHLCV | Quiet steps followed by larger invented ranges. |
| `ohlcv-stale-zero-volume` | OHLCV | Repeated prices and zero-volume steps before activity resumes. |
| `ohlcv-sparse-steps` | OHLCV | Increasing but non-contiguous ordinal steps. |
| `quotes-wide-spread` | Quotes | Uncrossed quotes including one deliberately wide spread. |
| `execution-next-step-partial-fill` | Execution events | A recorded fictional limit-order trace with later eligibility and partial fills. |
| `ledger-fees-and-cashflows` | Cash ledger | Deposits, withdrawals, fees, and trade cash deltas in arbitrary units. |

All series use integer `step` values on a relative sequence; they contain no dates or wall-clock timestamps. `SIM-ALPHA`, `SIM-BETA`, and `SIM-BOOK` are fictional labels, not ticker symbols or venues. Numeric values are in arbitrary `synthetic-unit` values, not a real currency or quote convention.

## Offline computation helpers

```ts
import { getFinanceFixture, runSmaCrossoverBacktest } from "@open-instinct/finance-fixtures";

const fixture = getFinanceFixture("ohlcv-trend-pullback");
if (fixture?.kind === "ohlcv") {
  const result = runSmaCrossoverBacktest({ bars: fixture.bars, initialCash: 1_000, fastPeriod: 2, slowPeriod: 4 });
  console.log(result.provenance, result.ledger.mode, result.riskGate.passed);
}
```

- Indicators include SMA, EMA, Wilder RSI, MACD, Wilder ATR, and population-standard-deviation Bollinger bands. Warm-up values are `null`; the documented seed and alignment conventions are in the source comments.
- Risk metrics use per-observation returns with no annualization or risk-free rate, sample-standard-deviation Sharpe, population downside-deviation Sortino, peak-to-trough drawdown, and empirical non-negative loss-tail VaR/CVaR. Thresholds are opt-in. `OwnerRiskGateStore` requires an injected owner-policy port before settings can change.
- Walk-forward helpers produce ordered rolling or expanding train/test windows; rows are never shuffled.
- `PaperOnlyOrderAdapter` is long-only, in-memory, idempotent by order ID, and configured only for synthetic prices, percentage fees, and basis-point slippage. It has no broker/exchange transport or live-order method.
- The event-driven backtest generates SMA-cross intents at a bar close, makes them eligible at the next **observed row's open** (even when ordinal steps are sparse), and marks holdings at that bar's close. It returns an event list, paper ledger, equity curve, metrics, and risk-gate evaluation. A failed risk-gate evaluation is reported; it is not financial advice or evidence that a strategy is safe or profitable.
- `executeFinanceFixtureTool` is a bounded local façade for the matching metadata IDs. It rejects unknown fields and only reads built-in fixtures; runtime authorization remains the host's responsibility.

## Explicit loopback helper

`startLoopbackMarketDataServer()` is an opt-in operation that binds an ephemeral server only to IPv4 `127.0.0.1` and serves built-in synthetic OHLCV records. `readLoopbackMarketData()` accepts only an exact `http://127.0.0.1:<port>` origin, rejects redirects and non-JSON responses, and validates the returned fixture. Neither function uses a hosted service or real market feed. The server is not started on import. The server emits `Access-Control-Allow-Origin: null`; browser clients on other origins are not enabled.

## Boundaries and provenance

This package is for offline software testing, not investment research. Its values are made up and cannot establish realistic liquidity, slippage, returns, or strategy performance. It contains no user or account data, financial advice, forecast, allocation, live market feed, exchange integration, or real execution path. Do not use these examples to make financial decisions.

Finance project documentation is in [`docs/FINANCE-FIXTURES.md`](../../docs/FINANCE-FIXTURES.md). The file-level source review and no-copy decisions are in [`docs/VENDORING.md`](../../docs/VENDORING.md#round-15-part-f-synthetic-finance-fixtures); design references informed fixture shape only. No upstream finance source code, formula, test, sample row, market data, benchmark, or executable artifact was copied.
