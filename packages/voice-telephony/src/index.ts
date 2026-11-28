// Copyright (c) the project owner

export type {
  AudioFrameChunk,
  DialRequest,
  DialResult,
  SttPort,
  SttTranscriptSegment,
  TelephonyPort,
  TtsAudioChunk,
  TtsPort,
  VadDecision,
  VadEventType,
  VadPort,
  VoiceClock,
  VoiceProviderRouterPort,
  VoiceProviderSelection,
} from "./ports.js";

export {
  FakeSttAdapter,
  FakeTelephonyAdapter,
  FakeTtsAdapter,
  FakeVadAdapter,
  FakeVoiceClock,
  FakeVoiceProviderRouter,
  type FakeCallLegRecord,
} from "./fakes.js";

export {
  CALLER_ID_TEMPLATES,
  EMERGENCY_SHORT_CODES,
  RECORDING_CONSENT_TEMPLATES,
  RedactedVoiceAuditLog,
  VoiceKillSwitch,
  VoicePolicyGate,
  checkNoVoicePayment,
  getLocalHourInTimezone,
  isEmergencyNumber,
  isWithinQuietHours,
  normalizeDialString,
  parseCalleeRecordingConsent,
  redactPhoneNumber,
  redactVoiceAuditText,
  type OutboundCallPlan,
  type OwnerCallApprovalGrant,
  type QuietHoursWindow,
  type VoiceAuditEntry,
  type VoicePolicyConfig,
} from "./policy-gate.js";

export {
  CallSession,
  type CallAgentHandler,
  type CallSessionDeps,
  type CallSessionState,
  type CallTurnReply,
  type TurnLatencyRecord,
} from "./call-session.js";
