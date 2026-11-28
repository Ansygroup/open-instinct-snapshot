// Copyright (c) the project owner

import type { SupportedLocaleId } from "@open-instinct/language-ux";
import type {
  AudioFrameChunk,
  DialRequest,
  DialResult,
  SttPort,
  SttTranscriptSegment,
  TelephonyPort,
  TtsAudioChunk,
  TtsPort,
  VadDecision,
  VadPort,
  VoiceClock,
  VoiceProviderRouterPort,
  VoiceProviderSelection,
} from "./ports.js";

/**
 * Deterministic virtual clock for zero-wall-sleep voice & barge-in latency tests.
 */
export class FakeVoiceClock implements VoiceClock {
  private currentMs: number;

  constructor(initialIsoOrMs: string | number = "2026-11-27T11:00:00.000Z") {
    this.currentMs =
      typeof initialIsoOrMs === "number" ? initialIsoOrMs : Date.parse(initialIsoOrMs);
  }

  public nowMs(): number {
    return this.currentMs;
  }

  public nowDate(): Date {
    return new Date(this.currentMs);
  }

  public advance(ms: number): void {
    if (ms < 0) throw new RangeError("Cannot rewind FakeVoiceClock");
    this.currentMs += ms;
  }

  public async sleep(ms: number): Promise<void> {
    this.advance(ms);
    await Promise.resolve();
  }
}

/** In-memory provider selector for tests; swaps only the pair used by subsequent turns. */
export class FakeVoiceProviderRouter implements VoiceProviderRouterPort {
  private active: VoiceProviderSelection;
  public readonly swapHistory: string[];

  constructor(initial: VoiceProviderSelection) {
    this.active = this.snapshot(initial);
    this.swapHistory = [this.active.providerId];
  }

  public current(): VoiceProviderSelection { return this.active; }

  public swap(next: VoiceProviderSelection): void {
    this.active = this.snapshot(next);
    this.swapHistory.push(this.active.providerId);
  }

  private snapshot(selection: VoiceProviderSelection): VoiceProviderSelection {
    if (!selection || typeof selection.providerId !== "string" || !/^[A-Za-z0-9._-]{1,80}$/.test(selection.providerId) ||
        !selection.stt || typeof selection.stt.transcribeUtterance !== "function" ||
        !selection.tts || typeof selection.tts.synthesizeStream !== "function") {
      throw new TypeError("Invalid fake voice provider selection");
    }
    return Object.freeze({ providerId: selection.providerId, stt: selection.stt, tts: selection.tts });
  }
}

export class FakeSttAdapter implements SttPort {
  private readonly clock: VoiceClock;
  private readonly processingDelayMs: number;

  constructor(clock: VoiceClock, options: { processingDelayMs?: number } = {}) {
    this.clock = clock;
    this.processingDelayMs = options.processingDelayMs ?? 45;
  }

  public async transcribeUtterance(
    frames: readonly AudioFrameChunk[],
    options?: { localeHint?: SupportedLocaleId; signal?: AbortSignal },
  ): Promise<SttTranscriptSegment> {
    if (options?.signal?.aborted) {
      throw new Error("STT aborted");
    }
    const startMs = this.clock.nowMs();
    await this.clock.sleep(this.processingDelayMs);
    if (options?.signal?.aborted) {
      throw new Error("STT aborted");
    }
    const text = frames
      .map((f) => f.syntheticSpeechText ?? "")
      .filter(Boolean)
      .join(" ")
      .trim();
    return {
      text,
      locale: options?.localeHint ?? "en",
      confidence: text.length > 0 ? 0.96 : 0.0,
      isFinal: true,
      latencyMs: this.clock.nowMs() - startMs,
    };
  }
}

export class FakeTtsAdapter implements TtsPort {
  private readonly clock: VoiceClock;
  private readonly firstChunkDelayMs: number;
  private readonly interChunkDelayMs: number;

  constructor(
    clock: VoiceClock,
    options: { firstChunkDelayMs?: number; interChunkDelayMs?: number } = {},
  ) {
    this.clock = clock;
    this.firstChunkDelayMs = options.firstChunkDelayMs ?? 55;
    this.interChunkDelayMs = options.interChunkDelayMs ?? 15;
  }

  public async *synthesizeStream(
    text: string,
    options: { locale: SupportedLocaleId; voiceId?: string; signal?: AbortSignal },
  ): AsyncIterable<TtsAudioChunk> {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const slices: string[] = [];
    for (let i = 0; i < words.length; i += 4) {
      slices.push(words.slice(i, i + 4).join(" "));
    }
    if (slices.length === 0) slices.push("");

    for (let idx = 0; idx < slices.length; idx++) {
      if (options.signal?.aborted) {
        return;
      }
      await this.clock.sleep(idx === 0 ? this.firstChunkDelayMs : this.interChunkDelayMs);
      if (options.signal?.aborted) {
        return;
      }
      const slice = slices[idx]!;
      yield {
        chunkIndex: idx,
        durationMs: 120,
        pcmBytes: new Uint8Array(Buffer.from(slice, "utf8")),
        spokenTextSlice: slice,
      };
    }
  }
}

export class FakeVadAdapter implements VadPort {
  private speaking = false;
  private readonly threshold: number;

  constructor(options: { threshold?: number } = {}) {
    this.threshold = options.threshold ?? 0.5;
  }

  public processFrame(frame: AudioFrameChunk, timestampMs: number): VadDecision {
    const prob =
      frame.syntheticRms !== undefined
        ? frame.syntheticRms
        : frame.syntheticSpeechText && frame.syntheticSpeechText.trim().length > 0
          ? 0.92
          : 0.05;

    if (!this.speaking && prob >= this.threshold) {
      this.speaking = true;
      return { event: "speech_started", probability: prob, timestampMs };
    }
    if (this.speaking && prob < this.threshold) {
      this.speaking = false;
      return { event: "speech_ended", probability: prob, timestampMs };
    }
    return { event: "silence", probability: prob, timestampMs };
  }

  public reset(): void {
    this.speaking = false;
  }
}

export interface FakeCallLegRecord {
  callId: string;
  toE164: string;
  fromCallerName: string;
  connected: boolean;
  recordingEnabled: boolean;
  playbackStoppedCount: number;
  playedSlices: string[];
  hangupReason?: string;
}

export class FakeTelephonyAdapter implements TelephonyPort {
  private readonly clock: VoiceClock;
  private readonly dialDelayMs: number;
  public readonly legs = new Map<string, FakeCallLegRecord>();

  constructor(clock: VoiceClock, options: { dialDelayMs?: number } = {}) {
    this.clock = clock;
    this.dialDelayMs = options.dialDelayMs ?? 30;
  }

  public async dial(req: DialRequest): Promise<DialResult> {
    await this.clock.sleep(this.dialDelayMs);
    this.legs.set(req.callId, {
      callId: req.callId,
      toE164: req.toE164,
      fromCallerName: req.fromCallerName,
      connected: true,
      recordingEnabled: req.recordingEnabled,
      playbackStoppedCount: 0,
      playedSlices: [],
    });
    return {
      callId: req.callId,
      connected: true,
      answeredAtMs: this.clock.nowMs(),
    };
  }

  public async playAudioChunk(callId: string, chunk: TtsAudioChunk): Promise<void> {
    const leg = this.legs.get(callId);
    if (!leg || !leg.connected) {
      throw new Error(`Call leg '${callId}' is not connected`);
    }
    await this.clock.sleep(5);
    leg.playedSlices.push(chunk.spokenTextSlice);
  }

  public async stopPlayback(callId: string): Promise<void> {
    const leg = this.legs.get(callId);
    if (leg) {
      leg.playbackStoppedCount += 1;
    }
    await this.clock.sleep(2);
  }

  public async setRecording(callId: string, enabled: boolean): Promise<void> {
    const leg = this.legs.get(callId);
    if (!leg) throw new Error(`Unknown call leg '${callId}'`);
    leg.recordingEnabled = enabled;
  }

  public async hangup(callId: string, reason: string): Promise<void> {
    const leg = this.legs.get(callId);
    if (leg && leg.connected) {
      leg.connected = false;
      leg.recordingEnabled = false;
      leg.hangupReason = reason;
    }
  }
}
