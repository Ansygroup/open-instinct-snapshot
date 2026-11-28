// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { PermissionBroker, VirtualClock } from "../src/index.js";

describe("PermissionBroker wired to OwnerPolicyStore", () => {
  it("immediately marks requests allowed under autonomous defaults, and enforces token approval or blocks when owner switches rules on", () => {
    const clock = new VirtualClock(10_000, { autoAdvance: false });
    const ownerPolicy = new OwnerPolicyStore({ nowMs: () => clock.nowMs() });
    const broker = new PermissionBroker(clock, { ownerPolicy });

    // 1. Default autonomous: request is immediately allowed without needing a token
    const autoReq = broker.createRequest({
      agentId: "executor",
      capability: "email.send",
      summary: "Send update",
      payload: { action: "email.external", to: "team@acme.example" },
      riskTier: "high",
    });
    expect(autoReq.status).toBe("allowed");
    expect(autoReq.resolutionReason).toBe("allowed_autonomous_policy");

    // 2. Owner adds scoped rule requiring approval with 10s TTL, then revokes it
    const rule = ownerPolicy.addScopedRule({
      label: "Ask before external email",
      effect: "require_approval",
      scope: { toolName: "email.send" },
      ttlMs: 10_000,
    });

    const gatedReq = broker.createRequest({
      agentId: "executor",
      capability: "email.send",
      summary: "Send contract",
      payload: { action: "email.external" },
      riskTier: "high",
    });
    expect(gatedReq.status).toBe("pending");

    // Owner revokes the rule -> next request is back to autonomous allow immediately
    ownerPolicy.revokeRule(rule.ruleId, "No longer needed");
    const afterRevoke = broker.createRequest({
      agentId: "executor",
      capability: "email.send",
      summary: "Send follow-up",
      payload: { action: "email.external" },
      riskTier: "high",
    });
    expect(afterRevoke.status).toBe("allowed");
  });
});
