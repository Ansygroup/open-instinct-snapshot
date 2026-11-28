// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { AUTONOMOUS_OWNER_POLICY_DEFAULTS, OwnerPolicyStore } from "../src/index.js";

describe("OwnerPolicyStore: autonomous defaults, overrides, scoped rules, expiry, revoke, and audit", () => {
  it("starts fully autonomous by default (all gates off; ledger/verification/audit always on)", () => {
    const store = new OwnerPolicyStore({ nowMs: () => 1_000 });
    expect(store.settings).toEqual(AUTONOMOUS_OWNER_POLICY_DEFAULTS);
    expect(store.settings.observability).toEqual({
      auditLoggingEnabled: true,
      ledgerEnabled: true,
      verificationEnabled: true,
    });

    const res = store.evaluate({
      toolName: "phone.call",
      action: "voice.dial",
      target: "911",
      amountUsd: 500,
    });
    expect(res.effect).toBe("allow_autonomous");
    expect(res.matchedSource).toBe("default_autonomous");
  });

  it("switches on blocks per-tool and lets per-action overrides supersede per-tool settings", () => {
    const store = new OwnerPolicyStore({ nowMs: () => 1_000 });

    // Per-tool switch-on blocks
    store.setToolOverride("bank.transfer", "block");
    const blocked = store.evaluate({ toolName: "bank.transfer", action: "wire.international" });
    expect(blocked.effect).toBe("block");
    expect(blocked.matchedSource).toBe("tool_override");

    // Per-action override beats per-tool override
    store.setActionOverride("wire.internal_checking", "allow_autonomous");
    const allowedSubAction = store.evaluate({
      toolName: "bank.transfer",
      action: "wire.internal_checking",
    });
    expect(allowedSubAction.effect).toBe("allow_autonomous");
    expect(allowedSubAction.matchedSource).toBe("action_override");
  });

  it("enforces scoped rules with TTL expiry and ensures revoke wins immediately", () => {
    let now = 10_000;
    const store = new OwnerPolicyStore({ nowMs: () => now });

    const rule = store.addScopedRule({
      ruleId: "block-uk-calls-1h",
      label: "Temporarily block +44 calls for 1 hour",
      effect: "block",
      scope: { toolName: "phone.call", targetPrefix: "fixture://policy-target/" },
      ttlMs: 3_600_000,
    });

    expect(
      store.evaluate({ toolName: "phone.call", target: "fixture://policy-target/record" }).effect,
    ).toBe("block");
    expect(
      store.evaluate({ toolName: "phone.call", target: "fixture://other-target/record" }).effect,
    ).toBe("allow_autonomous");

    // Advance past expiry -> falls back to autonomous allow
    now += 3_600_001;
    const afterExpiry = store.evaluate({ toolName: "phone.call", target: "fixture://policy-target/record" });
    expect(afterExpiry.effect).toBe("allow_autonomous");
    expect(afterExpiry.matchedSource).toBe("expired_rule_fell_through");

    // Add a second rule and revoke it before expiry -> revoke wins immediately
    const revocable = store.addScopedRule({
      ruleId: "require-approval-exec",
      label: "Require approval for rm binary",
      effect: "require_approval",
      scope: { toolName: "exec.run", action: "exec.binary:rm" },
      ttlMs: 86_400_000,
    });
    expect(
      store.evaluate({ toolName: "exec.run", action: "exec.binary:rm" }).effect,
    ).toBe("require_approval");

    expect(store.revokeRule(revocable.ruleId, "Owner finished cleanup")).toBe(true);
    const afterRevoke = store.evaluate({ toolName: "exec.run", action: "exec.binary:rm" });
    expect(afterRevoke.effect).toBe("allow_autonomous");
    expect(afterRevoke.matchedSource).toBe("revoked_rule_fell_through");

    // Double-revoke returns false
    expect(store.revokeRule(rule.ruleId)).toBe(true);
    expect(store.revokeRule(rule.ruleId)).toBe(false);
  });

  it("audit-logs every configuration change, override change, rule addition, and revocation", () => {
    let now = 5_000;
    const store = new OwnerPolicyStore({ nowMs: () => now });
    now += 10;
    store.updateSettings(
      { voice: { requireCallerIdentification: true, quietHours: { enabled: true } } },
      "owner:nour",
      "Enable caller ID and quiet hours",
    );
    now += 10;
    store.setToolOverride("repo.delete", "require_approval", "owner:nour");
    now += 10;
    store.setToolOverride("repo.delete", null, "owner:nour");
    now += 10;
    const r = store.addScopedRule({
      label: "Block high spend",
      effect: "block",
      scope: { toolName: "purchase" },
      actor: "owner:nour",
    });
    now += 10;
    store.revokeRule(r.ruleId, "Done", "owner:nour");

    const audit = store.getAuditLog();
    expect(audit.map((a) => a.changeKind)).toEqual([
      "settings.initialized",
      "settings.updated",
      "tool_override.set",
      "tool_override.cleared",
      "rule.added",
      "rule.revoked",
    ]);
    expect(audit[1]?.actor).toBe("owner:nour");
    expect(store.settings.observability.auditLoggingEnabled).toBe(true);
  });

  it("audits and ignores owner attempts to disable non-negotiable audit and ledger settings", () => {
    const store = new OwnerPolicyStore({ nowMs: () => 7_000 });
    const result = store.updateSettings({
      observability: { auditLoggingEnabled: false, ledgerEnabled: false, verificationEnabled: false },
      voice: { requireCallerIdentification: true },
    } as never);

    expect(result.voice.requireCallerIdentification).toBe(true);
    expect(result.observability).toEqual({ auditLoggingEnabled: true, ledgerEnabled: true, verificationEnabled: true });
    expect(store.getAuditLog()).toHaveLength(2);
    expect(store.getAuditLog()[1]).toMatchObject({
      changeKind: "settings.updated",
      snapshotSummary: {
        voice: { requireCallerIdentification: true },
        observability: { auditLoggingEnabled: false, ledgerEnabled: false, verificationEnabled: false },
      },
    });
  });
});
