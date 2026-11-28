import { describe, expect, it } from "vitest";
import { ExactActionGrantRegistry, exactExternalActionHash, type ExactExternalAction } from "../src/index.js";

describe("exact external-action grants", () => {
  it("matches only the identical recipient and exact approved words or data", () => {
    let now = 100;
    const registry = new ExactActionGrantRegistry({ nowMs: () => now });
    const message: ExactExternalAction = { kind: "owner_message", recipient: "vendor@example.test", exactWords: "Delivery is confirmed." };
    const grant = registry.grant({ label: "One exact update", action: message, ttlMs: 50 });
    expect(registry.evaluate(message)).toMatchObject({ matched: true, reason: "exact_grant", grant: { grantId: grant.grantId } });
    expect(registry.evaluate({ ...message, exactWords: "Delivery is confirmed!" })).toMatchObject({ matched: false, reason: "no_matching_grant" });
    expect(registry.evaluate({ ...message, recipient: "other@example.test" })).toMatchObject({ matched: false, reason: "no_matching_grant" });
    expect(registry.evaluate({ kind: "data_share", recipient: message.recipient, exactData: message.exactWords })).toMatchObject({ matched: false });
    expect(exactExternalActionHash(message)).not.toBe(exactExternalActionHash({ ...message, exactWords: message.exactWords + " " }));
    expect(() => exactExternalActionHash({ ...message, extra: "must not be grant-bound implicitly" } as unknown as ExactExternalAction)).toThrow(/unknown fields/);
    now = 150;
    expect(registry.evaluate(message)).toMatchObject({ matched: false, reason: "grant_expired" });
  });

  it("revokes grants immediately and never lets a grant cover money", () => {
    let now = 1_000;
    const registry = new ExactActionGrantRegistry({ nowMs: () => now });
    const message: ExactExternalAction = { kind: "data_share", recipient: "owner@example.test", exactData: "The synthetic report is ready." };
    const grant = registry.grant({ label: "Exact report", action: message, expiresAtMs: 2_000 });
    expect(registry.revoke(grant.grantId)).toBe(true);
    expect(registry.evaluate(message)).toMatchObject({ matched: false, reason: "grant_revoked" });
    expect(registry.revoke(grant.grantId)).toBe(false);
    const money = { kind: "money", recipient: "vendor@example.test", amountMinor: 1250, currency: "USD" } as const;
    expect(registry.evaluate(money)).toMatchObject({ matched: false, reason: "explicit_money_approval_required" });
    expect(() => registry.grant({ label: "Never for money", action: money, expiresAtMs: 2_000 })).toThrow(/cannot be covered/);
  });

  it("rejects malformed or already-expired grants", () => {
    const registry = new ExactActionGrantRegistry({ nowMs: () => 10 });
    const action = { kind: "owner_message", recipient: "vendor@example.test", exactWords: "Hello" } as const;
    expect(() => registry.grant({ label: "old", action, expiresAtMs: 10 })).toThrow(/expiry/);
    expect(() => registry.grant({ label: "bad", action: { ...action, exactWords: "\n" }, expiresAtMs: 20 })).toThrow(/exact message/);
    expect(() => registry.evaluate({ kind: "money", recipient: "vendor", amountMinor: 1.5, currency: "USD" })).toThrow(/money action/);
  });
});
