// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { FINANCE_TOOL_DEFINITIONS, ToolCatalog, registerFinanceToolManifests } from "../src/index.js";

const ids = [
  "finance.indicator.calculate", "finance.backtest.run", "finance.risk.evaluate", "finance.risk-gates.set",
  "finance.walk-forward.split", "finance.market-data.fixture", "finance.market-data.loopback", "finance.paper-order.submit",
];

describe("metadata-only synthetic finance tools", () => {
  it("registers eight versioned manifests without executable callbacks or provider credentials", () => {
    const catalog = new ToolCatalog();
    const registered = registerFinanceToolManifests(catalog);
    expect(registered.map(tool => tool.id)).toEqual(ids);
    expect(catalog.list({ category: "finance" }).map(tool => tool.id)).toEqual([...ids].sort());
    for (const definition of FINANCE_TOOL_DEFINITIONS) {
      expect(definition.executionMode).toMatch(/synthetic-fixture|loopback-only|paper-ledger-only/);
      expect(definition.tags).toContain("offline");
      expect(definition.capabilities.length).toBeGreaterThan(0);
      expect("execute" in definition).toBe(false);
      expect(JSON.stringify(definition)).not.toMatch(/API_KEY|secret|bearer/i);
      expect(Object.isFrozen(definition)).toBe(true);
      expect(Object.isFrozen(definition.inputSchema)).toBe(true);
    }
  });

  it("makes owner gates and paper writes explicit high-risk approvals while fixture reads remain read-only", () => {
    const riskGates = FINANCE_TOOL_DEFINITIONS.find(tool => tool.id === "finance.risk-gates.set");
    const paperOrder = FINANCE_TOOL_DEFINITIONS.find(tool => tool.id === "finance.paper-order.submit");
    const loopback = FINANCE_TOOL_DEFINITIONS.find(tool => tool.id === "finance.market-data.loopback");
    const fixture = FINANCE_TOOL_DEFINITIONS.find(tool => tool.id === "finance.market-data.fixture");
    expect(riskGates).toMatchObject({ riskLevel: "high", requiredTier: "owner", approvalRequirement: "always", readOnly: false });
    expect(paperOrder).toMatchObject({ riskLevel: "high", requiredTier: "owner", approvalRequirement: "always", readOnly: false, executionMode: "paper-ledger-only" });
    expect(loopback).toMatchObject({ riskLevel: "medium", requiredTier: "owner", readOnly: true, executionMode: "loopback-only" });
    expect(fixture).toMatchObject({ riskLevel: "low", requiredTier: "stranger", readOnly: true, executionMode: "synthetic-fixture" });
    expect(riskGates?.inputSchema).toMatchObject({ minProperties: 1, additionalProperties: false });
    expect(loopback?.inputSchema).toMatchObject({ additionalProperties: false });
    expect(FINANCE_TOOL_DEFINITIONS.find(tool => tool.id === "finance.backtest.run")?.inputSchema.properties).toHaveProperty("assetId");
  });

  it("rejects duplicate finance registrations atomically", () => {
    const catalog = new ToolCatalog();
    registerFinanceToolManifests(catalog);
    expect(() => registerFinanceToolManifests(catalog)).toThrow(/already registered/);
    expect(catalog.list({ category: "finance" })).toHaveLength(8);
  });
});
