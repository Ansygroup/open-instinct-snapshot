# Computer action schema fixtures — Round 17

**Modified for open-instinct.** These are data-only, synthetic adaptations of action parameter shapes. They are not tool implementations. `test/round-17-action-fixtures.test.ts` validates the examples and passes them only to a local recording fake; it never creates a `ComputerBackend`, calls `desktopd`/MCP, captures the screen, writes a file, or injects mouse/keyboard input. Screenshot examples contain dimensions and `bytes: null` placeholders only.

| Upstream | License and pinned revision | Shapes adapted | Reviewed/retained source |
| --- | --- | --- | --- |
| [`trycua/cua`](https://github.com/trycua/cua) | MIT · `5723626d5c86fa41d39e0be9ed6e122a0d8ed6e8` | click, type_text, scroll, get_desktop_state → screenshot, press_key → key | `third_party/trycua-cua/SOURCE.md`; contract manifest snapshot |
| [`vercel-labs/agent-desktop`](https://github.com/vercel-labs/agent-desktop) | Apache-2.0 · `ce2ddf07226346818de2a1c6bae9869cfad142df` | click, type, scroll, screenshot, press → key, wait modes | `third_party/agent-desktop/SOURCE.md`; action enum and relevant reference docs |
| [`simular-ai/Agent-S`](https://github.com/simular-ai/Agent-S) | Apache-2.0 · `4d0ea23881959656c92dcf1ff90019ff83f75455` | click, type, scroll, observation.screenshot → screenshot, hotkey → key, wait | `third_party/agent-s/SOURCE.md`; only source hashes retained because the reviewed methods contain live `pyautogui` generation/capture paths |

The JSON records the source file and API name per definition, the local modifications, a fake-only example, and the source-level skips. Fields that could expand risk were reduced or capped: no screenshot output path, no live image bytes, no `--force` key escape hatch, short wait/text bounds, and no driver dispatch. The CUA snapshot declares no dedicated wait tool, so none is attributed to that repo.

The retained license copies and source hashes are also listed in `THIRD_PARTY_NOTICES.md` and `docs/VENDORING.md`. The source projects' upstream files and root licenses were not edited.
