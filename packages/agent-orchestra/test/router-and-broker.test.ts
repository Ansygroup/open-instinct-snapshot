// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  FakeDecisionModel,
  PermissionBroker,
  TaskRouter,
  VirtualClock,
} from "../src/index.js";

describe("TaskRouter with FakeDecisionModel & lead-agent fallback", () => {
  it("routes directly to high-confidence specialist when FakeDecisionModel responds within timeout", async () => {
    const clock = new VirtualClock(1_000_000, { autoAdvance: true });
    const decisionModel = new FakeDecisionModel(
      [
        {
          match: "summarize inbox",
          delayMs: 25,
          prediction: {
            mode: "sequential",
            targetAgentId: "researcher",
            confidence: 0.92,
            reason: "Lightweight read-only inbox triage",
          },
        },
      ],
      (ms, signal) => clock.sleep(ms, signal),
    );

    const router = new TaskRouter({
      decisionModel,
      leadAgentId: "lead",
      minConfidence: 0.75,
      timeoutMs: 100,
    });

    const decision = await router.decideWithModel({ goal: "Please summarize inbox threads" });
    expect(decision.usedFallback).toBe(false);
    expect(decision.targetAgentId).toBe("researcher");
    expect(decision.confidence).toBe(0.92);
    expect(decision.steps?.[0]?.agentId).toBe("researcher");
  });

  it("falls back to lead agent on model timeout, model error, low confidence, or unknown target agent", async () => {
    const clock = new VirtualClock(1_000_000, { autoAdvance: true });
    const decisionModel = new FakeDecisionModel(
      [
        {
          match: "slow-query",
          delayMs: 500,
          prediction: {
            mode: "sequential",
            targetAgentId: "executor",
            confidence: 0.95,
            reason: "Too slow",
          },
        },
        {
          match: "crash-query",
          throwError: "router_rpc_failed",
        },
        {
          match: "unsure-query",
          prediction: {
            mode: "sequential",
            targetAgentId: "executor",
            confidence: 0.45,
            reason: "Ambiguous intent",
          },
        },
        {
          match: "ghost-agent",
          prediction: {
            mode: "sequential",
            targetAgentId: "non_existent_specialist",
            confidence: 0.99,
            reason: "Hallucinated specialist",
          },
        },
      ],
      (ms, signal) => clock.sleep(ms, signal),
    );

    const router = new TaskRouter({
      decisionModel,
      leadAgentId: "lead",
      minConfidence: 0.75,
      timeoutMs: 80,
      createTimeoutRace: async (work, timeoutMs) => {
        const abortCtrl = new AbortController();
        const timeoutPromise = clock
          .sleep(timeoutMs, undefined, { unref: true })
          .then(() => {
            abortCtrl.abort();
            return { timedOut: true as const };
          });
        return Promise.race([
          work(abortCtrl.signal).then((value) => ({ timedOut: false as const, value })),
          timeoutPromise,
        ]);
      },
    });

    const timedOut = await router.decideWithModel({ goal: "run slow-query now" });
    expect(timedOut.usedFallback).toBe(true);
    expect(timedOut.fallbackReason).toBe("model_timeout");
    expect(timedOut.targetAgentId).toBe("lead");

    const errored = await router.decideWithModel({ goal: "run crash-query now" });
    expect(errored.usedFallback).toBe(true);
    expect(errored.fallbackReason).toBe("model_error");
    expect(errored.targetAgentId).toBe("lead");

    const lowConf = await router.decideWithModel({ goal: "run unsure-query now" });
    expect(lowConf.usedFallback).toBe(true);
    expect(lowConf.fallbackReason).toBe("low_confidence");
    expect(lowConf.targetAgentId).toBe("lead");

    const badAgent = await router.decideWithModel({ goal: "run ghost-agent now" });
    expect(badAgent.usedFallback).toBe(true);
    expect(badAgent.fallbackReason).toBe("invalid_agent");
    expect(badAgent.targetAgentId).toBe("lead");
  });
});

describe("PermissionBroker: token-bound allow/deny requests, replay denial, payload binding, and timeouts", () => {
  it("approves valid explicit verb + exact token, rejects casual words, and strictly denies token replay", () => {
    const clock = new VirtualClock(2_000_000, { autoAdvance: false });
    const broker = new PermissionBroker(clock, { defaultTtlMs: 60_000 });

    const req = broker.createRequest({
      requestId: "req-mail-send",
      agentId: "executor",
      capability: "email.send",
      summary: "Send Q4 summary to finance@acme.example",
      payload: { to: "finance@acme.example", subject: "Q4 Summary" },
      riskTier: "medium",
      localeHint: "en",
    });

    expect(req.status).toBe("pending");
    expect(req.token).toHaveLength(4);

    // Casual word with token NEVER approves
    const casualAttempt = broker.resolveWithReply({
      requestId: req.requestId,
      ownerReplyText: `sounds good ${req.token}`,
    });
    expect(casualAttempt.ok).toBe(false);
    expect(casualAttempt.decision).toBe("deny");
    expect(casualAttempt.status).toBe("pending");

    // Valid explicit approval with exact token succeeds once
    const validAllow = broker.resolveWithReply({
      requestId: req.requestId,
      ownerReplyText: `approve ${req.token}`,
      verifyPayload: {
        capability: "email.send",
        payload: { subject: "Q4 Summary", to: "finance@acme.example" },
      },
    });
    expect(validAllow.ok).toBe(true);
    expect(validAllow.decision).toBe("allow");
    expect(validAllow.status).toBe("allowed");

    // Replaying the exact same approval token a second time MUST be denied
    const replayAttempt = broker.resolveWithReply({
      requestId: req.requestId,
      ownerReplyText: `approve ${req.token}`,
    });
    expect(replayAttempt.ok).toBe(false);
    expect(replayAttempt.decision).toBe("deny");
    expect(replayAttempt.reason).toBe("token_replayed");
  });

  it("denies expired requests on TTL timeout and denies tampered execution payloads", () => {
    const clock = new VirtualClock(5_000_000, { autoAdvance: false });
    const broker = new PermissionBroker(clock, { defaultTtlMs: 30_000 });

    const reqTimeout = broker.createRequest({
      requestId: "req-timeout",
      agentId: "executor",
      capability: "calendar.delete",
      summary: "Delete board review event",
      payload: { eventId: "evt-99" },
      riskTier: "high",
      ttlMs: 15_000,
    });

    // Advance virtual clock past 15s TTL
    clock.advanceBy(15_001);

    const lateReply = broker.resolveWithReply({
      requestId: reqTimeout.requestId,
      ownerReplyText: `approve ${reqTimeout.token}`,
    });
    expect(lateReply.ok).toBe(false);
    expect(lateReply.decision).toBe("deny");
    expect(lateReply.status).toBe("expired");
    expect(lateReply.reason).toBe("expired_timeout");

    // Payload tamper detection: token approved for $25 cannot be used for $250
    const reqTamper = broker.createRequest({
      requestId: "req-tamper",
      agentId: "executor",
      capability: "travel.book",
      summary: "Book train ticket ($25)",
      payload: { amountUsd: 25, route: "CAI-ALY" },
      riskTier: "high",
      involvesMoney: true,
    });

    const tampered = broker.resolveWithReply({
      requestId: reqTamper.requestId,
      ownerReplyText: `approve ${reqTamper.token}`,
      verifyPayload: {
        capability: "travel.book",
        payload: { amountUsd: 250, route: "CAI-ALY" },
      },
    });
    expect(tampered.ok).toBe(false);
    expect(tampered.decision).toBe("deny");
    expect(tampered.reason).toBe("action_payload_tampered");
  });
});
