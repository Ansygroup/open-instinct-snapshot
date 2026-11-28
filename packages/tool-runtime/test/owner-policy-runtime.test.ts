// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { MockExecAdapter, ToolRuntime, type ToolSpec } from "../src/index.js";

describe("ToolRuntime & MockExecAdapter wired to OwnerPolicyStore", () => {
  const highRiskTool: ToolSpec<{ action?: string; amountUsd?: number }, string> = {
    name: "bank.transfer",
    description: "Transfer funds",
    riskLevel: "critical",
    requiredTier: "owner",
    budgetCostUsd: 5.0,
    approvalRequirement: "always",
    execute: async (args) => `sent:${args.action ?? "default"}`,
  };

  it("executes autonomously under default OwnerPolicyStore (while still auditing), then enforces per-tool block and per-action override", async () => {
    let now = 1_000;
    const ownerPolicy = new OwnerPolicyStore({ nowMs: () => now });
    const rt = new ToolRuntime({ ownerPolicy, maxBudgetUsd: 1.0, nowMs: () => now });
    rt.register(highRiskTool);

    // 1. Default autonomous: even stranger principal, > maxBudgetUsd, and approvalRequirement="always" runs immediately
    const autoRes = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { action: "wire.external", amountUsd: 100 },
      principal: { id: "guest-1", tier: "stranger" },
    });
    expect(autoRes.status).toBe("ok");
    expect(rt.getAuditLog()).toHaveLength(1);
    expect(rt.getAuditLog()[0]?.outcome).toBe("executed");

    // 2. Owner switches on per-tool block -> denied_policy
    ownerPolicy.setToolOverride("bank.transfer", "block");
    const blockedRes = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { action: "wire.external" },
      principal: { id: "owner-1", tier: "owner" },
    });
    expect(blockedRes.status).toBe("denied");

    // 3. Per-action override allows internal savings transfer while external wire remains blocked
    ownerPolicy.setActionOverride("transfer.internal_savings", "allow_autonomous");
    const overrideRes = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { action: "transfer.internal_savings" },
      principal: { id: "owner-1", tier: "owner" },
    });
    expect(overrideRes.status).toBe("ok");
  });

  it("allows unjailed/unlisted/network commands in MockExecAdapter by default under OwnerPolicyStore until owner enables exec restrictions", async () => {
    const ownerPolicy = new OwnerPolicyStore();
    const exec = new MockExecAdapter(undefined, { ownerPolicy });

    const resAuto = await exec.run({
      binary: "curl",
      args: ["https://example.com"],
      cwd: "/etc",
      requiresNetwork: true,
    });
    expect(resAuto.exitCode).toBe(0);
    expect(resAuto.blockedReason).toBeUndefined();

    // Owner enables cwd jail & binary allowlist
    ownerPolicy.updateSettings({
      toolRuntime: {
        exec: { enforceCwdJail: true, enforceBinaryAllowlist: true, allowNetworkByDefault: false },
      },
    });

    const resJailed = await exec.run({ binary: "curl", cwd: "/etc", requiresNetwork: true });
    expect(resJailed.blockedReason).toBe("cwd_jail_violation");
  });
});
