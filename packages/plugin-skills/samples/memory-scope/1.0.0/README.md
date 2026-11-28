# Local Memory Scope Fixture

**Modified for open-instinct.** Adapted from `mem0ai/mem0` at commit `cae3d8cda89437863e047a311688d7f44cceef60`; source `mem0-ts/src/oss/src/memory/memory.types.ts` is retained at `third_party/mem0/mem0-ts/src/oss/src/memory/memory.types.ts`. License: Apache-2.0, `third_party/mem0/LICENSE`.

This unsigned fixture uses invented local-only scope, expiry, and conflict rows. It declares `fixture.round20.rows` and `fixture.read`. No SDK, hosted key, endpoint, telemetry client, embedding provider, or persistent memory service is included; telemetry is absent, not merely disabled by configuration.
