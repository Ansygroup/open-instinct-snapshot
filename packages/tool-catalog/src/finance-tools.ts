// Copyright (c) the project owner
// Metadata-only catalogue. Execution lives in finance-fixtures/flows behind explicit fake boundaries.

import type { ToolCatalog, ToolManifestInput } from "./catalog.js";

export type FinanceToolId =
  | "finance.indicator.calculate"
  | "finance.backtest.run"
  | "finance.risk.evaluate"
  | "finance.risk-gates.set"
  | "finance.walk-forward.split"
  | "finance.market-data.fixture"
  | "finance.market-data.loopback"
  | "finance.paper-order.submit";

export interface FinanceToolDefinition extends ToolManifestInput {
  readonly id: FinanceToolId;
  readonly category: "finance";
  readonly executionMode: "synthetic-fixture" | "loopback-only" | "paper-ledger-only";
}

const fixtureId = { type: "string", enum: [
  "ohlcv-trend-pullback", "ohlcv-gap-and-fade", "ohlcv-volatility-burst", "ohlcv-stale-zero-volume", "ohlcv-sparse-steps",
] };
const positiveInteger = { type: "integer", minimum: 1, maximum: 1_000_000 };
const fraction = { type: "number", minimum: 0, maximum: 1 };
const optionalRiskGates = {
  maxDrawdown: fraction,
  minSharpe: { type: "number", minimum: -100, maximum: 100 },
  minSortino: { type: "number", minimum: -100, maximum: 100 },
  maxHistoricalVaR: fraction,
  maxHistoricalCVaR: fraction,
  confidenceLevel: { type: "number", minimum: 0.5, exclusiveMaximum: 1 },
};
const base = {
  category: "finance" as const,
  tags: ["finance", "synthetic-fixture", "offline"],
  source: "builtin" as const,
};
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
const tool = (definition: Omit<FinanceToolDefinition, "category" | "tags" | "source">): FinanceToolDefinition => deepFreeze({ ...base, ...definition,
  capabilities: [...definition.capabilities], tags: [...new Set([...base.tags, definition.executionMode])] });

const definitions: readonly FinanceToolDefinition[] = [
  tool({
    id: "finance.indicator.calculate", version: "1.0.0", executionMode: "synthetic-fixture", title: "Calculate synthetic indicator",
    description: "Calculate SMA, EMA, RSI, MACD, ATR or Bollinger values from an immutable synthetic OHLCV fixture; warm-up positions are null.",
    riskLevel: "low", requiredTier: "stranger", approvalRequirement: "none", readOnly: true, capabilities: ["finance.indicators.read"],
    inputSchema: { type: "object", properties: { fixtureId, indicator: { type: "string", enum: ["sma", "ema", "rsi", "macd", "atr", "bollinger"] },
      period: positiveInteger, fastPeriod: positiveInteger, slowPeriod: positiveInteger, signalPeriod: positiveInteger,
      standardDeviations: { type: "number", exclusiveMinimum: 0, maximum: 10 } }, required: ["fixtureId", "indicator"], additionalProperties: false },
  }),
  tool({
    id: "finance.backtest.run", version: "1.0.0", executionMode: "synthetic-fixture", title: "Run deterministic paper backtest",
    description: "Replay close-generated SMA-cross signals on supplied synthetic bars; orders become eligible at the next observed open and affect only an in-memory paper ledger.",
    riskLevel: "low", requiredTier: "owner", approvalRequirement: "none", readOnly: true, capabilities: ["finance.backtest.synthetic"],
    inputSchema: { type: "object", properties: { fixtureId, initialCash: { type: "number", exclusiveMinimum: 0, maximum: 1e15 }, fastPeriod: positiveInteger,
      slowPeriod: positiveInteger, quantity: positiveInteger, assetId: { type: "string", pattern: "^SIM-[A-Z0-9-]{1,31}$" },
      feeRate: { type: "number", minimum: 0, maximum: 0.1 }, slippageBps: { type: "number", minimum: 0, maximum: 1_000 }, ...optionalRiskGates },
      required: ["fixtureId", "initialCash", "fastPeriod", "slowPeriod"], additionalProperties: false },
  }),
  tool({
    id: "finance.risk.evaluate", version: "1.0.0", executionMode: "synthetic-fixture", title: "Evaluate offline risk gates",
    description: "Compute per-step Sharpe, Sortino, max drawdown, historical VaR and CVaR from a bounded comma-separated synthetic equity series.",
    riskLevel: "low", requiredTier: "owner", approvalRequirement: "none", readOnly: true, capabilities: ["finance.risk.read"],
    inputSchema: { type: "object", properties: { equity: { type: "string", minLength: 3, maxLength: 2_048 }, ...optionalRiskGates }, required: ["equity"], additionalProperties: false },
  }),
  tool({
    id: "finance.risk-gates.set", version: "1.0.0", executionMode: "synthetic-fixture", title: "Set owner risk gates",
    description: "Owner-authorized update of offline risk thresholds. The host must inject authenticated owner policy; this metadata never grants authority by itself.",
    riskLevel: "high", requiredTier: "owner", approvalRequirement: "always", readOnly: false, capabilities: ["finance.risk-gates.write"],
    inputSchema: { type: "object", properties: optionalRiskGates, minProperties: 1, additionalProperties: false },
  }),
  tool({
    id: "finance.walk-forward.split", version: "1.0.0", executionMode: "synthetic-fixture", title: "Create walk-forward windows",
    description: "Split ordered synthetic bars into rolling or expanding train/test windows without shuffling or overlap.",
    riskLevel: "low", requiredTier: "owner", approvalRequirement: "none", readOnly: true, capabilities: ["finance.walk-forward.read"],
    inputSchema: { type: "object", properties: { fixtureId, trainSize: positiveInteger, testSize: positiveInteger, stepSize: positiveInteger, expanding: { type: "boolean" } },
      required: ["fixtureId", "trainSize", "testSize"], additionalProperties: false },
  }),
  tool({
    id: "finance.market-data.fixture", version: "1.0.0", executionMode: "synthetic-fixture", title: "Read local market-data fixture",
    description: "Read immutable synthetic OHLCV bars from this package's local catalog; no market feed or provider is queried.",
    riskLevel: "low", requiredTier: "stranger", approvalRequirement: "none", readOnly: true, capabilities: ["finance.market-data.synthetic"],
    inputSchema: { type: "object", properties: { fixtureId }, required: ["fixtureId"], additionalProperties: false },
  }),
  tool({
    id: "finance.market-data.loopback", version: "1.0.0", executionMode: "loopback-only", title: "Read loopback market-data fixture",
    description: "GET one synthetic OHLCV fixture from an exact http://127.0.0.1:<port> origin; rejects hostnames, redirects, HTTPS and non-loopback destinations.",
    riskLevel: "medium", requiredTier: "owner", approvalRequirement: "none", readOnly: true, capabilities: ["finance.market-data.loopback"],
    inputSchema: { type: "object", properties: { fixtureId, origin: { type: "string", pattern: "^http://127\\.0\\.0\\.1:[1-9][0-9]{0,4}$" } },
      required: ["fixtureId", "origin"], additionalProperties: false },
  }),
  tool({
    id: "finance.paper-order.submit", version: "1.0.0", executionMode: "paper-ledger-only", title: "Submit paper-only order",
    description: "Apply a synthetic fill to a long-only in-memory ledger using an explicit fixture price, fee and slippage; no broker, exchange, network or live order path exists.",
    riskLevel: "high", requiredTier: "owner", approvalRequirement: "always", readOnly: false, capabilities: ["finance.paper-ledger.write"],
    inputSchema: { type: "object", properties: { initialCash: { type: "number", minimum: 0, maximum: 1e15 }, orderId: { type: "string", pattern: "^[a-z][a-z0-9-]{0,63}$" },
      assetId: { type: "string", pattern: "^SIM-[A-Z0-9-]{1,31}$" }, side: { type: "string", enum: ["buy", "sell"] }, quantity: positiveInteger,
      submittedStep: { type: "integer", minimum: 0 }, fillStep: { type: "integer", minimum: 1 }, openPrice: { type: "number", exclusiveMinimum: 0 },
      feeRate: { type: "number", minimum: 0, maximum: 0.1 }, slippageBps: { type: "number", minimum: 0, maximum: 1_000 } },
      required: ["initialCash", "orderId", "assetId", "side", "quantity", "submittedStep", "fillStep", "openPrice"], additionalProperties: false },
  }),
];

export const FINANCE_TOOL_DEFINITIONS: readonly FinanceToolDefinition[] = Object.freeze(definitions);

/** Registers metadata only; this does not import a handler or authorize execution. */
export function registerFinanceToolManifests(catalog: ToolCatalog) {
  const manifests: ToolManifestInput[] = FINANCE_TOOL_DEFINITIONS.map(({ executionMode: _mode, ...manifest }) => manifest);
  return catalog.registerMany(manifests);
}
