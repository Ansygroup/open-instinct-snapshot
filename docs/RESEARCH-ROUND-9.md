# Research synthesis — Round 9 references

**Metadata snapshot:** GitHub REST API repository metadata queried on 2026-11-27. Star counts are point-in-time snapshots, not current or durable popularity measures. The license column preserves the API's `license.spdx_id` value verbatim; `NOASSERTION` and `null` are deliberately not guessed or treated as reuse clearance. Repository URLs are the source pages. This is a design synthesis only: no source code, prompts, sample skills, or other repository content was copied, and none of these repositories was added as a dependency.

The “idea considered” entries are review lenses, not claims of implementation equivalence. “Taken” means only that a high-level design idea informed a local, independently written fixture or boundary; it does not imply copied code, schemas, provider behavior, or a complete feature match.

| Project | Repository | API license field | Stars on 2026-11-27 | Idea considered | Round 10 decision |
| --- | --- | --- | ---: | --- | --- |
| OpenAI Agents JS | [openai/openai-agents-js](https://github.com/openai/openai-agents-js) | `MIT` | 4,037 | Agent runs, handoffs, and trace visibility | **Taken at concept level:** added a local checksummed trace bundle and span-tree projection. No SDK dependency or provider-specific wire format. |
| OpenHands | [OpenHands/OpenHands](https://github.com/OpenHands/OpenHands) | `MIT` | 94,454 | Human review and observable agent/tool activity | **Not taken this round:** existing owner-policy boundaries remain the source of authority; no OpenHands execution or review workflow was imported. |
| LangGraph.js | [langchain-ai/langgraphjs](https://github.com/langchain-ai/langgraphjs) | `MIT` | 3,430 | Replayable orchestration state and traceable runs | **Taken at concept level:** the local event log can be serialized, checksummed, and replayed into a deterministic span tree. No graph runtime or checkpoint format was adopted. |
| Playwright MCP | [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp) | `Apache-2.0` | 40,210 | Browser inspection as a constrained tool boundary | **Taken at concept level:** added read-only browser inspection and UI assertions against an injected fake adapter. No Playwright process or live browser was used. |
| Stagehand | [browserbase/stagehand](https://github.com/browserbase/stagehand) | `MIT` | 26,166 | Semantic browser observation and element descriptions | **Not taken:** no browser driver, DOM mutation, healing loop, or provider API was added. |
| Browser Use | [browser-use/browser-use](https://github.com/browser-use/browser-use) | `MIT` | 122,213 | Agent/browser interaction surface | **Not taken:** Round 10 keeps the new inspection/assertion tools read-only and fixture-backed; it does not add an autonomous live-browser loop. |
| MCP Servers | [modelcontextprotocol/servers](https://github.com/modelcontextprotocol/servers) | `NOASSERTION` | 92,301 | Discoverable tool metadata and explicit protocol boundaries | **Taken at concept level:** added a local metadata-only `ToolCatalog`. No server implementation, transport, or code was reused. |
| MCP TypeScript SDK | [modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk) | `NOASSERTION` | 13,831 | Typed protocol integration | **Not taken:** the catalog remains a local data API; no SDK or networked MCP transport was added in this scope. |
| Anthropic Skills | [anthropics/skills](https://github.com/anthropics/skills) | `null` | 201,355 | Skill packaging and author-facing guidance | **Taken at concept level:** added five versioned, inert JSON fixture skills and a local authoring guide. No skill content or code was copied. |
| Mem0 | [mem0ai/mem0](https://github.com/mem0ai/mem0) | `Apache-2.0` | 69,543 | Fact retrieval and memory lifecycle | **Taken at concept level:** extended the local memory package with deterministic plain-file export and read-only recall. No hosted/vector store or provider integration was added. |
| Letta | [letta-ai/letta](https://github.com/letta-ai/letta) | `Apache-2.0` | 25,567 | Owner-readable, explicitly inspectable memory | **Taken at concept level:** exported memory is a stable Markdown snapshot with canonical embedded records. It remains local and does not authorize autonomous edits. |
| Langfuse | [langfuse/langfuse](https://github.com/langfuse/langfuse) | `NOASSERTION` | 37,924 | Trace visibility and run inspection | **Taken at concept level:** added a local console trace panel for already-replayed spans. No telemetry service, remote ingestion, or score workflow was introduced. |
| CrewAI | [crewAIInc/crewAI](https://github.com/crewAIInc/crewAI) | `MIT` | 61,328 | Multi-agent role coordination | **Not taken this round:** existing orchestration roles and owner-controlled tool boundaries remain; no CrewAI runtime or configuration was imported. |
| Pipecat | [pipecat-ai/pipecat](https://github.com/pipecat-ai/pipecat) | `BSD-2-Clause` | 17,478 | Streaming voice turn-taking and interruption boundaries | **Taken at concept level:** tested the existing fake-clock turn path and added fake STT/TTS provider-pair swapping between turns. No audio/network provider was contacted. |
| LiveKit Agents | [livekit/agents](https://github.com/livekit/agents) | `Apache-2.0` | 15,366 | Voice-session boundaries and provider selection | **Taken at concept level:** added an optional provider selector while keeping call handling on deterministic fakes. No LiveKit SDK, SIP leg, or live call was added. |

## Explicit avoid list

These voice/SIP projects remain excluded from dependencies and copied code pending a separate owner-approved licensing and security review:

- [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl)
- [pjsip/pjproject](https://github.com/pjsip/pjproject)
- [asterisk/asterisk](https://github.com/asterisk/asterisk)
- [signalwire/freeswitch](https://github.com/signalwire/freeswitch)

No license or star values are asserted here for the avoid-list entries; they were not part of the 15-repository metadata snapshot above. No live voice provider, browser service, model endpoint, or other external runtime was contacted as part of the Round 10 implementation.
