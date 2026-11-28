<!-- Copyright (c) the project owner -->
# @open-instinct/voice-telephony

Hexagonal ports, deterministic fakes, strict policy gate, and `CallSession` state machine for voice & telephony (all in-memory fakes only; zero real calls or live provider dependencies).

## Capabilities

1. **Hexagonal Ports & Deterministic Fakes (`src/ports.ts`, `src/fakes.ts`)**
   - `SttPort`, `TtsPort`, `VadPort`, `TelephonyPort`, and `VoiceClock`
   - `FakeSttAdapter`, `FakeTtsAdapter`, `FakeVadAdapter`, `FakeTelephonyAdapter`, and `FakeVoiceClock`
2. **Non-Bypassable Policy Gate (`src/policy-gate.ts`)**
   - Token-bound owner approval required before any outbound call via `@open-instinct/language-ux` `parseApprovalVerdict(..., { involvesCall: true })` (casual words like `"ok"`, `"sure"`, `"تمام"`, `"vale"` never approve; single-use replay-protected approval tokens)
   - Emergency numbers (`911`, `112`, `999`, `122`, `123`, `180`, `190`, `110`, `119`, `000`, `100`, `101`, `102`, `108`, `988`) unconditionally blocked
   - Callee Do-Not-Call (`DNC`) registry enforcement
   - Callee-timezone quiet hours enforcement (default `21:00`–`08:00` local time in callee IANA timezone)
   - Mandatory caller identification script at call start across all 7 supported locales (`en`, `ar`, `es`, `fr`, `hi`, `pt`, `de`)
   - Recording **OFF by default**; when requested, requires per-locale recording disclosure + explicit callee consent before recording activates
   - Zero payments/financial credentials over voice (`VoicePaymentGuard` blocks card numbers, CVVs, OTPs, IBANs, wire/transfer authorization phrases)
   - Per-call USD budget & max-duration hard cutoffs, redacted phone/PII audit log, and global `VoiceKillSwitch` terminating all active sessions immediately
3. **`CallSession` State Machine (`src/call-session.ts`)**
   - Deterministic lifecycle (`pending_approval` -> `approved` -> `dialing` -> `identifying` -> `awaiting_recording_consent` -> `active` -> `completed` / `terminated_kill_switch` / `terminated_budget` / `terminated_policy`)
   - Sub-budget turn-taking (`handleCalleeUtterance`: `SttPort` -> agent handler -> `TtsPort` -> `TelephonyPort`) and immediate barge-in cancellation when `VadPort` detects callee speech mid-playback.
   - Optional `VoiceProviderRouterPort` captures one STT/TTS pair for an entire turn; the in-memory `FakeVoiceProviderRouter` can swap pairs between turns and records the selected provider ID alongside deterministic latency. A fake-clock regression verifies the 185 ms and 110 ms provider-specific turn paths; no live provider or service is called.

## Permissive Prior Art Cited (Ideas Only, Zero Copied Code)

- `ggml-org/whisper.cpp` (MIT), `SYSTRAN/faster-whisper` (MIT), `alphacep/vosk-api` (Apache-2.0) — streaming/chunked STT port boundaries
- `snakers4/silero-vad` (MIT) — speech-start / speech-end VAD event framing for barge-in
- `hexgrad/kokoro` (Apache-2.0) — low-latency chunked TTS synthesis stream cancellation
- `pipecat-ai/pipecat` (BSD-2-Clause), `livekit/agents` & `livekit/sip` (Apache-2.0) — turn-taking pipeline & barge-in interruption state machine
- `drachtio/drachtio-server` (MIT), `jambonz` (MIT) — clean SIP/telephony call-leg control separation
- Strictly excluded: `piper1-gpl`, `pjproject`, `asterisk`, `freeswitch`.
