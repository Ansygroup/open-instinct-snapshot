# Security notes: local-first boundaries

## Where data lives

For a self-hosted run, agent state is rooted at `INSTINCT_DATA_DIR`; by default that is `./.instinct` (or `/data` when that directory exists). Local memory, session transcripts, audit records, configuration and other state are written under that root. There is no automatic cloud sync in the local runtime. Protect the host and its data directory, and make backups deliberately.

“Local-first” describes persistence, not an offline guarantee. A configured model provider receives the prompt/context needed for its request; enabled channels and integrations send their relevant traffic to those services. A hosted deployment stores data on its host. Review each provider’s retention and access terms before enabling it.

## Credential lookup

The server receives an explicit environment object (`main.ts` passes `process.env`; tests and embedders can pass their own). Model credentials are looked up by provider in `packages/server/src/boot.ts` (`PROVIDER_KEY_ENV` / `modelApiKeyFor`), such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or the provider-specific names documented in [`docs/KEYS.md`](docs/KEYS.md). An OpenAI-compatible endpoint also needs `OPENAI_BASE_URL`; its key is supplied separately and is not stored on the resolved model descriptor. Optional integration credentials are read by the corresponding server/package adapters from their configured environment names. CLI setup may write supported identity or webhook credentials under `<data-dir>/secrets/`; do not assume arbitrary environment keys are loaded from files.

## Logging rule and scope

Credential values and authorization headers must not be written to logs, prompts, ordinary memory, or shell-command environments. Treat logs and persisted agent state as sensitive regardless: the local `ConsoleOutbox` intentionally logs outbound message text, and audit records contain activity needed for review. This note is a design rule, not a claim that every vendor SDK or every runtime path has been independently audited or redacted.

`packages/server/test/security-notes.test.ts` exercises startup with a fake model and synthetic key-shaped sentinels, then scans the captured startup logs for key-like patterns. It performs no provider request and uses no real credential. That narrow test is not proof of production log safety or of external-service behavior.
