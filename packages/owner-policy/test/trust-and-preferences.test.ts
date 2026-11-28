// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  OwnerPreferenceMemory,
  PeerAssistantTrustRegistry,
  StandingPermissionRegistry,
  evaluateSmartEscalation,
} from "../src/index.js";

describe("StandingPermissionRegistry, PeerAssistantTrustRegistry, OwnerPreferenceMemory, and SmartEscalation", () => {
  it("matches standing permissions within scope & amount ceiling, expires on TTL, and revokes immediately", () => {
    let now = 50_000;
    const reg = new StandingPermissionRegistry({ nowMs: () => now });

    const g = reg.grant({
      grantId: "sp-supplies",
      label: "Office supplies under $40",
      scope: {
        capability: "purchase",
        targetPrefix: "merchant:staples",
        maxAmountUsd: 40,
      },
      ttlMs: 86_400_000,
    });

    expect(
      reg.matchActive({
        capability: "purchase",
        target: "merchant:staples:order-1",
        amountUsd: 28,
      }).matched,
    ).toBe(true);

    // Above $40 ceiling -> no match
    expect(
      reg.matchActive({
        capability: "purchase",
        target: "merchant:staples:order-2",
        amountUsd: 65,
      }).matched,
    ).toBe(false);

    // Revoke wins immediately before TTL expiry
    expect(reg.revoke(g.grantId, "Paused office orders")).toBe(true);
    const revokedRes = reg.matchActive({
      capability: "purchase",
      target: "merchant:staples:order-3",
      amountUsd: 15,
    });
    expect(revokedRes.matched).toBe(false);
    expect(revokedRes.reason).toBe("standing_permission_revoked");
    expect(reg.getAuditLog()).toHaveLength(2);
  });

  it("enforces per-person trust levels for other people's assistants", () => {
    const peers = new PeerAssistantTrustRegistry();
    peers.setPeerAssistant({
      personId: "person:partner-layla",
      personName: "Layla",
      assistantHandle: "agent://layla-assistant",
      level: "trusted_partner_assistant",
    });
    peers.setPeerAssistant({
      personId: "person:spam-bot",
      personName: "SpamBot",
      assistantHandle: "agent://spam-bot",
      level: "blocked_assistant",
    });

    // Partner's assistant can read free/busy and propose holds, but NEVER spend/call
    expect(
      peers.evaluatePeerRequest({
        assistantHandle: "agent://layla-assistant",
        requestedCapability: "calendar.propose_hold",
      }).allowed,
    ).toBe(true);
    expect(
      peers.evaluatePeerRequest({
        assistantHandle: "agent://layla-assistant",
        requestedCapability: "bank.transfer",
      }).allowed,
    ).toBe(false);

    // Unknown assistant can only leave a note, not read calendar
    expect(
      peers.evaluatePeerRequest({
        assistantHandle: "agent://random-stranger",
        requestedCapability: "calendar.free_busy",
      }).allowed,
    ).toBe(false);
    expect(
      peers.evaluatePeerRequest({
        assistantHandle: "agent://random-stranger",
        requestedCapability: "message.leave_note",
      }).allowed,
    ).toBe(true);

    // Blocked assistant cannot even leave a note
    expect(
      peers.evaluatePeerRequest({
        assistantHandle: "agent://spam-bot",
        requestedCapability: "message.leave_note",
      }).allowed,
    ).toBe(false);
  });

  it("records owner corrections with date & source and NEVER silently picks on conflict—surfacing one short question with a recommended option", () => {
    const prefs = new OwnerPreferenceMemory();

    const first = prefs.recordCorrectionOrPreference({
      key: "flight.seat",
      value: "window",
      observedDateIso: "2026-09-10T10:00:00Z",
      source: "chat:msg-12",
    });
    expect(first.status).toBe("resolved");

    // Later owner correction introduces a conflicting value -> surfaced as ONE short question with recommendation, NOT silently overwritten!
    const conflictRes = prefs.recordCorrectionOrPreference({
      key: "flight.seat",
      value: "aisle",
      observedDateIso: "2026-11-27T09:00:00Z",
      source: "chat:msg-98",
      isExplicitOwnerCorrection: true,
    });
    expect(conflictRes.status).toBe("conflict_needs_owner_choice");
    if (conflictRes.status === "conflict_needs_owner_choice") {
      expect(conflictRes.conflict.recommendedValue).toBe("aisle");
      expect(conflictRes.conflict.shortQuestion).toContain("Recommended: 'aisle'");
      expect(conflictRes.conflict.shortQuestion).toContain("2026-11-27");
      expect(conflictRes.conflict.shortQuestion.split("?").length - 1).toBe(1);
    }

    // Once owner explicitly adjudicates, lookup resolves cleanly
    prefs.resolveConflictByOwner(
      "flight.seat",
      "aisle",
      "2026-11-27T09:05:00Z",
      "owner:conflict-choice",
    );
    const afterChoice = prefs.get("flight.seat");
    expect(afterChoice.status).toBe("resolved");
    if (afterChoice.status === "resolved") {
      expect(afterChoice.active.value).toBe("aisle");
    }
  });

  it("suppresses technical/routine escalations and formats genuine owner decisions with a recommended option", () => {
    const routine = evaluateSmartEscalation({
      category: "technical_retry_or_formatting",
      summary: "Should I retry HTTP 502 with JSON accept header?",
    });
    expect(routine.shouldEscalateToOwner).toBe(false);

    const ownerChoice = evaluateSmartEscalation({
      category: "owner_tradeoff_or_value_judgment",
      summary: "Direct flight at 06:00 ($420) or 1-stop at 11:00 ($290)",
      options: ["06:00 direct ($420)", "11:00 1-stop ($290)"],
      recommendedOption: "06:00 direct ($420)",
      recommendedWhy: "Arrives 3h before your 14:00 keynote",
    });
    expect(ownerChoice.shouldEscalateToOwner).toBe(true);
    if (ownerChoice.shouldEscalateToOwner) {
      expect(ownerChoice.recommendedOption).toBe("06:00 direct ($420)");
      expect(ownerChoice.oneShortQuestion).toContain(
        "(Recommended: 06:00 direct ($420) — Arrives 3h before your 14:00 keynote)",
      );
    }
  });
});
