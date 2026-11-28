// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  AnticipationEngine,
  CostAwareController,
  MessagePressureController,
  runWithFailureAwareRouting,
} from "../src/index.js";

describe("MessagePressureController: owner-configurable ping budget, batching, and owner-timezone quiet hours", () => {
  it("delivers immediately under autonomous defaults, and batches non-urgent pings during owner quiet hours or ping-budget exhaustion when switched on", () => {
    // 2026-11-27T00:30:00Z = 02:30 AM Africa/Cairo
    let now = Date.parse("2026-11-27T00:30:00.000Z");
    const ctrl = new MessagePressureController({ nowMs: () => now });

    // Default = all restrictions off -> delivers immediately even at 02:30 AM
    expect(ctrl.submit({ id: "m1", text: "Package shipped" }).action).toBe(
      "sent_immediately",
    );

    // Owner enables quiet hours in Africa/Cairo (22:00..08:00) and ping budget = 2/hour
    ctrl.updateSettings({
      quietHoursEnabled: true,
      ownerTimeZone: "Africa/Cairo",
      enforcePingBudget: true,
      maxPingsPerWindow: 2,
    });

    // Non-urgent background update during quiet hours is batched
    const q1 = ctrl.submit({ id: "m2", text: "Newsletter archived" });
    expect(q1).toEqual({
      action: "batched_for_digest",
      reason: "quiet_hours",
      queuedCount: 1,
    });

    // Direct reply to owner ALWAYS delivers immediately even during quiet hours!
    const direct = ctrl.submit({
      id: "m3",
      text: "Gate B4 confirmed",
      directReplyToOwner: true,
    });
    expect(direct.action).toBe("sent_immediately");

    // Move to daytime (10:30Z = 12:30 PM Cairo) and flush digest
    now = Date.parse("2026-11-27T10:30:00.000Z");
    const flushed = ctrl.flushDigest();
    expect(flushed.count).toBe(1);
    expect(flushed.digestText).toContain("1. Newsletter archived");

    // Send 1 more daytime ping (reaching maxPingsPerWindow=2 within the hour), next non-urgent ping is batched!
    expect(ctrl.submit({ id: "m4", text: "CI green" }).action).toBe("sent_immediately");
    expect(ctrl.submit({ id: "m5", text: "Low-priority note" })).toEqual({
      action: "batched_for_digest",
      reason: "ping_budget_exhausted",
      queuedCount: 1,
    });
  });
});

describe("AnticipationEngine, FailureAwareRouting, and CostAwareController", () => {
  it("pre-runs investigations on likely next asks and holds them silently until the right moment", async () => {
    let now = 10_000;
    const ant = new AnticipationEngine({ nowMs: () => now });

    await ant.preRunAndHold({
      topicKey: "flight:MS777:baggage",
      triggerCondition: "owner_lands_or_asks_baggage",
      ttlMs: 60_000,
      investigate: async () => "Carousel 4, Terminal 3",
    });

    expect(ant.getHeldCount()).toBe(1);

    // Owner asks at t=25_000 -> released immediately from pre-warmed hold
    now = 25_000;
    const released = ant.releaseAtRightMoment("flight:MS777:baggage");
    expect(released?.summary).toBe("Carousel 4, Terminal 3");
    expect(ant.getHeldCount()).toBe(0);
  });

  it("retries within bounded retry budget, tries at most ONE safe alternative, then stops and reports cleanly", async () => {
    let primaryCalls = 0;
    let altCalls = 0;

    const recovered = await runWithFailureAwareRouting({
      taskName: "fetch-itinerary",
      primaryRetryBudget: 1,
      primary: {
        id: "imap-fast",
        run: async () => {
          primaryCalls += 1;
          throw new Error("imap_503");
        },
      },
      safeAlternative: {
        id: "browser-webmail-readonly",
        run: async () => {
          altCalls += 1;
          return "Itinerary: CAI -> LHR";
        },
      },
    });

    expect(primaryCalls).toBe(2); // 1 initial + 1 retry
    expect(altCalls).toBe(1);
    expect(recovered).toEqual({
      status: "succeeded",
      usedRouteId: "browser-webmail-readonly",
      usedAlternative: true,
      attemptsUsed: 3,
      output: "Itinerary: CAI -> LHR",
    });

    // When both primary and the single safe alternative fail, it stops and reports
    const stopped = await runWithFailureAwareRouting({
      taskName: "sync-crm",
      primaryRetryBudget: 0,
      primary: {
        id: "crm-api",
        run: async () => {
          throw new Error("timeout");
        },
      },
      safeAlternative: {
        id: "crm-export-cache",
        run: async () => {
          throw new Error("cache_miss");
        },
      },
    });

    expect(stopped.status).toBe("stopped_and_reported");
    if (stopped.status === "stopped_and_reported") {
      expect(stopped.attemptsUsed).toBe(2);
      expect(stopped.report).toContain("crm-api: timeout; crm-export-cache: cache_miss");
    }
  });

  it("throttles background work first when approaching daily budget and NEVER throttles direct owner requests", () => {
    const now = Date.parse("2026-11-27T12:00:00Z");
    const costCtrl = new CostAwareController(
      { dailyBudgetUsd: 1.0, backgroundThrottleFraction: 0.8 },
      { nowMs: () => now },
    );

    // Spend $0.75 on direct owner work -> still below $0.80 background threshold
    expect(costCtrl.admit("direct_owner_request", 0.75).allowed).toBe(true);

    // Background anticipation asking for $0.10 would push spend to $0.85 > $0.80 ceiling -> throttled!
    const bgDenied = costCtrl.admit("background_anticipation", 0.1);
    expect(bgDenied.allowed).toBe(false);
    expect(bgDenied.mode).toBe("throttled_background");

    // Direct owner request asking for $0.50 (pushing total to $1.25 > $1.00 daily budget) STILL succeeds!
    const ownerAdmitted = costCtrl.admit("direct_owner_request", 0.5);
    expect(ownerAdmitted.allowed).toBe(true);
    expect(ownerAdmitted.mode).toBe("economy_direct_owner");
  });
});
