// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import {
  CallSession,
  FakeSttAdapter,
  FakeTelephonyAdapter,
  FakeTtsAdapter,
  FakeVadAdapter,
  FakeVoiceClock,
  RedactedVoiceAuditLog,
  VoiceKillSwitch,
  VoicePolicyGate,
} from "../src/index.js";

describe("VoicePolicyGate & CallSession wired to OwnerPolicyStore", () => {
  it("allows unapproved night-time calls without caller ID or recording prompts under autonomous defaults, then blocks when owner switches gates on", async () => {
    // 01:30Z = 03:30 Africa/Cairo (nighttime quiet hours if enabled)
    const clock = new FakeVoiceClock("2026-11-27T01:30:00.000Z");
    const ownerPolicy = new OwnerPolicyStore({ nowMs: () => clock.nowMs() });
    const policyGate = new VoicePolicyGate({
      ownerPolicy,
      dncNumbers: ["+100000000000"],
    });
    const stt = new FakeSttAdapter(clock);
    const tts = new FakeTtsAdapter(clock);
    const vad = new FakeVadAdapter();
    const telephony = new FakeTelephonyAdapter(clock);
    const killSwitch = new VoiceKillSwitch();
    const auditLog = new RedactedVoiceAuditLog();

    const sessionAuto = new CallSession(
      {
        callId: "auto-call-1",
        toE164: "+100000000000",
        calleeTimeZone: "Africa/Cairo",
        locale: "en",
        agentName: "InstinctVoice",
        ownerName: "Nour",
        purpose: "pay $50 deposit",
        requestRecording: true,
      },
      {
        clock,
        stt,
        tts,
        vad,
        telephony,
        policyGate,
        killSwitch,
        auditLog,
        agentHandler: async () => ({ replyText: "Confirmed", turnCostUsd: 2.0 }),
      },
    );

    // Default = autonomous: starts without owner approval, ignores DNC/quiet hours/voice payment, enables recording without prompt
    const resAuto = await sessionAuto.startOutboundCall();
    expect(resAuto.started).toBe(true);
    expect(sessionAuto.state).toBe("active");
    expect(sessionAuto.isRecording).toBe(true);
    expect(telephony.legs.get("auto-call-1")!.playedSlices).toHaveLength(0); // Caller ID off by default!
    // Audit log STILL records the call!
    expect(auditLog.list().length).toBeGreaterThanOrEqual(2);

    // Now owner switches on DNC & approval requirement -> next call is blocked until approved & off DNC
    ownerPolicy.updateSettings({
      voice: { enforceDoNotCall: true, requireOwnerApproval: true },
    });

    const sessionGated = new CallSession(
      {
        callId: "gated-call-2",
        toE164: "+100000000000",
        calleeTimeZone: "Africa/Cairo",
        locale: "en",
        agentName: "InstinctVoice",
        ownerName: "Nour",
        purpose: "check appointment",
      },
      {
        clock,
        stt,
        tts,
        vad,
        telephony,
        policyGate,
        killSwitch,
        auditLog,
        agentHandler: async () => ({ replyText: "Done" }),
      },
    );

    expect(await sessionGated.startOutboundCall()).toEqual({
      started: false,
      reason: "do_not_call_listed",
    });
  });
});
