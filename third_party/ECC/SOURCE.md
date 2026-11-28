# Source and license record

- Repository: https://github.com/affaan-m/ECC
- Pinned commit: `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (shallow clone)
- Root license rechecked at this commit: MIT. `skills/context-and-decisions/LICENSE` is also MIT and governs that selected directory.
- **Modified for open-instinct:** the four retained documents are concise, rewritten summaries, not verbatim upstream instructions.

## Taken/adapted

- `skills/verification-loop/SKILL.md` → `adapted/verification-loop.md` — upstream sha256 `9ee288d426660b0c785f534a003a4960fb4d8083a21302d8a4fd9b035b2edbb1`; local text is rewritten and scoped to local fixtures.
- `skills/security-review/SKILL.md` → `adapted/security-review.md` — upstream sha256 `58fe0f172e73c3f870cb2e65b9dc171316643808e95e8c1a2b6ea59fc3291760`; local text is rewritten and scoped to local fixtures.
- `skills/unified-memory/SKILL.md` → `adapted/session-memory.md` — upstream sha256 `c42e96155783a44a50f13ab63e9d7f33c9d03b7a1f30777ef434401469c1630a`; local text is rewritten and scoped to local fixtures.
- `skills/context-and-decisions/SKILL.md` → `adapted/context-decisions.md` — upstream sha256 `b48edce72b47828fed94d7836237566e1b46f464050a799728b0cb7e41f11267`; local text is rewritten and scoped to local fixtures.

## Explicitly excluded reviewed paths

- `skills/security-review/SKILL.md`: provider examples and runtime advice are not carried over; only a defensive checklist is rewritten locally.
- `skills/verification-loop/SKILL.md`: shell commands and harness-specific details are not carried over.
- `skills/unified-memory/SKILL.md`: optional MCP server/setup, process variables, integrations, and external tracker advice are excluded.
- `skills/context-and-decisions/SKILL.md`: external issue-tracker, ADR-init, and unneeded framework instructions are excluded from its concise adaptation.
- `skills/osint-investigation/**` and its `LICENSE.txt`: separately licensed CC BY-SA material; excluded.
- `.agents/**`, `pi/**`, installers, hooks, commands, MCP/server configuration, scripts, and all other skills: excluded; no runtime or integration code is adopted.
- `skills/taste-application/scripts/LICENSE` and other nested license trees are outside selected paths and are not used.
