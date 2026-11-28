<!-- Copyright (c) the project owner -->
# Third-Party Notices

## Apache-2.0 — audit redaction

- **Project:** [`OpenMausBot`](https://github.com/milind-soni/OpenMausBot)
- **Checked-out commit:** `95f3c9f1628ce72b8b83373af7bfa46400f1c187`
- **License:** Apache-2.0. The source-root `LICENSE` and `NOTICE` are retained verbatim in `third_party/secret-redaction/`; a package attribution is also included with `@open-instinct/audit-redaction`.
- **Source retained:** `shared/redact.ts` under `third_party/secret-redaction/shared/`.
- **Adapted file:** `packages/audit-redaction/src/index.ts` adapts credential-pattern redaction from `shared/redact.ts` and generic field-name classification from inspected `server/redact.ts`. It is marked “Modified for open-instinct”; product-specific field names and dependencies were not carried forward.
- **Scope exclusion:** Nothing under `enterprise/` was read or copied. The product name and mascot are not used in Open Instinct's UI or API.

## MIT — bounded flow graph primitives

- **Project:** [`FewChat`](https://github.com/jasonc00person/fewchat)
- **Checked-out commit:** `0ffb19436be797441b37e22e69bf987f3d769fd9`
- **License:** MIT, copyright Jason Cooperson (2026); full upstream `LICENSE` is retained at `third_party/fewchat/LICENSE` and copied to `packages/flows/LICENSES/FewChat-MIT.txt`.
- **Source snapshots:** `src/graph.ts`, `src/flows.ts`, and `src/comments.ts` are retained verbatim under `third_party/fewchat/src/`.
- **Adapted file:** `packages/flows/src/index.ts`, marked “Modified for open-instinct,” adapts the bounded graph/node-port model, step-limited walker, injected channel/action/clock ports, and whole-keyword matching. The schema is revalidated and bounded locally. Cloudflare D1, queues, Meta/Instagram clients, product account policy, and persistence were not copied.
- **Tests:** local flow tests use only in-memory fake channel/action/clock ports; no live integration is configured.

## MIT — synthetic SEO fixture projections

- **Project:** [`open-seo`](https://github.com/every-app/open-seo)
- **Checked-out commit:** `6f68494e92a695db17f4b22da25e84b9bf1e582c`
- **License:** MIT, copyright Ben Senescu (2026); full upstream `LICENSE` is retained at `third_party/open-seo/LICENSE` and copied to `packages/tool-runtime/LICENSES/OpenSEO-MIT.txt`.
- **Source snapshots:** `research-keywords.ts`, `site-audit-tools.ts`, and the reviewed corresponding tests are retained under `third_party/open-seo/src/server/mcp/tools/`.
- **Adapted file:** `packages/tool-runtime/src/seo-fixtures.ts`, marked “Modified for open-instinct,” adapts the per-seed keyword-result projection and grouped, severity-prioritized, sampled, paged site-audit issue presentation. It only reads bounded caller-supplied synthetic fixtures; it does not call OpenSEO project authorization, paid keyword providers, billing, repositories, storage, workflows, Lighthouse, DNS, or a crawler.
- **Tests:** local ToolRuntime integration tests use synthetic rows and `.test` URLs; no network or account is used.

## OpenMausBot Round 12 review — no additional code copied

At the same Apache-2.0 revision above, `server/agent-tool-policy.ts`, `packages/phone-protocol/src/approval-mode.ts`, `src/lib/approval-summary.ts`, `server/step-summary.ts`, `packages/phone-protocol/src/app-triggers.ts`, `server/app-trigger-broker.ts`, and a broker retry test were reviewed outside `enterprise/`. No additional file or dependency was copied. The built-in tool allowlist is product-specific; approval levels map individual provider engines and app/UI card contracts; step summaries depend on a large product display model; and the trigger broker performs authenticated requests to a separate connected-app service with durable lifecycle and queue semantics. These are not safe standalone adapters for this workspace. The local approval-token hardening is original Open Instinct code, not copied from OpenMausBot.

## License scope

The Open Instinct workspace root `LICENSE` and all upstream `LICENSE` files remain untouched. New package manifests remain `UNLICENSED`; each adapted MIT component carries its attribution and exact license copy in its package notice/license directory as well as its upstream source snapshot in `third_party/`.

## Round 15 Part S — fixture-backed skill adaptations

Owner-approved MIT/Apache-2.0 source files were selectively adapted to the local `oi-skill-v1` plugin format. The exact upstream files and root licenses are retained under `third_party/`; package-distribution copies of the licenses are in `packages/plugin-skills/LICENSES/`. Each local version includes a README marked **“Modified for open-instinct.”** Adaptations are inert JSON fixture/report shapes only; no upstream executable code, scripts, network handlers, or real user data are included. Fake-only tests and the local owner-policy signature gate are in `packages/plugin-skills/test/round15-source-skills.test.ts`.

- **MIT — Addy Osmani, `addyosmani/agent-skills`, commit `e997ac5b9a74eab332d5e9793bb38a38c8cfdd74`:** `skills/accessibility-engineering/SKILL.md` → `accessibility-audit`; `skills/security-and-hardening/SKILL.md` → `security-review`; `skills/context-engineering/SKILL.md` → `context-map`. Verbatim source snapshots and `LICENSE` are under `third_party/agent-skills/`.
- **MIT — Ilias Ism, `Illyism/seo-skills`, commit `543ec5df0045883dabc0250187975143a673a696`:** `content/intro/SKILL.md` → `seo-blog-intro`; `content/unslop-seo/SKILL.md` → `seo-fact-check`. Verbatim source snapshots and `LICENSE.md` are under `third_party/seo-skills/`.
- **MIT — Leonardo Flores, `softaworks/agent-toolkit`, commit `3027f20f3181758385a1bb8c022d4041dfb4de84`:** `skills/qa-test-planner/SKILL.md` → `qa-test-plan`. Verbatim snapshot and `LICENSE` are under `third_party/agent-toolkit/`; the Figma/live-service workflow is excluded from the local adaptation.
- **MIT — Trystan Sarrade, `Trystan-SA/product-engineer-skills`, commit `5e0534c97f29b82a5e2077000eb1cb8732f03296`:** `skills/feature-brief/SKILL.md` → `feature-brief`; `skills/user-interviews/SKILL.md` → `user-interviews`; `skills/unhappy-paths/SKILL.md` → `unhappy-paths`. Verbatim source snapshots and `LICENSE` are under `third_party/product-engineer-skills/`; all examples are synthetic and contain no participant data.
- **Apache-2.0 — theMobiusStrip, `theMobiusStrip/agentic-security-playbooks`, commit `cbd49f8467d55c480e1ba20a101c15b57508f912`:** `agentic-security-playbook.md` → `agent-safety-review`. Verbatim snapshot and `LICENSE` are under `third_party/agentic-security-playbooks/`; the fixture renders instruction-like content as untrusted data and does not execute it.

The adapted sample IDs are `accessibility-audit`, `security-review`, `context-map`, `feature-brief`, `user-interviews`, `unhappy-paths`, `qa-test-plan`, `seo-blog-intro`, `seo-fact-check`, and `agent-safety-review` (10 upstream files).

## Apache-2.0 — Headroom design reference for bounded output shaping

- **Project:** [`headroomlabs-ai/headroom`](https://github.com/headroomlabs-ai/headroom)
- **Pinned commit:** `6a50f22cb38df8a57ff628db6540a54932bb786e`.
- **License and notice:** the root Apache-2.0 `LICENSE` and root `NOTICE` are retained verbatim under `third_party/headroom/`; the reviewed `headroom/proxy/output_shaper.py` snapshot is also retained there for review provenance.
- **Local code:** `packages/context/src/output-limit.ts` is original Open Instinct code, marked “Modified for open-instinct.” Headroom is credited only for the general design idea of a separate output-shaping boundary; no source code, dependency, model, proxy, provider logic, or asset was reused.
- **Boundary:** the limiter caps final Context.dev answer text by UTF-8 bytes including its untrusted wrapper, gives complete source URLs priority, reports omissions, and is tested with injected fake responses only.

## Round 16 — plugin skill fixtures

Twelve additional upstream skill files were adapted into inert `oi-skill-v1` sample packages. Each adapted package is marked **Modified for open-instinct** and validated with fake rows and the local owner-policy gate in `packages/plugin-skills/test/round15-source-skills.test.ts`. No upstream tool handler is executable in these samples; no live endpoint, credential, or key is included in the adapted JSON.

- **MIT — Addy Osmani, [`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills), commit `e997ac5b9a74eab332d5e9793bb38a38c8cfdd74`:** `skills/test-driven-development/SKILL.md` → `test-plan-red-green`; `skills/debugging-and-error-recovery/SKILL.md` → `debugging-triage`; `skills/api-and-interface-design/SKILL.md` → `api-contract-review`. Source text and license are retained under `third_party/agent-skills/`; package license copy: `packages/plugin-skills/LICENSES/AgentSkills-MIT.txt`.
- **MIT — Ilias Ism, [`Illyism/seo-skills`](https://github.com/Illyism/seo-skills), commit `543ec5df0045883dabc0250187975143a673a696`:** `copywriting/understand-customers/SKILL.md` → `customer-pain-map`; `seo/internal-linking/SKILL.md` → `internal-link-audit`. Source text and license are retained under `third_party/seo-skills/`; package license copy: `packages/plugin-skills/LICENSES/SeoSkills-MIT.txt`.
- **MIT — Leonardo Flores, [`softaworks/agent-toolkit`](https://github.com/softaworks/agent-toolkit), commit `3027f20f3181758385a1bb8c022d4041dfb4de84`:** `skills/backend-to-frontend-handoff-docs/SKILL.md` → `api-handoff`; `skills/crafting-effective-readmes/SKILL.md` → `readme-brief`. Source text and license are retained under `third_party/agent-toolkit/`; package license copy: `packages/plugin-skills/LICENSES/AgentToolkit-MIT.txt`.
- **MIT — Trystan Sarrade, [`Trystan-SA/product-engineer-skills`](https://github.com/Trystan-SA/product-engineer-skills), commit `5e0534c97f29b82a5e2077000eb1cb8732f03296`:** `skills/flow-test/SKILL.md` → `flow-ux-budget`; `skills/happy-path-audit/SKILL.md` → `happy-path-audit`. Source text and license are retained under `third_party/product-engineer-skills/`; package license copy: `packages/plugin-skills/LICENSES/ProductEngineerSkills-MIT.txt`.
- **Apache-2.0 — Chrome DevTools contributors, [`ChromeDevTools/chrome-devtools-mcp`](https://github.com/ChromeDevTools/chrome-devtools-mcp), commit `597b029dc9f1c1bbb48b71dc3d8abf25efec6f8c`:** `skills/a11y-debugging/SKILL.md` → `a11y-snapshot-review`; `skills/inspect-in-devtools/SKILL.md` → `devtools-observation-triage`; `skills/troubleshooting/SKILL.md` → `devtools-connection-triage`. Source text and license are retained under `third_party/chrome-devtools-mcp/`; package license copy: `packages/plugin-skills/LICENSES/ChromeDevTools-Apache-2.0.txt`.

**Reviewed and skipped:** `upstash/context7` `packages/tools-ai-sdk/src/tools/resolve-library-id.ts` and `packages/tools-ai-sdk/src/tools/query-docs.ts` instantiate the live Context7 SDK client and use `CONTEXT7_API_KEY` behavior. They were not retained or adapted; no endpoint/client/key behavior is present in this round's plugin samples.

## Round 17 — computer action schema fixtures

The 17 definitions in `packages/computer/fixtures/round-17/action-contracts.json` are data-only schemas and synthetic examples, marked **Modified for open-instinct** per action. Their input examples are passed only to a local recording fake by `packages/computer/test/round-17-action-fixtures.test.ts`. No upstream driver, backend, OS adapter, screenshot capture, network call, or real input path is used.

- **MIT — Cua AI, [`trycua/cua`](https://github.com/trycua/cua), commit `5723626d5c86fa41d39e0be9ed6e122a0d8ed6e8`:** adapted `click`, `type_text`, `scroll`, `get_desktop_state` (screenshot), and `press_key` (key) from `libs/cua-driver/contract/manifest.json` (SHA-256 `3a12c133d0df03a708af332c4fabb8168a1650c2679efaa7525606faa42fb7d2`). The manifest and root `LICENSE.md` (SHA-256 `c0779290c1d4783169aa3dbfb55feb505e563ef8a004bbf55298ceffcfbda8d9`) are retained under `third_party/trycua-cua/`. Wait is explicitly skipped because this pinned manifest has no dedicated wait tool.
- **Apache-2.0 — Vercel Labs, [`vercel-labs/agent-desktop`](https://github.com/vercel-labs/agent-desktop), commit `ce2ddf07226346818de2a1c6bae9869cfad142df`:** adapted `click`, `type`, `scroll`, `screenshot`, `press` (key), and the documented wait modes from the action enum and reference docs. The root `LICENSE` (SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`), `crates/core/src/actions/action.rs`, and five command reference files are retained under `third_party/agent-desktop/`; file hashes are recorded in `SOURCE.md`. Local shapes remove screenshot output paths, live readback, the `--force` key option, and driver dispatch; wait, text and coordinate bounds are locally constrained.
- **Apache-2.0 — Simular AI, [`simular-ai/Agent-S`](https://github.com/simular-ai/Agent-S), commit `4d0ea23881959656c92dcf1ff90019ff83f75455`:** adapted click/type/scroll/hotkey/wait signatures from `gui_agents/s1/aci/WindowsOSACI.py` (SHA-256 `e3a5ddeb944ea0dff5a0e88a137219cd89338aa3e9466720f9f9513d767e3196`) and the screenshot observation shape from `gui_agents/s1/cli_app.py` (SHA-256 `b0ef562ec2303eb7066e9bac02c0a93f4f759e4d54aba17ac8407b43f4b77270`). The root Apache `LICENSE` (SHA-256 `43070e2d4e532684de521b885f385d0841030efa2b1a20bafb76133a5e1379c1`) and source-hash review are under `third_party/agent-s/`. The implementation files were intentionally not retained: they generate or call `pyautogui` and desktop capture. No such code was copied or executed; only signatures and documentation informed schemas.

All three license files are retained verbatim. Screenshot outputs are placeholder dimensions with null bytes; local tests report **46/46 computer package tests passing**. Full source-level decisions and snapshots are documented in `packages/computer/fixtures/round-17/README.md` and `docs/VENDORING.md`.

## Round 17 — eight additional plugin-skill fixtures

Eight bounded `oi-skill-v1` packages were adapted from four pinned skill repositories. All are explicitly **Modified for open-instinct**, declare `fixture.read`, contain invented strings only, and have unsigned fixture placeholders. The index is `packages/plugin-skills/samples/round-17-index.json`; all exact retained-source paths, pins, license paths and hashes are checked by `round17-source-skills.test.ts`.

- MIT — Trystan Sarrade, `Trystan-SA/product-engineer-skills` @ `5e0534c97f29b82a5e2077000eb1cb8732f03296`: `ab-test-design` (`6a1fdc252bf24c646b50e9b65d3676f782e45dff5012c088bad7d8b6eec3c954`), `adoption-plan` (`fc207c29da44b5a48dfbc1607f813d67726d031f58413fe5ab50f2c40f1898a5`), `instrument-feature` (`cab40494c8c6d575d85da57723ef351510f82ada4327cd11f82c47171a0c70b2`), and `launch-review` (`9fccfcaa74066aab01a5c52eea3945bb2aefd3ba21ef01b2ed96ee05b82bbc74`). Retained under `third_party/product-engineer-skills/` with its MIT license.
- MIT — Leonardo Flores, `softaworks/agent-toolkit` @ `3027f20f3181758385a1bb8c022d4041dfb4de84`: `c4-architecture` (`e27b4bac48f6da02183013f5ae8e35573774d96a3c5bf1ca24870a045135d1a6`) and `requirements-clarity` (`c554f7779a6e8ba4f89c8f7b79738d2825aa39c64d2b5dcc36006534ef564924`); retained under `third_party/agent-toolkit/` with its MIT license.
- MIT — Ilias Ism, `Illyism/seo-skills` @ `543ec5df0045883dabc0250187975143a673a696`: `seo-title-optimization` (`c50bb7d1c675c4dc7c374cb6b935c2b851c760334b163f9fe44d6b70c3032be7`); retained under `third_party/seo-skills/` with its MIT license.
- Apache-2.0 — Chrome DevTools contributors, `ChromeDevTools/chrome-devtools-mcp` @ `597b029dc9f1c1bbb48b71dc3d8abf25efec6f8c`: `memory-leak-debugging` (`895127ac55a3f2c4e0ca9be496e84165eee6408637c2bcc5516d69170a8de80e`); retained under `third_party/chrome-devtools-mcp/` with its Apache-2.0 license. No DevTools/CDP call, browser session or heap snapshot was used.

No upstream script, calculator, analytics vendor, SEO search source, project editor, Chrome session, or live endpoint is copied or invoked. Tests load all eight packages in fixture mode, render only local recording-fake rows, check policy denial, and independently verify the SHA-256 of each retained source file. The local Skills/Finance console projection is read-only and displays only these data-only skill summaries and built-in synthetic finance results.

## Round 19 — selected workflow and task-agent sources

All locally adapted material is marked **Modified for open-instinct**. The pinned upstream licenses and source hashes are retained under `third_party/`; the plugin-skill distribution carries license copies in `packages/plugin-skills/LICENSES/`, and the task-agent package carries the agency-agents MIT license in `packages/task-agents/LICENSES/`. Samples contain synthetic text only and are not executable upstream agents or tools.

- **MIT — GitHub, [`github/spec-kit`](https://github.com/github/spec-kit), commit `f2010547121b3351e4923fe467205079e4593a32`:** selected Lean workflow command and template snapshots are retained under `third_party/spec-kit/`. The five local Spec Kit `oi-skill-v1` samples are inert fixture data; `packages/task-agents/templates/` contains independent local rewrites. No upstream installer, catalog, extension runtime, or integration is included.
- **MIT — Affaan Mustafa, [`affaan-m/ECC`](https://github.com/affaan-m/ECC), commit `4adeee6732a12d1540f49a4d50a38ce8c97f9a53`:** four concise rewritten notes under `third_party/ECC/adapted/` and four data-only skill fixtures. The selected `context-and-decisions` directory has its own MIT license, separately retained and copied to the plugin package. No hook, shell command, provider, memory service, or tracker is imported.
- **MIT — AgentLand Contributors, [`msitarzewski/agency-agents`](https://github.com/msitarzewski/agency-agents), commit `8ae6164602c95ca78828b148b9052460ee426885`:** 16 local role summaries under `third_party/agency-agents/adapted-roles/` and tool-free role metadata in `@open-instinct/task-agents`. Role prompts, tool lists, search steps, automation, and runtime are not copied.
- **MIT — Jake Schincariol, [`Jakeschincariol/instagram-agent-skill`](https://github.com/Jakeschincariol/instagram-agent-skill), commit `d03c56bb598be770c60b201f94237e5d1a4268a6`:** three rewritten drafting and synthetic-analytics notes plus three data-only fixtures. There is no Instagram API, account reader, scraper, scheduler, or posting client.
- **MIT — Jake Schincariol, [`Jakeschincariol/youtube-agent-skill`](https://github.com/Jakeschincariol/youtube-agent-skill), commit `a2feb2104981a375ffd4f87ee04f4f5344ac43c6`:** three rewritten drafting and synthetic-analytics notes plus three data-only fixtures. There is no YouTube API, channel reader, scraper, scheduler, or publishing client.
- **Apache-2.0 — OmniSecure Inc., [`usestrix/strix`](https://github.com/usestrix/strix), commit `aa66dc203809235d11a3d117a9f8d524a1d741ee`:** only the root Apache-2.0 `LICENSE` is retained in `third_party/strix/`. The 564 tracked paths and their blob SHA-256 values are recorded in `docs/vendor-dispositions/strix-aa66dc2.json`; all other paths are excluded. No Strix code, prompt, skill, test, or runtime is included. `@open-instinct/owner-review` is original local code, not a Strix code adaptation; it performs bounded, owner-scoped static reads and has no network or execution capability.

The 15 Round 19 plugin fixtures (five Spec Kit, four ECC, three Instagram, three YouTube) are unsigned and synthetic, declare only `fixture.round19.rows` and `fixture.read`, and execute only local fixture code under the owner-policy gate. The task-agent workflow uses parent-only, non-nesting child assignments; social drafts remain local and require explicit approval before the service calls only an in-memory fake receiver. No real account, service, endpoint, or external effect was used.

## Round 20 — skill lifecycle fixture

- **MIT — Jesse Vincent, `obra/superpowers`, commit `22f0b463e7a5e579904dd6211a520321035526f7`.** Upstream `LICENSE` and the two selected skill-authoring source snapshots are retained under `third_party/superpowers/`; package license copy: `packages/plugin-skills/LICENSES/Superpowers-MIT.txt`.
- Local adaptations `skill-lifecycle` and `skill-rationalization-test` are marked **Modified for open-instinct**, use invented data-only fixture rows, require `fixture.read`, and record fake test evidence through the outcome ledger. They do not run scripts, dispatch agents, invoke services, or claim a behavioral evaluation.

## Round 20 — Mem0 local-memory fixtures

Apache-2.0 — `mem0ai/mem0`, commit `cae3d8cda89437863e047a311688d7f44cceef60`; the pinned root license and selected verbatim sources are in `third_party/mem0/`, with the package license copy at `packages/plugin-skills/LICENSES/Mem0-Apache-2.0.txt`. The upstream tree has no root `NOTICE`; the local provenance and disposition notice is `third_party/mem0/NOTICE`. Only `mem0-ts/src/oss/src/memory/memory.types.ts` and `mem0-ts/src/oss/src/storage/MemoryHistoryManager.ts` are retained as source snapshots. `memory-scope` and `memory-history` are **Modified for open-instinct** fake-data fixtures. Hosted API/key code and default-on telemetry paths are explicitly excluded; no Mem0 runtime or network behavior is included.

## Round 20 — fake-only evaluation fixture

MIT — `promptfoo/promptfoo`, commit `8304fbf1967a46b337b571c325abb10cc17565cd`; pinned root license and the one retained mock-provider source snapshot are under `third_party/promptfoo/`, with package license copy `packages/plugin-skills/LICENSES/Promptfoo-MIT.txt`. The local `eval-signal-boundary` sample is **Modified for open-instinct** and contains invented rows only. The upstream hosted-model configuration/API-key path, runner, and network provider code are not included or executed.

## Round 20 — neutral design-brief fixture

MIT — `Leonxlnx/taste-skill`, commit `952435f63acece7d2fcb4b4d3c1786c1c43603e0`; root license and the one selected generic reference snapshot are retained under `third_party/taste-skill/`, with package license copy `packages/plugin-skills/LICENSES/TasteSkill-MIT.txt`. The local `design-brief-integrity` sample is **Modified for open-instinct**, uses invented facts only, and includes no brand, logo, mascot, or visual asset. No hook, browser check, or external service is included.
