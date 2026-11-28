// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  InMemoryApprovalGate,
  MockBrowserAdapter,
  MockExecAdapter,
  tierRank,
  ToolRuntime,
  type ToolSpec,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// 1. Policy Gate, Approval Gate, Budget Enforcement & Audit Completeness
// ---------------------------------------------------------------------------

describe("ToolRuntime: policy gate, approval gate, budget ceiling, and audit log", () => {
  const readCalendarTool: ToolSpec<{ date: string }, string> = {
    name: "calendar.read",
    description: "Read schedule for a date",
    riskLevel: "low",
    requiredTier: "family",
    budgetCostUsd: 0.01,
    approvalRequirement: "none",
    execute: async (args) => `Events on ${args.date}: Standup 10:00`,
  };

  const wireTransferTool: ToolSpec<{ amountUsd: number; recipient: string }, string> = {
    name: "bank.transfer",
    description: "Initiate wire transfer",
    riskLevel: "critical",
    requiredTier: "owner",
    budgetCostUsd: 0.25,
    approvalRequirement: "high_risk",
    execute: async (args) => `Transferred $${args.amountUsd} to ${args.recipient}`,
  };

  const deleteRepoTool: ToolSpec<{ repo: string }, string> = {
    name: "repo.delete",
    description: "Delete repository",
    riskLevel: "high",
    requiredTier: "staff",
    budgetCostUsd: 0.05,
    approvalRequirement: "always",
    execute: async (args) => `Deleted ${args.repo}`,
  };

  it("orders trust tiers strictly from owner (0) down to stranger (6)", () => {
    expect(tierRank("owner")).toBeLessThan(tierRank("staff"));
    expect(tierRank("staff")).toBeLessThan(tierRank("partner"));
    expect(tierRank("partner")).toBeLessThan(tierRank("family"));
    expect(tierRank("family")).toBeLessThan(tierRank("friend"));
    expect(tierRank("friend")).toBeLessThan(tierRank("contact"));
    expect(tierRank("contact")).toBeLessThan(tierRank("stranger"));
  });

  it("allows callers at or above requiredTier on low-risk tools without approval", async () => {
    const rt = new ToolRuntime();
    rt.register(readCalendarTool);

    const res = await rt.invoke<string>({
      toolName: "calendar.read",
      args: { date: "2026-11-28" },
      principal: { id: "contact:partner-syntheticname001", tier: "partner" },
    });

    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.output).toContain("Standup 10:00");
      expect(res.costChargedUsd).toBe(0.01);
    }
    expect(rt.getSpentUsd()).toBe(0.01);
  });

  it("denies callers whose trust tier is below requiredTier (stranger/friend vs family/owner)", async () => {
    const rt = new ToolRuntime();
    rt.register(readCalendarTool);
    rt.register(wireTransferTool);

    const strangerAttempt = await rt.invoke({
      toolName: "calendar.read",
      args: { date: "2026-11-28" },
      principal: { id: "stranger:sms:+15550001", tier: "stranger" },
    });
    expect(strangerAttempt.status).toBe("denied");
    if (strangerAttempt.status === "denied") {
      expect(strangerAttempt.outcome).toBe("denied_policy");
    }

    const staffBankAttempt = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 500, recipient: "Acme" },
      principal: { id: "contact:staff-1", tier: "staff" },
    });
    expect(staffBankAttempt.status).toBe("denied");
    if (staffBankAttempt.status === "denied") {
      expect(staffBankAttempt.outcome).toBe("denied_policy");
    }
  });

  it("requires explicit human approval for high/critical risk tools and executes once settled", async () => {
    const approvalGate = new InMemoryApprovalGate();
    const rt = new ToolRuntime({ approvalGate });
    rt.register(wireTransferTool);

    const owner = { id: "owner", tier: "owner" as const };

    // 1st call -> pending_approval with token
    const first = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { amountUsd: 250, recipient: "Landlord" },
      principal: owner,
    });
    expect(first.status).toBe("pending_approval");
    if (first.status !== "pending_approval") throw new Error("Expected pending");

    // Re-trying before settlement stays pending
    const stillPending = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { amountUsd: 250, recipient: "Landlord" },
      principal: owner,
      approvedToken: first.approvalToken,
    });
    expect(stillPending.status).toBe("pending_approval");

    // Settle positively -> executes cleanly
    expect(approvalGate.settle(first.approvalToken, true)).toBe(true);
    const executed = await rt.invoke<string>({
      toolName: "bank.transfer",
      args: { amountUsd: 250, recipient: "Landlord" },
      principal: owner,
      approvedToken: first.approvalToken,
    });
    expect(executed.status).toBe("ok");
    if (executed.status === "ok") {
      expect(executed.output).toBe("Transferred $250 to Landlord");
    }
  });

  it("denies execution when owner rejects the approval token or passes a mismatched token", async () => {
    const approvalGate = new InMemoryApprovalGate();
    const rt = new ToolRuntime({ approvalGate });
    rt.register(deleteRepoTool);

    const staff = { id: "contact:staff-ops", tier: "staff" as const };
    const req = await rt.invoke({
      toolName: "repo.delete",
      args: { repo: "legacy-app" },
      principal: staff,
    });
    if (req.status !== "pending_approval") throw new Error("Expected pending");

    // Owner denies
    approvalGate.settle(req.approvalToken, false);
    const denied = await rt.invoke({
      toolName: "repo.delete",
      args: { repo: "legacy-app" },
      principal: staff,
      approvedToken: req.approvalToken,
    });
    expect(denied.status).toBe("denied");
    if (denied.status === "denied") {
      expect(denied.outcome).toBe("denied_approval");
    }

    // Unknown token
    const bogus = await rt.invoke({
      toolName: "repo.delete",
      args: { repo: "legacy-app" },
      principal: staff,
      approvedToken: "APRV-999",
    });
    expect(bogus.status).toBe("denied");
  });

  it("rejects cross-tool approval-token replay attacks", async () => {
    const approvalGate = new InMemoryApprovalGate();
    const rt = new ToolRuntime({ approvalGate });
    rt.register(deleteRepoTool);
    rt.register(wireTransferTool);

    const owner = { id: "owner", tier: "owner" as const };
    const repoPending = await rt.invoke({
      toolName: "repo.delete",
      args: { repo: "sandbox" },
      principal: owner,
    });
    if (repoPending.status !== "pending_approval") throw new Error("Expected pending");
    approvalGate.settle(repoPending.approvalToken, true);

    // Attempt to reuse repo.delete's approved token to authorize bank.transfer!
    const hijack = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 9999, recipient: "Attacker" },
      principal: owner,
      approvedToken: repoPending.approvalToken,
    });
    expect(hijack.status).toBe("denied");
    if (hijack.status === "denied") {
      expect(hijack.outcome).toBe("denied_approval");
    }
  });

  it("binds an approval to canonical arguments and consumes the token once", async () => {
    const approvalGate = new InMemoryApprovalGate();
    const rt = new ToolRuntime({ approvalGate });
    rt.register(wireTransferTool);
    rt.register(deleteRepoTool);
    const owner = { id: "owner", tier: "owner" as const };
    const request = { amountUsd: 250, recipient: "Landlord" };

    const pending = await rt.invoke({ toolName: "bank.transfer", args: request, principal: owner });
    if (pending.status !== "pending_approval") throw new Error("Expected pending approval");
    expect(pending.approvalToken).toMatch(/^APRV-[A-Za-z0-9_-]{43}$/);
    expect(approvalGate.settle(pending.approvalToken, true)).toBe(true);
    const otherPending = await rt.invoke({ toolName: "repo.delete", args: { repo: "secondary" }, principal: owner });
    expect(otherPending.status).toBe("pending_approval");

    const changed = await rt.invoke({
      toolName: "bank.transfer",
      args: { recipient: "Attacker", amountUsd: 9_999 },
      principal: owner,
      approvedToken: pending.approvalToken,
    });
    expect(changed.status).toBe("denied");
    if (changed.status === "denied") expect(changed.outcome).toBe("denied_approval");

    // Key order is not semantically meaningful; the exact approved request still runs once.
    const approved = await rt.invoke({
      toolName: "bank.transfer",
      args: { recipient: "Landlord", amountUsd: 250 },
      principal: owner,
      approvedToken: pending.approvalToken,
    });
    expect(approved.status).toBe("ok");

    const replay = await rt.invoke({
      toolName: "bank.transfer",
      args: request,
      principal: owner,
      approvedToken: pending.approvalToken,
    });
    expect(replay.status).toBe("denied");
    if (replay.status === "denied") expect(replay.outcome).toBe("denied_approval");
  });

  it("expires pending approval tokens and rejects cyclic arguments without execution", async () => {
    let now = 1_000;
    const approvalGate = new InMemoryApprovalGate({ ttlMs: 50, nowMs: () => now });
    const rt = new ToolRuntime({ approvalGate, nowMs: () => now });
    rt.register(wireTransferTool);
    const owner = { id: "owner", tier: "owner" as const };

    const pending = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 10, recipient: "Fixture" },
      principal: owner,
    });
    if (pending.status !== "pending_approval") throw new Error("Expected pending approval");
    now += 50;
    expect(approvalGate.settle(pending.approvalToken, true)).toBe(false);
    const expired = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 10, recipient: "Fixture" },
      principal: owner,
      approvedToken: pending.approvalToken,
    });
    expect(expired.status).toBe("denied");
    if (expired.status === "denied") expect(expired.reason).toContain("expired");

    const circular: Record<string, unknown> = { amountUsd: 10, recipient: "Fixture" };
    circular.self = circular;
    const invalid = await rt.invoke({ toolName: "bank.transfer", args: circular, principal: owner });
    expect(invalid.status).toBe("denied");
    if (invalid.status === "denied") expect(invalid.outcome).toBe("denied_approval");
    expect(rt.getSpentUsd()).toBe(0);
  });

  it("enforces cumulative maxBudgetUsd ceiling and charges 0 on denied/failed calls", async () => {
    const rt = new ToolRuntime({ maxBudgetUsd: 0.025 });
    rt.register(readCalendarTool); // $0.01 each

    const owner = { id: "owner", tier: "owner" as const };
    expect((await rt.invoke({ toolName: "calendar.read", args: { date: "1" }, principal: owner })).status).toBe("ok");
    expect((await rt.invoke({ toolName: "calendar.read", args: { date: "2" }, principal: owner })).status).toBe("ok");
    expect(rt.getSpentUsd()).toBe(0.02);

    // 3rd call ($0.02 + $0.01 = $0.03 > $0.025) must be blocked by budget gate
    const third = await rt.invoke({ toolName: "calendar.read", args: { date: "3" }, principal: owner });
    expect(third.status).toBe("denied");
    if (third.status === "denied") {
      expect(third.outcome).toBe("denied_budget");
    }
    expect(rt.getSpentUsd()).toBe(0.02);
  });

  it("records a complete, monotonically sequenced audit trail across every outcome type", async () => {
    let clockMs = 5_000;
    const approvalGate = new InMemoryApprovalGate();
    const rt = new ToolRuntime({
      approvalGate,
      maxBudgetUsd: 0.6,
      nowMs: () => {
        clockMs += 10;
        return clockMs;
      },
    });

    rt.register(readCalendarTool);
    rt.register(wireTransferTool);
    rt.register({
      name: "flaky.tool",
      description: "Throws runtime error",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0.05,
      approvalRequirement: "none",
      execute: async () => {
        throw new Error("Simulated upstream timeout");
      },
    });

    // 1. Unregistered tool -> execution_error
    await rt.invoke({ toolName: "missing.tool", args: {}, principal: { id: "owner", tier: "owner" } });
    // 2. Policy denial -> denied_policy
    await rt.invoke({ toolName: "calendar.read", args: { date: "x" }, principal: { id: "s", tier: "stranger" } });
    // 3. Pending approval -> pending_approval
    const pend = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 10, recipient: "A" },
      principal: { id: "owner", tier: "owner" },
    });
    // 4. Approved execution -> executed
    if (pend.status === "pending_approval") {
      approvalGate.settle(pend.approvalToken, true);
      await rt.invoke({
        toolName: "bank.transfer",
        args: { amountUsd: 10, recipient: "A" },
        principal: { id: "owner", tier: "owner" },
        approvedToken: pend.approvalToken,
      });
    }
    // 5. Budget denial ($0.25 spent + $0.25 = $0.50 ok, next $0.25 > $0.50 -> denied_budget)
    const pend2 = await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 20, recipient: "B" },
      principal: { id: "owner", tier: "owner" },
    });
    if (pend2.status === "pending_approval") {
      approvalGate.settle(pend2.approvalToken, true);
      await rt.invoke({
        toolName: "bank.transfer",
        args: { amountUsd: 20, recipient: "B" },
        principal: { id: "owner", tier: "owner" },
        approvedToken: pend2.approvalToken,
      });
    }
    await rt.invoke({
      toolName: "bank.transfer",
      args: { amountUsd: 30, recipient: "C" },
      principal: { id: "owner", tier: "owner" },
    });
    // 6. Thrown tool exception -> execution_error (0 charged)
    await rt.invoke({ toolName: "flaky.tool", args: {}, principal: { id: "owner", tier: "owner" } });

    const log = rt.getAuditLog();
    expect(log).toHaveLength(8);
    expect(log.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(log.map((e) => e.outcome)).toEqual([
      "execution_error",
      "denied_policy",
      "pending_approval",
      "executed",
      "pending_approval",
      "executed",
      "denied_budget",
      "execution_error",
    ]);
  });
});

// ---------------------------------------------------------------------------
// 2. MockBrowserAdapter: Accessibility Refs, Action Cache & Stale-Ref Self-Healing
// ---------------------------------------------------------------------------

describe("MockBrowserAdapter: accessibility snapshots, action caching, and stale-ref self-healing", () => {
  it("produces accessibility snapshots with @eN refs and supports ref-based type, click, and read", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://flights.example/search", "Flight Search", [
      { role: "textbox", name: "Origin", value: "" },
      { role: "textbox", name: "Destination", value: "" },
      { role: "button", name: "Search Flights" },
    ]);

    const snap = await browser.navigate("https://flights.example/search");
    expect(snap.elements.map((e) => e.ref)).toEqual(["@e1", "@e2", "@e3"]);

    const typed1 = await browser.type("@e1", "JFK");
    expect(typed1.healedFromStaleRef).toBe(false);
    expect(typed1.value).toBe("JFK");

    const readBack = await browser.read("@e1");
    expect(readBack.value).toBe("JFK");

    const clicked = await browser.click("@e3");
    expect(clicked.ok).toBe(true);
  });

  it("self-heals automatically via re-snapshot when a DOM banner insertion shifts @eN indices", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://checkout.example", "Checkout", [
      { role: "textbox", name: "Promo Code", value: "" },
      { role: "button", name: "Place Order" },
    ]);

    const initial = await browser.navigate("https://checkout.example");
    const placeOrderRef = initial.elements.find((e) => e.name === "Place Order")!.ref;
    expect(placeOrderRef).toBe("@e2");

    // Simulate async cookie/promo banner prepended at top of DOM -> "Place Order" shifts from @e2 to @e3!
    browser.mutateDom((els) => [
      { role: "heading", name: "Limited Time Sale Banner" },
      ...els,
    ]);

    // Agent calls click("@e2") using the STALE ref from the earlier snapshot
    const healed = await browser.click("@e2");
    expect(healed.ok).toBe(true);
    expect(healed.healedFromStaleRef).toBe(true);
    expect(healed.resolvedRef).toBe("@e3");
  });

  it("caches semantic selectors across repeated actions and tracks cache hits", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://app.example", "Dashboard", [
      { role: "button", name: "Refresh Metrics" },
    ]);

    await browser.navigate("https://app.example");
    const first = await browser.click("@e1");
    expect(first.usedCachedSelector).toBe(false);

    const second = await browser.click("@e1");
    expect(second.usedCachedSelector).toBe(true);
  });

  it("fails clearly when self-healing re-snapshot finds the target element was removed from DOM", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://modal.example", "Modal", [
      { role: "button", name: "Confirm Modal" },
    ]);

    await browser.navigate("https://modal.example");
    // Remove button completely
    browser.mutateDom(() => [{ role: "text", name: "Modal closed" }]);

    await expect(browser.click("@e1")).rejects.toThrow(/Self-healing re-snapshot failed/);
  });

  it("rejects clicking or typing into a disabled element", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://form.example", "Form", [
      { role: "button", name: "Submit", disabled: true },
      { role: "textbox", name: "Locked Input", disabled: true },
    ]);

    await browser.navigate("https://form.example");
    await expect(browser.click("@e1")).rejects.toThrow(/disabled/);
    await expect(browser.type("@e2", "hello")).rejects.toThrow(/disabled/);
  });

  it("rejects completely unknown refs when no prior snapshot or semanticHint exists", async () => {
    const browser = new MockBrowserAdapter();
    await browser.navigate("about:blank");
    await expect(browser.click("@e99")).rejects.toThrow(/Stale or unknown browser element ref/);
  });
});

// ---------------------------------------------------------------------------
// 3. MockExecAdapter: Sandboxed Runner Contract (Jail, Allowlist, Timeout, Cap, No-Net)
// ---------------------------------------------------------------------------

describe("MockExecAdapter: cwd jail, allowlist, timeout, output cap, and no-network default", () => {
  it("runs allowlisted commands inside jailRoot cleanly", async () => {
    const exec = new MockExecAdapter({ jailRoot: "/workspace/project" });
    const res = await exec.run({
      binary: "echo",
      args: ["hello", "world"],
      cwd: "/workspace/project/packages",
    });
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toBe("hello world");
    expect(res.blockedReason).toBeUndefined();
  });

  it("blocks cwd path traversal escaping jailRoot ('../../etc')", async () => {
    const exec = new MockExecAdapter({ jailRoot: "/workspace/project" });
    const escaped = await exec.run({
      binary: "ls",
      cwd: "/workspace/project/../../etc",
    });
    expect(escaped.exitCode).toBe(126);
    expect(escaped.blockedReason).toBe("cwd_jail_violation");
  });

  it("blocks unlisted binaries and path-injected binaries ('rm', '/bin/sh')", async () => {
    const exec = new MockExecAdapter({ allowedBinaries: ["git", "node"] });

    const rmRes = await exec.run({ binary: "rm", args: ["-rf", "."] });
    expect(rmRes.exitCode).toBe(127);
    expect(rmRes.blockedReason).toBe("binary_not_allowed");

    const slashRes = await exec.run({ binary: "/usr/bin/node", args: ["-v"] });
    expect(slashRes.exitCode).toBe(127);
    expect(slashRes.blockedReason).toBe("binary_not_allowed");
  });

  it("blocks commands requiring network by default unless explicitly overridden", async () => {
    const exec = new MockExecAdapter();

    const blocked = await exec.run({
      binary: "git",
      args: ["fetch", "origin"],
      requiresNetwork: true,
    });
    expect(blocked.exitCode).toBe(125);
    expect(blocked.blockedReason).toBe("network_disabled");

    const overridden = await exec.run({
      binary: "git",
      args: ["fetch", "origin"],
      requiresNetwork: true,
      allowNetworkOverride: true,
    });
    expect(overridden.exitCode).toBe(0);
  });

  it("enforces command timeoutMs and sets timedOut: true", async () => {
    const exec = new MockExecAdapter({ defaultTimeoutMs: 1_000 });
    exec.scriptCommand("node", () => ({
      stdout: "partial log...",
      simulatedDurationMs: 2_500,
    }));

    const res = await exec.run({ binary: "node", args: ["heavy.js"], timeoutMs: 500 });
    expect(res.timedOut).toBe(true);
    expect(res.exitCode).toBe(124);
    expect(res.stderr).toContain("Timed out after 500ms");
  });

  it("truncates stdout/stderr exceeding maxOutputBytes and sets truncated: true", async () => {
    const exec = new MockExecAdapter({ maxOutputBytes: 32 });
    exec.scriptCommand("cat", () => ({
      stdout: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-EXTRA-TAIL",
    }));

    const res = await exec.run({ binary: "cat", args: ["big.log"] });
    expect(res.exitCode).toBe(0);
    expect(res.truncated).toBe(true);
    expect(Buffer.byteLength(res.stdout, "utf8")).toBe(32);
    expect(res.stdout).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ012345");
  });

  it("wires MockBrowserAdapter and MockExecAdapter seamlessly inside ToolRuntime ToolSpecs", async () => {
    const browser = new MockBrowserAdapter();
    browser.registerPage("https://docs.example", "Docs", [
      { role: "heading", name: "API Reference v3" },
    ]);
    const exec = new MockExecAdapter();

    const rt = new ToolRuntime();
    rt.register({
      name: "browser.read_heading",
      description: "Navigate and read first heading",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0.01,
      approvalRequirement: "none",
      execute: async (args: { url: string }) => {
        const snap = await browser.navigate(args.url);
        const readRes = await browser.read(snap.elements[0]!.ref);
        return readRes.value;
      },
    });
    rt.register({
      name: "exec.safe_echo",
      description: "Run sandboxed echo",
      riskLevel: "medium",
      requiredTier: "owner",
      budgetCostUsd: 0.01,
      approvalRequirement: "none",
      execute: async (args: { msg: string }) => {
        const out = await exec.run({ binary: "echo", args: [args.msg] });
        return out.stdout;
      },
    });

    const bRes = await rt.invoke<string>({
      toolName: "browser.read_heading",
      args: { url: "https://docs.example" },
      principal: { id: "owner", tier: "owner" },
    });
    const eRes = await rt.invoke<string>({
      toolName: "exec.safe_echo",
      args: { msg: "sandbox-verified" },
      principal: { id: "owner", tier: "owner" },
    });

    expect(bRes).toEqual({ status: "ok", callId: "call-1", output: "API Reference v3", costChargedUsd: 0.01 });
    expect(eRes).toEqual({ status: "ok", callId: "call-2", output: "sandbox-verified", costChargedUsd: 0.01 });
  });
});
