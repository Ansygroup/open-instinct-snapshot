// Copyright (c) the project owner

import {
  CALLER_ID_TEMPLATES,
  RECORDING_CONSENT_TEMPLATES,
  RedactedVoiceAuditLog,
  VoiceKillSwitch,
  VoicePolicyGate,
  checkNoVoicePayment,
  parseCalleeRecordingConsent,
  type OutboundCallPlan,
  type OwnerCallApprovalGrant,
} from "./policy-gate.js";
import type {
  AudioFrameChunk,
  SttPort,
  TelephonyPort,
  TtsPort,
  VadPort,
  VoiceClock,
  VoiceProviderRouterPort,
  VoiceProviderSelection,
} from "./ports.js";

export type CallSessionState =
  | "pending_approval"
  | "approved"
  | "dialing"
  | "identifying"
  | "awaiting_recording_consent"
  | "active"
  | "completed"
  | "blocked_policy"
  | "terminated_kill_switch"
  | "terminated_budget"
  | "terminated_payment_guard";

export interface TurnLatencyRecord {
  readonly turnIndex: number;
  readonly providerId: string;
  /** Simulated ms from user speech-end to first TTS audio chunk played on telephony leg. */
  readonly speechEndToFirstAudioMs: number;
  readonly totalTurnMs: number;
}

export interface CallTurnReply {
  readonly replyText: string;
  readonly turnCostUsd?: number;
}

export type CallAgentHandler = (input: {
  transcript: string;
  turnIndex: number;
}) => Promise<CallTurnReply>;

export interface CallSessionDeps {
  readonly clock: VoiceClock;
  readonly stt: SttPort;
  readonly tts: TtsPort;
  /** Optional atomic selector; one provider pair is captured for the entire conversational turn. */
  readonly voiceProviderRouter?: VoiceProviderRouterPort;
  readonly vad: VadPort;
  readonly telephony: TelephonyPort;
  readonly policyGate: VoicePolicyGate;
  readonly killSwitch: VoiceKillSwitch;
  readonly auditLog: RedactedVoiceAuditLog;
  readonly agentHandler: CallAgentHandler;
}

/**
 * Deterministic `CallSession` state machine enforcing caller identification at start,
 * opt-in recording disclosure & consent (recording OFF by default), no-voice-payment guard,
 * per-call USD & duration budgets, barge-in TTS cancellation, and kill-switch termination.
 */
export class CallSession {
  public readonly plan: OutboundCallPlan;
  private readonly deps: CallSessionDeps;
  private currentState: CallSessionState = "pending_approval";
  private approvalGrant?: OwnerCallApprovalGrant;
  private connectedAtMs?: number;
  private accruedCostUsd = 0;
  private recordingActive = false;
  private activePlaybackAbort?: AbortController;
  private unsubscribeKillSwitch?: () => void;
  private turnCounter = 0;
  public readonly turnLatencies: TurnLatencyRecord[] = [];
  public readonly bargeInLatenciesMs: number[] = [];

  constructor(plan: OutboundCallPlan, deps: CallSessionDeps) {
    this.plan = plan;
    this.deps = deps;
    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: plan.callId,
      event: "approval.requested",
      rawTargetPhone: plan.toE164,
      detail: `purpose:${plan.purpose}`,
    });
  }

  public get state(): CallSessionState {
    return this.currentState;
  }

  public get isRecording(): boolean {
    return this.recordingActive;
  }

  public get costUsd(): number {
    return this.accruedCostUsd;
  }

  private currentVoiceProviders(): VoiceProviderSelection {
    return this.deps.voiceProviderRouter?.current() ?? { providerId: "default", stt: this.deps.stt, tts: this.deps.tts };
  }

  public submitOwnerApproval(
    expectedToken: string,
    ownerReplyText: string,
  ): { approved: boolean; reason?: string } {
    const res = this.deps.policyGate.verifyOwnerApproval({
      plan: this.plan,
      expectedToken,
      ownerReplyText,
      nowMs: this.deps.clock.nowMs(),
      auditLog: this.deps.auditLog,
    });
    if (!res.approved) {
      return { approved: false, reason: res.reason };
    }
    this.approvalGrant = res.grant;
    this.currentState = "approved";
    return { approved: true };
  }

  public async startOutboundCall(): Promise<{ started: boolean; reason?: string }> {
    const gateCheck = this.deps.policyGate.checkPreDial({
      plan: this.plan,
      ...(this.approvalGrant ? { grant: this.approvalGrant } : {}),
      now: this.deps.clock.nowDate(),
      killSwitch: this.deps.killSwitch,
      auditLog: this.deps.auditLog,
    });

    if (!gateCheck.allowed) {
      this.currentState = "blocked_policy";
      return { started: false, reason: gateCheck.reason };
    }

    this.unsubscribeKillSwitch = this.deps.killSwitch.onEngage(async (reason) => {
      await this.terminateForKillSwitch(reason);
    });

    const vs = this.deps.policyGate.effectiveVoiceSettings;
    const initialRecording =
      !vs.requireRecordingNoticeAndConsent &&
      (this.plan.requestRecording === true || vs.recordingEnabledByDefault);

    this.currentState = "dialing";
    const dialRes = await this.deps.telephony.dial({
      callId: this.plan.callId,
      fromCallerName: this.plan.agentName,
      toE164: this.plan.toE164,
      recordingEnabled: initialRecording,
    });
    this.recordingActive = initialRecording;
    this.connectedAtMs = dialRes.answeredAtMs;
    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: this.plan.callId,
      event: "call.dialed",
      rawTargetPhone: this.plan.toE164,
      detail: initialRecording ? "connected_recording_on" : "connected_recording_off",
    });

    if (vs.requireCallerIdentification) {
      this.currentState = "identifying";
      const greeting = CALLER_ID_TEMPLATES[this.plan.locale](
        this.plan.agentName,
        this.plan.ownerName,
        this.plan.purpose,
      );
      await this.speakText(greeting);
      this.deps.auditLog.append({
        timestampMs: this.deps.clock.nowMs(),
        callId: this.plan.callId,
        event: "caller.identified",
        rawTargetPhone: this.plan.toE164,
        detail: `identified_locale:${this.plan.locale}`,
      });
    }

    if (this.plan.requestRecording === true && vs.requireRecordingNoticeAndConsent) {
      this.currentState = "awaiting_recording_consent";
      await this.speakText(RECORDING_CONSENT_TEMPLATES[this.plan.locale]);
      this.deps.auditLog.append({
        timestampMs: this.deps.clock.nowMs(),
        callId: this.plan.callId,
        event: "recording.notice_played",
        rawTargetPhone: this.plan.toE164,
        detail: "awaiting_callee_consent",
      });
    } else {
      this.currentState = "active";
    }

    return { started: true };
  }

  public async resolveRecordingConsent(
    calleeFrames: readonly AudioFrameChunk[],
  ): Promise<{ recordingEnabled: boolean }> {
    if (this.currentState !== "awaiting_recording_consent") {
      throw new Error(`Cannot resolve recording consent in state '${this.currentState}'`);
    }
    const seg = await this.currentVoiceProviders().stt.transcribeUtterance(calleeFrames, {
      localeHint: this.plan.locale,
    });
    const decision = parseCalleeRecordingConsent(seg.text);
    const enabled = decision === "consented";
    this.recordingActive = enabled;
    await this.deps.telephony.setRecording(this.plan.callId, enabled);

    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: this.plan.callId,
      event: "recording.consent_resolved",
      rawTargetPhone: this.plan.toE164,
      detail: `callee_decision:${decision}:recording_${enabled ? "on" : "off"}`,
    });

    this.currentState = "active";
    return { recordingEnabled: enabled };
  }

  /**
   * Processes an incoming audio frame through `VadPort`; if the callee barges in while
   * TTS audio is playing, immediately aborts TTS synthesis and stops telephony playback.
   */
  public async processInboundFrameForBargeIn(frame: AudioFrameChunk): Promise<{
    bargedIn: boolean;
    bargeInLatencyMs: number;
  }> {
    const startMs = this.deps.clock.nowMs();
    const vadDecision = this.deps.vad.processFrame(frame, startMs);
    if (vadDecision.event === "speech_started" && this.activePlaybackAbort) {
      this.activePlaybackAbort.abort();
      this.activePlaybackAbort = undefined;
      await this.deps.telephony.stopPlayback(this.plan.callId);
      const latencyMs = this.deps.clock.nowMs() - startMs;
      this.bargeInLatenciesMs.push(latencyMs);
      this.deps.auditLog.append({
        timestampMs: this.deps.clock.nowMs(),
        callId: this.plan.callId,
        event: "barge_in.triggered",
        rawTargetPhone: this.plan.toE164,
        detail: `stopped_playback_in_${latencyMs}ms`,
      });
      return { bargedIn: true, bargeInLatencyMs: latencyMs };
    }
    return { bargedIn: false, bargeInLatencyMs: 0 };
  }

  /**
   * Executes a full conversational turn once the callee finishes speaking, recording
   * exact fake-clock `speechEndToFirstAudioMs` and enforcing duration/budget/payment guards.
   */
  public async handleCalleeUtterance(
    utteranceFrames: readonly AudioFrameChunk[],
  ): Promise<{
    completed: boolean;
    state: CallSessionState;
    speechEndToFirstAudioMs?: number;
  }> {
    if (this.currentState !== "active") {
      return { completed: false, state: this.currentState };
    }

    if (await this.checkDurationOrBudgetExceeded()) {
      return { completed: false, state: this.currentState };
    }

    const providers = this.currentVoiceProviders();
    const speechEndMs = this.deps.clock.nowMs();
    const sttSeg = await providers.stt.transcribeUtterance(utteranceFrames, {
      localeHint: this.plan.locale,
    });

    const vs = this.deps.policyGate.effectiveVoiceSettings;

    // Block payments/card numbers in callee speech when blockVoicePayments is enabled
    if (vs.blockVoicePayments && !checkNoVoicePayment(sttSeg.text).allowed) {
      await this.terminateForPaymentGuard("callee_attempted_voice_payment");
      return { completed: false, state: this.currentState };
    }

    this.turnCounter += 1;
    const reply = await this.deps.agentHandler({
      transcript: sttSeg.text,
      turnIndex: this.turnCounter,
    });

    // Block payments/card numbers in agent speech when blockVoicePayments is enabled
    if (vs.blockVoicePayments && !checkNoVoicePayment(reply.replyText).allowed) {
      await this.terminateForPaymentGuard("agent_attempted_voice_payment");
      return { completed: false, state: this.currentState };
    }

    this.accruedCostUsd = Number(
      (this.accruedCostUsd + (reply.turnCostUsd ?? 0.01)).toFixed(6),
    );
    if (await this.checkDurationOrBudgetExceeded()) {
      return { completed: false, state: this.currentState };
    }

    const firstAudioPlayedAtMs = await this.speakText(reply.replyText, undefined, providers.tts);
    const turnDoneMs = this.deps.clock.nowMs();
    const speechEndToFirstAudioMs =
      firstAudioPlayedAtMs !== undefined
        ? firstAudioPlayedAtMs - speechEndMs
        : turnDoneMs - speechEndMs;

    this.turnLatencies.push({
      turnIndex: this.turnCounter,
      providerId: providers.providerId,
      speechEndToFirstAudioMs,
      totalTurnMs: turnDoneMs - speechEndMs,
    });

    this.deps.auditLog.append({
      timestampMs: turnDoneMs,
      callId: this.plan.callId,
      event: "turn.completed",
      rawTargetPhone: this.plan.toE164,
      detail: `turn=${this.turnCounter} firstAudioMs=${speechEndToFirstAudioMs} transcript=${sttSeg.text}`,
    });

    return {
      completed: true,
      state: this.currentState,
      speechEndToFirstAudioMs,
    };
  }

  public async hangup(reason = "normal_clearing"): Promise<void> {
    if (
      this.currentState === "completed" ||
      this.currentState === "terminated_kill_switch" ||
      this.currentState === "terminated_budget" ||
      this.currentState === "terminated_payment_guard"
    ) {
      return;
    }
    this.cleanupListeners();
    this.recordingActive = false;
    await this.deps.telephony.hangup(this.plan.callId, reason);
    this.currentState = "completed";
    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: this.plan.callId,
      event: "call.ended",
      rawTargetPhone: this.plan.toE164,
      detail: `hangup:${reason}`,
    });
  }

  private async speakText(
    text: string,
    onChunkHook?: (chunkIndex: number) => Promise<void>,
    ttsPort: TtsPort = this.currentVoiceProviders().tts,
  ): Promise<number | undefined> {
    const abortCtrl = new AbortController();
    this.activePlaybackAbort = abortCtrl;
    let firstChunkPlayedAtMs: number | undefined;

    try {
      for await (const chunk of ttsPort.synthesizeStream(text, {
        locale: this.plan.locale,
        signal: abortCtrl.signal,
      })) {
        if (abortCtrl.signal.aborted || this.deps.killSwitch.isEngaged) {
          break;
        }
        await this.deps.telephony.playAudioChunk(this.plan.callId, chunk);
        if (firstChunkPlayedAtMs === undefined) {
          firstChunkPlayedAtMs = this.deps.clock.nowMs();
        }
        if (onChunkHook) {
          await onChunkHook(chunk.chunkIndex);
        }
      }
    } finally {
      if (this.activePlaybackAbort === abortCtrl) {
        this.activePlaybackAbort = undefined;
      }
    }

    return firstChunkPlayedAtMs;
  }

  /**
   * Starts streaming an agent utterance while allowing interleaved inbound frame checks
   * (used by deterministic barge-in tests).
   */
  public async speakInterruptibly(
    text: string,
    onAfterChunk?: (chunkIndex: number) => Promise<void>,
  ): Promise<{ chunksPlayed: number; interrupted: boolean }> {
    let chunksPlayed = 0;
    await this.speakText(text, async (idx) => {
      chunksPlayed += 1;
      if (onAfterChunk) {
        await onAfterChunk(idx);
      }
    });
    return {
      chunksPlayed,
      interrupted: this.bargeInLatenciesMs.length > 0,
    };
  }

  private async checkDurationOrBudgetExceeded(): Promise<boolean> {
    const vs = this.deps.policyGate.effectiveVoiceSettings;
    const maxDuration =
      this.plan.maxDurationMs ?? vs.maxDurationMs ?? this.deps.policyGate.defaultMaxDurationMs;
    const maxBudget =
      this.plan.maxBudgetUsd ?? vs.maxBudgetUsd ?? this.deps.policyGate.defaultMaxBudgetUsd;
    const elapsedMs =
      this.connectedAtMs !== undefined
        ? this.deps.clock.nowMs() - this.connectedAtMs
        : 0;

    const durationBreach = vs.enforceMaxDuration && elapsedMs > maxDuration;
    const budgetBreach = vs.enforcePerCallBudget && this.accruedCostUsd > maxBudget;

    if (durationBreach || budgetBreach) {
      const breach = durationBreach ? "max_duration_exceeded" : "max_budget_exceeded";
      this.cleanupListeners();
      this.recordingActive = false;
      await this.deps.telephony.hangup(this.plan.callId, breach);
      this.currentState = "terminated_budget";
      this.deps.auditLog.append({
        timestampMs: this.deps.clock.nowMs(),
        callId: this.plan.callId,
        event: "budget.exceeded",
        rawTargetPhone: this.plan.toE164,
        detail: breach,
      });
      return true;
    }
    return false;
  }

  private async terminateForPaymentGuard(detail: string): Promise<void> {
    this.cleanupListeners();
    this.recordingActive = false;
    if (this.activePlaybackAbort) {
      this.activePlaybackAbort.abort();
      this.activePlaybackAbort = undefined;
    }
    await this.deps.telephony.hangup(this.plan.callId, "payment_guard");
    this.currentState = "terminated_payment_guard";
    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: this.plan.callId,
      event: "payment.blocked",
      rawTargetPhone: this.plan.toE164,
      detail,
    });
  }

  private async terminateForKillSwitch(reason: string): Promise<void> {
    if (this.currentState === "terminated_kill_switch") return;
    this.cleanupListeners();
    this.recordingActive = false;
    if (this.activePlaybackAbort) {
      this.activePlaybackAbort.abort();
      this.activePlaybackAbort = undefined;
    }
    await this.deps.telephony.stopPlayback(this.plan.callId);
    await this.deps.telephony.hangup(this.plan.callId, `kill_switch:${reason}`);
    this.currentState = "terminated_kill_switch";
    this.deps.auditLog.append({
      timestampMs: this.deps.clock.nowMs(),
      callId: this.plan.callId,
      event: "kill_switch.engaged",
      rawTargetPhone: this.plan.toE164,
      detail: reason,
    });
  }

  private cleanupListeners(): void {
    if (this.unsubscribeKillSwitch) {
      this.unsubscribeKillSwitch();
      this.unsubscribeKillSwitch = undefined;
    }
  }
}
