# Source snapshot: chrome-devtools-mcp

- Repository: https://github.com/ChromeDevTools/chrome-devtools-mcp
- Pinned commit: `597b029dc9f1c1bbb48b71dc3d8abf25efec6f8c`
- License path: `LICENSE` (Apache-2.0; SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`)

## Round 16 source selections

- Selected files are retained verbatim under this folder; SHA-256 values and inert local sample IDs follow. No upstream implementation is executed.
- `skills/a11y-debugging/SKILL.md` — SHA-256 `e6e1620e4c1d54bef04c3de1bdabb327602b62b7b3db703557865eac84b871b1` → `packages/plugin-skills/samples/a11y-snapshot-review/1.0.0/`; adapted as a fake-only `oi-skill-v1` fixture.
- `skills/inspect-in-devtools/SKILL.md` — SHA-256 `bb78baed2eeec61394aef0319a67f9dde770a576bc0a4ee0b988d7a4be7f02de` → `packages/plugin-skills/samples/devtools-observation-triage/1.0.0/`; adapted as a fake-only `oi-skill-v1` fixture.
- `skills/troubleshooting/SKILL.md` — SHA-256 `80357d865f9604c12403b9754c1a513d4ee8afcfda84423c7a0e62a246c472f7` → `packages/plugin-skills/samples/devtools-connection-triage/1.0.0/`; adapted as a fake-only `oi-skill-v1` fixture.

## Round 17 source selection

- `skills/memory-leak-debugging/SKILL.md` — SHA-256 `895127ac55a3f2c4e0ca9be496e84165eee6408637c2bcc5516d69170a8de80e` → `packages/plugin-skills/samples/memory-leak-debugging/1.0.0/`; adapted to invented heap-summary fields only. No DevTools MCP tool, heap snapshot, CDP session or browser action is invoked.

The root license applies to the selected paths; no closer nested license file was present in their source directory. The local adaptation strips the real client/runtime path and uses only synthetic rows.
