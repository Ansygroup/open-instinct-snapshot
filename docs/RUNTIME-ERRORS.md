# Runtime failure messages and checks

Round 32 reviewed four startup/storage failures and the reply-budget path. These checks use local test fixtures only; they do not contact a model provider.

| Condition | Clear English message | Coverage |
|---|---|---|
| Invalid model spec in `config.model.primary` / `INSTINCT_MODEL` | `Unknown model spec … Update config.model.primary or set INSTINCT_MODEL to a valid provider/model-id. Examples: …` | `packages/core/test/model.test.ts`; `packages/server/test/runtime-errors.test.ts` exercises boot with a bad spec. |
| Invalid reply budget | `INSTINCT_REPLY_BUDGET_MS must be a whole number from 1 to 300000 milliseconds; received "…".` Valid values are 1–300000 ms; unset means the runtime default. | `packages/server/test/runtime-errors.test.ts`; invalid values fail before the state directory is created. |
| Missing key for a key-only provider | `Missing API key for groq. Set GROQ_API_KEY.` The runtime formats model failures as `Hit a snag on my end (…). Give me a minute and try that again.` | `packages/server/test/runtime-errors.test.ts` checks the key callback without a secret; `packages/core/test/runtime.test.ts` checks the fake-model owner-facing failure. Providers with OAuth or credential-chain login, such as Anthropic/OpenAI, are not blocked by this environment-key guard; OpenAI-compatible local endpoints may be keyless. |
| Corrupt JSON memory-evolve snapshot | `Memory file "<path>" is not valid JSON. Preserve a copy before restoring or repairing it.` The loader does not rewrite or delete the damaged file. | `packages/memory-evolve/test/persistence-errors.test.ts` checks the error and byte-for-byte preservation; unsupported snapshot shapes have a separate message/test. |
| A reply exceeds the configured first-reply budget | `On it. This is taking a moment; send another message in a bit and I will have the answer here.` Work continues in the background and the eventual answer is retained for the next turn where applicable. | `packages/core/test/runtime.test.ts` exercises the fake-model timeout and later reply; `packages/server/test/slow-reply-ack.test.ts` checks the carrier acknowledgement. |

The strict JSON loader above belongs to the optional `@open-instinct/memory-evolve` JSON persistence backend. The primary runtime memory remains owner-editable Markdown; this round does not switch that backend or claim the JSON path is used by server boot.
