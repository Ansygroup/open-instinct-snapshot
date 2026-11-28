// Copyright (c) the project owner

import type { SupportedLocaleId } from "@open-instinct/language-ux";

export interface VoiceClock {
  nowMs(): number;
  nowDate(): Date;
  sleep(ms: number): Promise<void>;
}

export interface AudioFrameChunk {
  readonly seq: number;
  readonly durationMs: number;
  readonly pcmBytes: Uint8Array;
  /** Optional synthetic transcript/speech hint used ONLY by deterministic test fakes. */
  readonly syntheticSpeechText?: string;
  readonly syntheticRms?: number;
}

export interface SttTranscriptSegment {
  readonly text: string;
  readonly locale: SupportedLocaleId;
  readonly confidence: number;
  readonly isFinal: boolean;
  readonly latencyMs: number;
}

export interface SttPort {
  transcribeUtterance(
    frames: readonly AudioFrameChunk[],
    options?: { localeHint?: SupportedLocaleId; signal?: AbortSignal },
  ): Promise<SttTranscriptSegment>;
}

export interface TtsAudioChunk {
  readonly chunkIndex: number;
  readonly durationMs: number;
  readonly pcmBytes: Uint8Array;
  readonly spokenTextSlice: string;
}

export interface TtsPort {
  synthesizeStream(
    text: string,
    options: { locale: SupportedLocaleId; voiceId?: string; signal?: AbortSignal },
  ): AsyncIterable<TtsAudioChunk>;
}

/** A coherent STT/TTS selection captured once per call turn. */
export interface VoiceProviderSelection {
  readonly providerId: string;
  readonly stt: SttPort;
  readonly tts: TtsPort;
}
export interface VoiceProviderRouterPort {
  current(): VoiceProviderSelection;
}

export type VadEventType = "speech_started" | "speech_ended" | "silence";

export interface VadDecision {
  readonly event: VadEventType;
  readonly probability: number;
  readonly timestampMs: number;
}

export interface VadPort {
  processFrame(frame: AudioFrameChunk, timestampMs: number): VadDecision;
  reset(): void;
}

export interface DialRequest {
  readonly callId: string;
  readonly fromCallerName: string;
  readonly toE164: string;
  readonly recordingEnabled: boolean;
}

export interface DialResult {
  readonly callId: string;
  readonly connected: boolean;
  readonly answeredAtMs: number;
}

export interface TelephonyPort {
  dial(req: DialRequest): Promise<DialResult>;
  playAudioChunk(callId: string, chunk: TtsAudioChunk): Promise<void>;
  stopPlayback(callId: string): Promise<void>;
  setRecording(callId: string, enabled: boolean): Promise<void>;
  hangup(callId: string, reason: string): Promise<void>;
}
