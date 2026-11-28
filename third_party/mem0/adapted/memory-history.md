# Local Memory Change-History Fixture

> **Attribution:** adapted from `mem0ai/mem0` `mem0-ts/src/oss/src/storage/MemoryHistoryManager.ts` at commit `cae3d8cda89437863e047a311688d7f44cceef60` (Apache-2.0).
>
> **Modified for open-instinct.** This describes a fake history record; no upstream storage class or persistence code is copied into the running package.

## Review steps

1. Represent an add, update, or forget request with synthetic before/after values.
2. Keep the owner-policy decision separate from the requested change. A fixture alone cannot authorize a real write or erase.
3. Record a bounded test receipt in `OutcomeLedger`; do not put raw user data or secrets in evidence.
4. Treat delete/forget as a requested state transition, not proof that an external or durable store was erased.
5. Report only what the test observed. No background worker, network call, telemetry event, or long-lived storage is included.
