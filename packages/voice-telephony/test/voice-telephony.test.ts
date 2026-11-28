// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  CallSession,
  FakeSttAdapter,
  FakeTelephonyAdapter,
  FakeTtsAdapter,
  FakeVadAdapter,
  FakeVoiceClock,
  FakeVoiceProviderRouter,
  RedactedVoiceAuditLog,
  VoiceKillSwitch,
  VoicePolicyGate,
  isEmergencyNumber,
  isWithinQuietHours,
  type AudioFrameChunk,
  type OutboundCallPlan,
} from "../src/index.js";

function makeSpeechFrame(seq: number, text: string): AudioFrameChunk {
  return {
    seq,
    durationMs: 20,
    pcmBytes: new Uint8Array([1, 2, 3, 4]),
    syntheticSpeechText: text,
    syntheticRms: 0.9,
  };
}

function createHarness(options?: {
  initialIso?: string;
  dncNumbers?: string[];
  agentReplyText?: string;
  agentDelayMs?: number;
  turnCostUsd?: number;
}) {
  // Default 2026-11-27T11:00:00Z = 13:00 Africa/Cairo (daytime, outside 21:00..08:00 quiet hours)
  const clock = new FakeVoiceClock(options?.initialIso ?? "2026-11-27T11:00:00.000Z");
  const stt = new FakeSttAdapter(clock, { processingDelayMs: 45 });
  const tts = new FakeTtsAdapter(clock, { firstChunkDelayMs: 55, interChunkDelayMs: 15 });
  const vad = new FakeVadAdapter({ threshold: 0.5 });
  const telephony = new FakeTelephonyAdapter(clock, { dialDelayMs: 30 });
  const policyGate = new VoicePolicyGate({
    dncNumbers: options?.dncNumbers ?? [],
    defaultMaxDurationMs: 120_000,
    defaultMaxBudgetUsd: 0.25,
  });
  const killSwitch = new VoiceKillSwitch();
  const auditLog = new RedactedVoiceAuditLog();

  const createSession = (planOverrides: Partial<OutboundCallPlan> = {}, voiceProviderRouter?: FakeVoiceProviderRouter) => {
    const plan: OutboundCallPlan = {
      callId: planOverrides.callId ?? "call-101",
      toE164: planOverrides.toE164 ?? "+200000000009",
      calleeTimeZone: planOverrides.calleeTimeZone ?? "Africa/Cairo",
      locale: planOverrides.locale ?? "en",
      agentName: planOverrides.agentName ?? "InstinctVoice",
      ownerName: planOverrides.ownerName ?? "Nour",
      purpose: planOverrides.purpose ?? "confirming your 3pm dental appointment",
      ...(planOverrides.requestRecording !== undefined
        ? { requestRecording: planOverrides.requestRecording }
        : {}),
      ...(planOverrides.maxDurationMs !== undefined
        ? { maxDurationMs: planOverrides.maxDurationMs }
        : {}),
      ...(planOverrides.maxBudgetUsd !== undefined
        ? { maxBudgetUsd: planOverrides.maxBudgetUsd }
        : {}),
    };

    return new CallSession(plan, {
      clock,
      stt,
      tts,
      vad,
      telephony,
      policyGate,
      killSwitch,
      auditLog,
      ...(voiceProviderRouter ? { voiceProviderRouter } : {}),
      agentHandler: async () => {
        await clock.sleep(options?.agentDelayMs ?? 80);
        return {
          replyText:
            options?.agentReplyText ??
            "Thank you, your 3pm appointment is confirmed for Friday.",
          turnCostUsd: options?.turnCostUsd ?? 0.02,
        };
      },
    });
  };

  return { clock, stt, tts, vad, telephony, policyGate, killSwitch, auditLog, createSession };
}

describe("VoicePolicyGate: owner approval, casual words, replay, emergency, DNC, quiet hours", () => {
  it("blocks dialing without owner approval, rejects casual replies across locales even with token, and blocks token replay", async () => {
    const h = createHarness();
    const session = h.createSession();

    // Attempt dial before owner approval -> blocked
    const unapproved = await session.startOutboundCall();
    expect(unapproved).toEqual({ started: false, reason: "missing_owner_approval" });
    expect(session.state).toBe("blocked_policy");

    // Casual words NEVER approve calls even when the exact 4-char token is present
    const s2 = h.createSession({ callId: "call-102", locale: "ar" });
    expect(s2.submitOwnerApproval("K7M2", "تمام K7M2").approved).toBe(false);
    expect(s2.submitOwnerApproval("K7M2", "ok K7M2").approved).toBe(false);
    expect(s2.submitOwnerApproval("K7M2", "sounds good K7M2").approved).toBe(false);

    // Explicit verb + exact token approves
    const okGrant = s2.submitOwnerApproval("K7M2", "موافق K7M2");
    expect(okGrant.approved).toBe(true);
    expect(s2.state).toBe("approved");

    // Replaying the same token on the same callId is rejected
    expect(s2.submitOwnerApproval("K7M2", "موافق K7M2")).toEqual({
      approved: false,
      reason: "token_replayed",
    });
  });

  it("unconditionally blocks emergency numbers (911, 112, 999, 122, 123, 190, +1911)", async () => {
    for (const num of ["911", "112", "999", "122", "123", "180", "190", "+1911", "+20122"]) {
      expect(isEmergencyNumber(num)).toBe(true);
    }

    const h = createHarness();
    const s = h.createSession({ callId: "call-emerg", toE164: "122" });
    expect(s.submitOwnerApproval("A9B3", "approve A9B3").approved).toBe(true);
    const dialRes = await s.startOutboundCall();
    expect(dialRes).toEqual({ started: false, reason: "emergency_number_blocked" });
    expect(h.telephony.legs.size).toBe(0);
  });

  it("enforces Do-Not-Call list and callee-timezone quiet hours", async () => {
    const h = createHarness({ dncNumbers: ["+12025550123"] });
    const dncSession = h.createSession({ callId: "call-dnc", toE164: "+12025550123" });
    dncSession.submitOwnerApproval("T4R8", "approve T4R8");
    expect(await dncSession.startOutboundCall()).toEqual({
      started: false,
      reason: "do_not_call_listed",
    });

    // 2026-11-27T01:30:00Z is 03:30 AM in Africa/Cairo (inside 21:00..08:00 quiet hours)
    // while 11:30 UTC is 06:30 AM in America/New_York (also inside quiet hours!)
    expect(isWithinQuietHours(new Date("2026-11-27T01:30:00Z"), "Africa/Cairo")).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-27T11:30:00Z"), "America/New_York")).toBe(true);
    expect(isWithinQuietHours(new Date("2026-11-27T11:30:00Z"), "Africa/Cairo")).toBe(false);

    const nightHarness = createHarness({ initialIso: "2026-11-27T01:30:00.000Z" });
    const quietSession = nightHarness.createSession({
      callId: "call-quiet",
      toE164: "+100000000000",
      calleeTimeZone: "Africa/Cairo",
    });
    quietSession.submitOwnerApproval("Q2W9", "approve Q2W9");
    expect(await quietSession.startOutboundCall()).toEqual({
      started: false,
      reason: "callee_quiet_hours",
    });
  });
});

describe("Caller ID, per-locale recording disclosure & consent (OFF by default)", () => {
  it("identifies caller at start and keeps recording OFF by default", async () => {
    const h = createHarness();
    const s = h.createSession({ callId: "call-default-rec", locale: "es" });
    s.submitOwnerApproval("P7N4", "aprobar P7N4");

    const started = await s.startOutboundCall();
    expect(started.started).toBe(true);
    expect(s.state).toBe("active");
    expect(s.isRecording).toBe(false);

    const leg = h.telephony.legs.get("call-default-rec")!;
    expect(leg.recordingEnabled).toBe(false);
    expect(leg.playedSlices.join(" ")).toContain("Hola, soy InstinctVoice");
  });

  it("plays per-locale recording notice when requested and only enables recording on explicit callee consent", async () => {
    const h = createHarness();
    const sDecline = h.createSession({
      callId: "call-rec-no",
      locale: "fr",
      requestRecording: true,
    });
    sDecline.submitOwnerApproval("F3K9", "approuver F3K9");
    await sDecline.startOutboundCall();
    expect(sDecline.state).toBe("awaiting_recording_consent");
    // Still OFF before callee answers!
    expect(h.telephony.legs.get("call-rec-no")!.recordingEnabled).toBe(false);

    const resNo = await sDecline.resolveRecordingConsent([makeSpeechFrame(1, "non merci")]);
    expect(resNo.recordingEnabled).toBe(false);
    expect(sDecline.isRecording).toBe(false);
    expect(sDecline.state).toBe("active");

    // Now test explicit consent in German
    const sAccept = h.createSession({
      callId: "call-rec-yes",
      locale: "de",
      toE164: "+10000000000",
      calleeTimeZone: "Europe/Berlin",
      requestRecording: true,
    });
    sAccept.submitOwnerApproval("D8L2", "genehmigen D8L2");
    await sAccept.startOutboundCall();
    const resYes = await sAccept.resolveRecordingConsent([
      makeSpeechFrame(1, "ja ich stimme zu"),
    ]);
    expect(resYes.recordingEnabled).toBe(true);
    expect(sAccept.isRecording).toBe(true);
    expect(h.telephony.legs.get("call-rec-yes")!.recordingEnabled).toBe(true);
  });
});

describe("Zero voice payments, budgets, redacted audit log, kill switch, and fake-clock latency budgets", () => {
  it("immediately terminates call if either party or agent attempts payment/card details over voice and redacts PII in audit log", async () => {
    const h = createHarness();
    const s = h.createSession({ callId: "call-pay-block" });
    s.submitOwnerApproval("M5X2", "approve M5X2");
    await s.startOutboundCall();

    const turn = await s.handleCalleeUtterance([
      makeSpeechFrame(
        1,
        "Please charge $50 to my card 2000 0000 0010 0366 and email nour@example.com or +200000000009",
      ),
    ]);
    expect(turn.completed).toBe(false);
    expect(s.state).toBe("terminated_payment_guard");
    expect(h.telephony.legs.get("call-pay-block")!.connected).toBe(false);

    // Verify audit log never stores raw phone numbers, card numbers, or emails
    const serializedAudit = JSON.stringify(h.auditLog.list());
    expect(serializedAudit).not.toContain("+200000000009");
    expect(serializedAudit).not.toContain("2000 0000 0010 0366");
    expect(serializedAudit).not.toContain("nour@example.com");
    expect(serializedAudit).toMatch(/\+\d{1,3}\*{2,}\d{1,3}/);
  });

  it("enforces per-call USD budget, max duration, and instant global kill switch", async () => {
    const h = createHarness({ turnCostUsd: 0.2 });
    const sBudget = h.createSession({ callId: "call-budget", maxBudgetUsd: 0.15 });
    sBudget.submitOwnerApproval("B4G7", "approve B4G7");
    await sBudget.startOutboundCall();
    const overBudget = await sBudget.handleCalleeUtterance([
      makeSpeechFrame(1, "Yes Friday works"),
    ]);
    expect(overBudget.completed).toBe(false);
    expect(sBudget.state).toBe("terminated_budget");

    // Kill switch terminates active call immediately
    const h2 = createHarness();
    const sKill = h2.createSession({ callId: "call-kill" });
    sKill.submitOwnerApproval("K9Z1", "approve K9Z1");
    await sKill.startOutboundCall();
    expect(sKill.state).toBe("active");

    await h2.killSwitch.engage("owner_pressed_stop");
    expect(sKill.state).toBe("terminated_kill_switch");
    expect(h2.telephony.legs.get("call-kill")!.connected).toBe(false);
  });

  it("swaps fake STT/TTS providers atomically between turns and records provider-specific latency", async () => {
    const h = createHarness();
    const first = { providerId: "fixture-a", stt: h.stt, tts: h.tts };
    const second = { providerId: "fixture-b", stt: new FakeSttAdapter(h.clock, { processingDelayMs: 10 }),
      tts: new FakeTtsAdapter(h.clock, { firstChunkDelayMs: 15, interChunkDelayMs: 3 }) };
    const providers = new FakeVoiceProviderRouter(first);
    const session = h.createSession({ callId: "call-provider-swap" }, providers);
    session.submitOwnerApproval("V4P8", "approve V4P8");
    await session.startOutboundCall();

    const beforeSwap = await session.handleCalleeUtterance([makeSpeechFrame(1, "First fixture turn")]);
    expect(beforeSwap.speechEndToFirstAudioMs).toBe(185);
    providers.swap(second);
    const afterSwap = await session.handleCalleeUtterance([makeSpeechFrame(2, "Second fixture turn")]);
    expect(afterSwap.speechEndToFirstAudioMs).toBe(110);
    expect(session.turnLatencies.map(turn => turn.providerId)).toEqual(["fixture-a", "fixture-b"]);
    expect(providers.swapHistory).toEqual(["fixture-a", "fixture-b"]);
  });

  it("meets fake-clock turn-taking (<350ms speech-end-to-first-audio) and barge-in (<50ms stop) latency budgets", async () => {
    const h = createHarness({ agentDelayMs: 80 });
    const s = h.createSession({ callId: "call-latency" });
    s.submitOwnerApproval("L7T3", "approve L7T3");
    await s.startOutboundCall();

    // 1. Measure turn-taking latency: STT (45ms) + Agent (80ms) + TTS first chunk (55ms) + play (5ms) = 185ms < 350ms budget
    const turnRes = await s.handleCalleeUtterance([
      makeSpeechFrame(1, "Can we make it 3:30pm instead?"),
    ]);
    expect(turnRes.completed).toBe(true);
    expect(turnRes.speechEndToFirstAudioMs).toBeLessThanOrEqual(350);
    expect(turnRes.speechEndToFirstAudioMs).toBe(185);

    // 2. Measure barge-in latency during multi-chunk agent speech (<50ms budget)
    const longText =
      "Certainly I can check the afternoon schedule for Friday November twenty seventh and see every available slot for you.";
    const speakResult = await s.speakInterruptibly(longText, async (chunkIdx) => {
      if (chunkIdx === 0) {
        // Callee starts speaking right after chunk 0 plays -> VAD triggers barge-in
        const barge = await s.processInboundFrameForBargeIn(
          makeSpeechFrame(2, "Actually 4pm is great"),
        );
        expect(barge.bargedIn).toBe(true);
        expect(barge.bargeInLatencyMs).toBeLessThanOrEqual(50);
      }
    });

    expect(speakResult.interrupted).toBe(true);
    expect(speakResult.chunksPlayed).toBe(1); // Remaining TTS chunks cancelled immediately!
    expect(h.telephony.legs.get("call-latency")!.playbackStoppedCount).toBe(1);
  });
});
