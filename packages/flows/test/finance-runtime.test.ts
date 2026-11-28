// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { FINANCE_FLOW_ACTION_PRESETS, FinanceFlowActionSession, normalizeFlow, runFlow, type FlowDefinition } from "../src/index.js";

const fixtureFlow: FlowDefinition = {
  id: "finance-fixture-flow",
  name: "Offline finance preview",
  trigger: { kind: "keyword", keywords: ["preview"] },
  nodes: [
    { id: "trigger", kind: "trigger" },
    { id: "indicator", kind: "action", action: "finance.indicator.calculate", input: { fixtureId: "ohlcv-trend-pullback", indicator: "sma", period: 3 } },
    { id: "backtest", kind: "action", action: "finance.backtest.run", input: { fixtureId: "ohlcv-trend-pullback", initialCash: 1_000, fastPeriod: 2, slowPeriod: 4, quantity: 1 } },
    { id: "end", kind: "end" },
  ],
  edges: [
    { from: "trigger", port: "next", to: "indicator" },
    { from: "indicator", port: "next", to: "backtest" },
    { from: "backtest", port: "next", to: "end" },
  ],
};

describe("synthetic finance flow actions", () => {
  it("executes only the allowlisted dry-run actions with normalized null-prototype flow inputs", async () => {
    const normalized = normalizeFlow(fixtureFlow);
    const session = new FinanceFlowActionSession();
    const outputs: unknown[] = [];
    const result = await runFlow(normalized, { type: "message", text: "preview" }, {
      channel: { send() {} },
      actions: { execute: async (action, input) => { outputs.push(await session.execute(action, input)); } },
      clock: { sleep() {} },
    });
    expect(result).toMatchObject({ status: "completed", actionsRun: 2 });
    expect(outputs[0]).toMatchObject({ fixtureId: "ohlcv-trend-pullback", indicator: "sma", provenance: "synthetic-fixture" });
    expect(outputs[1]).toMatchObject({ fixtureId: "ohlcv-trend-pullback", provenance: "synthetic-fixture", unit: "synthetic-unit", finalCash: expect.any(Number) });
    expect(session.outputs()).toHaveLength(2);
    expect(Object.isFrozen(session.outputs())).toBe(true);
  });

  it("retains a single in-memory paper ledger across actions and refuses loopback or owner-setting actions", async () => {
    const session = new FinanceFlowActionSession();
    const buy = await session.execute("finance.paper-order.submit", { initialCash: 100, orderId: "flow-buy", assetId: "SIM-ALPHA", side: "buy", quantity: 1, submittedStep: 0, fillStep: 1, openPrice: 10 });
    expect(buy).toMatchObject({ receipt: { status: "filled", positionAfter: 1 }, ledger: { cash: 90, positions: { "SIM-ALPHA": 1 } } });
    const sell = await session.execute("finance.paper-order.submit", { initialCash: 100, orderId: "flow-sell", assetId: "SIM-ALPHA", side: "sell", quantity: 1, submittedStep: 1, fillStep: 2, openPrice: 12 });
    expect(sell).toMatchObject({ receipt: { status: "filled", positionAfter: 0 }, ledger: { cash: 102, positions: {} } });
    await expect(session.execute("finance.market-data.loopback", { fixtureId: "ohlcv-trend-pullback", origin: "http://127.0.0.1:1" }))
      .rejects.toThrow(/not available to flow dry-runs/);
    await expect(session.execute("finance.risk-gates.set", { maxDrawdown: 0.2 })).rejects.toThrow(/not available to flow dry-runs/);
    expect(FINANCE_FLOW_ACTION_PRESETS.filter(preset => preset.dryRunAllowed).map(preset => preset.id)).not.toContain("finance.market-data.loopback");
  });
});
