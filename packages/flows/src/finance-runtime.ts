// Copyright (c) the project owner
// Flow-editor actions are limited to in-memory synthetic fixtures and paper ledgers.

import {
  executeFinanceFixtureTool,
  FINANCE_FIXTURE_TOOL_IDS,
  PaperOnlyOrderAdapter,
  type FinanceFixtureToolId,
  type PaperOrderRequest,
} from "@open-instinct/finance-fixtures";
import type { FlowScalar } from "./index.js";

export interface FinanceFlowActionPreset {
  readonly id: FinanceFixtureToolId;
  readonly title: string;
  readonly description: string;
  readonly defaultInput: Readonly<Record<string, FlowScalar>>;
  readonly dryRunAllowed: boolean;
}

const preset = (id: FinanceFixtureToolId, title: string, description: string, defaultInput: Record<string, FlowScalar>, dryRunAllowed = true): FinanceFlowActionPreset =>
  Object.freeze({ id, title, description, defaultInput: Object.freeze(defaultInput), dryRunAllowed });

/** Only these tool IDs can execute from a flow dry-run; loopback and owner-setting tools are visible but disabled. */
export const FINANCE_FLOW_ACTION_PRESETS: readonly FinanceFlowActionPreset[] = Object.freeze([
  preset("finance.indicator.calculate", "Indicator (synthetic fixture)", "Calculate a named indicator from one built-in OHLCV fixture.",
    { fixtureId: "ohlcv-trend-pullback", indicator: "sma", period: 3 }),
  preset("finance.backtest.run", "Paper backtest (synthetic fixture)", "Run a deterministic SMA-cross backtest with next-observation fills.",
    { fixtureId: "ohlcv-trend-pullback", initialCash: 1_000, fastPeriod: 2, slowPeriod: 3, quantity: 1 }),
  preset("finance.risk.evaluate", "Risk metrics (synthetic series)", "Evaluate offline gates over an explicitly supplied comma-separated equity series.",
    { equity: "100,110,95,105", maxDrawdown: 0.2, maxHistoricalVaR: 0.1, maxHistoricalCVaR: 0.2 }),
  preset("finance.walk-forward.split", "Walk-forward split (synthetic fixture)", "Create chronological, non-overlapping train/test windows.",
    { fixtureId: "ohlcv-trend-pullback", trainSize: 3, testSize: 2 }),
  preset("finance.market-data.fixture", "Read local OHLCV fixture", "Read in-memory synthetic bars; no request is sent.",
    { fixtureId: "ohlcv-trend-pullback" }),
  preset("finance.paper-order.submit", "Paper order (in-memory ledger)", "Write a synthetic fill to a long-only paper ledger; no live order path exists.",
    { initialCash: 1_000, orderId: "sim-flow-order-1", assetId: "SIM-ALPHA", side: "buy", quantity: 1, submittedStep: 0, fillStep: 1, openPrice: 100 }),
  preset("finance.market-data.loopback", "Loopback market-data request (not run in editor)", "Requires the dedicated exact-127.0.0.1 loopback tool; blocked from editor dry-runs.",
    { fixtureId: "ohlcv-trend-pullback", origin: "http://127.0.0.1:1" }, false),
  preset("finance.risk-gates.set", "Set owner risk gates (not run in editor)", "Owner-authorized settings are disabled in flow dry-runs.",
    { maxDrawdown: 0.2 }, false),
]);

const presetById = new Map(FINANCE_FLOW_ACTION_PRESETS.map(item => [item.id, item]));
const allowedDryRun = new Set(FINANCE_FLOW_ACTION_PRESETS.filter(item => item.dryRunAllowed).map(item => item.id));

function isFinanceTool(action: string): action is FinanceFixtureToolId {
  return (FINANCE_FIXTURE_TOOL_IDS as readonly string[]).includes(action);
}

/** A per-run session keeps paper cash and positions across consecutive finance actions. */
export class FinanceFlowActionSession {
  #paperOrders?: PaperOnlyOrderAdapter;
  readonly #outputs: Array<{ readonly action: string; readonly output: unknown }> = [];

  async execute(action: string, input: Readonly<Record<string, FlowScalar>>): Promise<unknown> {
    if (!isFinanceTool(action)) throw new TypeError(`Unknown finance flow action '${action}'`);
    const definition = presetById.get(action);
    if (!definition || !allowedDryRun.has(action)) throw new Error(`Finance action '${action}' is not available to flow dry-runs`);
    if (action === "finance.paper-order.submit" && !this.#paperOrders) {
      const initialCash = input.initialCash;
      if (typeof initialCash !== "number" || !Number.isFinite(initialCash) || initialCash < 0) throw new TypeError("The first paper order in a flow must set synthetic initialCash");
      this.#paperOrders = new PaperOnlyOrderAdapter({
        initialCash,
        ...(typeof input.feeRate === "number" ? { feeRate: input.feeRate } : {}),
        ...(typeof input.slippageBps === "number" ? { slippageBps: input.slippageBps } : {}),
      });
    }
    const ports = this.#paperOrders ? { paperOrders: this.#paperOrders } : {};
    const output = await executeFinanceFixtureTool(action, input, ports);
    this.#outputs.push(Object.freeze({ action, output }));
    return output;
  }

  outputs(): readonly { readonly action: string; readonly output: unknown }[] {
    return Object.freeze([...this.#outputs]);
  }
}

export function financeFlowActionPreset(id: string): FinanceFlowActionPreset | undefined {
  return presetById.get(id as FinanceFixtureToolId);
}

/** Guarded by the runtime metadata; exported for host tests, not a live broker adapter. */
export type FinanceFlowPaperOrder = PaperOrderRequest;
