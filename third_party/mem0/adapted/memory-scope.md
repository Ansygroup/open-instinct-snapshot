# Local Memory Scope Fixture

> **Attribution:** adapted from `mem0ai/mem0` `mem0-ts/src/oss/src/memory/memory.types.ts` at commit `cae3d8cda89437863e047a311688d7f44cceef60` (Apache-2.0).
>
> **Modified for open-instinct.** The fields below describe synthetic examples only; they are not a Mem0 client or a persistent storage adapter.

## Local-only boundaries

- Keep each fixture explicitly scoped; do not infer a real person, account, workspace, or session identifier.
- Treat retention as an explicit synthetic expiry field. A fixture expiry does not schedule deletion or make a durable-retention promise.
- Use a small, fixed result limit. Do not embed external similarity services, embeddings, or model calls.
- Surface conflicting preferences as an owner decision; do not silently choose one candidate.
- Require the declared `fixture.read` policy for rendering. Trusted publisher signing and version acceptance remain owner-controlled.
- Store only fake test output in the outcome ledger. Do not save user conversation, secrets, keys, endpoint URLs, or telemetry.
