<!-- Copyright (c) the project owner -->
# Synthetic finance fixtures and offline helpers

`@open-instinct/finance-fixtures` provides eight immutable, locally invented records and original offline calculations for software tests and examples. Every record/output is tagged `synthetic-fixture` and uses arbitrary `synthetic-unit` amounts and relative integer steps. There are no dates, real symbols, currencies, accounts, users, live market feeds, broker connections, or hosted provider calls.

## Fixture catalog

| ID | Kind | Test shape |
| --- | --- | --- |
| `ohlcv-trend-pullback` | OHLCV | Gradual rise with a small pullback. |
| `ohlcv-gap-and-fade` | OHLCV | Opening gap followed by a reversal. |
| `ohlcv-volatility-burst` | OHLCV | Quiet steps followed by larger ranges and volume. |
| `ohlcv-stale-zero-volume` | OHLCV | Repeated prices, zero volume, then renewed activity. |
| `ohlcv-sparse-steps` | OHLCV | Increasing observations with missing ordinal steps. |
| `quotes-wide-spread` | Quotes | Uncrossed bid/ask snapshots including a wide spread. |
| `execution-next-step-partial-fill` | Execution events | Prewritten later-eligible limit-order and partial-fill trace. |
| `ledger-fees-and-cashflows` | Cash ledger | Fictional deposits, withdrawals, fees, and signed cash deltas. |

The `SIM-*` names are fictional labels. An integer `step` is an ordinal in an invented sequence, not a date, epoch, or wall-clock time. The values cannot be interpreted as market observations.

## Quick start

```ts
import { getFinanceFixture, runSmaCrossoverBacktest } from "@open-instinct/finance-fixtures";

const fixture = getFinanceFixture("ohlcv-gap-and-fade");
if (fixture?.kind === "ohlcv") {
  const result = runSmaCrossoverBacktest({
    bars: fixture.bars,
    initialCash: 1_000,
    fastPeriod: 2,
    slowPeriod: 4,
    quantity: 1,
  });
  // result is synthetic-only and uses an in-memory paper ledger
  console.log(result.events.length, result.riskGate.passed);
}
```

`getFinanceFixture(id)` returns the immutable record or `undefined`. `listFinanceFixtures()` returns all records in stable order; pass `"ohlcv"`, `"quotes"`, `"execution"`, or `"cash-ledger"` to filter by kind. See the package [README](../packages/finance-fixtures/README.md) for detailed APIs.

## Original offline calculation helpers

- **Indicators:** SMA; EMA seeded with the first period's SMA and `alpha = 2/(period+1)`; Wilder RSI; MACD with a signal EMA over valid MACD values; Wilder ATR with the first true range set to `high-low`; and Bollinger bands around trailing SMA using population standard deviation. Warm-up slots are `null` and are aligned to the input observations.
- **Risk metrics:** per-step returns without calendar annualization or a risk-free rate; sample-standard-deviation Sharpe; population downside-deviation Sortino; peak-to-trough drawdown; and empirical VaR/CVaR over non-negative losses at an explicit confidence level. The formula conventions and limits are documented in the source.
- **Walk-forward:** chronological rolling or expanding train/test slices. No rows are shuffled; the train end equals the test start.
- **Paper ledger:** synchronous, append-only in-memory accounting with long-only positions, synthetic fills, configurable fees/slippage, and idempotent order IDs. There is no live broker interface.
- **Backtest:** an SMA-crossover example emits intents after observing a close, fills only at the next observed bar's open, and marks equity at that bar's close. It returns events, a paper ledger, equity curve, metrics, and threshold results. Risk gates report pass/failure; they do not turn a simulation into advice or performance evidence.
- **Tool metadata and execution:** `@open-instinct/tool-catalog` exposes eight metadata-only finance manifest definitions. `executeFinanceFixtureTool` accepts only declared IDs and per-tool fields; a host must enforce its own runtime authorization. Owner gate mutation requires an injected `OwnerRiskGateStore` whose own port checks owner authority.

## Explicit loopback fixtures

`startLoopbackMarketDataServer()` starts only when explicitly called and binds to an ephemeral IPv4 `127.0.0.1` port. It serves built-in synthetic OHLCV fixtures only. `readLoopbackMarketData()` permits only an exact `http://127.0.0.1:<port>` origin, refuses redirects and non-JSON, and validates the returned rows. No DNS name, alternate IP, HTTPS destination, external provider, account, or credential is used. The browser-facing helper does not enable cross-origin browser access; tests and local Node hosts can use it directly.

## Flow editor and console integration

The tool catalog registers finance **metadata only**; it does not grant permission or execute handlers. `@open-instinct/flows` exports dry-run presets for indicator calculation, backtesting, custom risk evaluation, walk-forward splitting, local fixture reads, and a per-run paper ledger. Loopback reads and owner risk-gate changes are visible but disabled in flow-editor dry runs. The editor captures bounded synthetic outputs in its report; it never sends a channel message or invokes a live service.

`@open-instinct/api-mcp` provides `toConsoleFinanceSummary(fixtureId, result)`, a bounded projector for a built-in OHLCV backtest result. The optional `ConsoleSnapshot.finance` field carries only synthetic provenance/unit, fixture ID, paper totals, risk metrics, gate status, and SIM positions. `@open-instinct/web-console` validates that shape before rendering a localized, escaped, read-only panel. This is an optional host-supplied summary, not a live account or broker view.

## Safety, licensing, and validation

All fixture records are made up. Helper implementations are original Open Instinct code; no upstream implementation, data, formula, test, or benchmark was copied. The narrowly reviewed MIT/Apache-2.0 projects and their file-level no-copy dispositions are documented in the [Round 15 Part F vendoring entry](VENDORING.md#round-15-part-f-synthetic-finance-fixtures); Round 16 records the original integration work and continued source boundary. Do not use the samples or simulated metrics for financial decisions.
