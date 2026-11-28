// Copyright (c) the project owner

/**
 * Pi-model-backed `MemoryExtractor` adapter for after-turn conversation learning.
 * Uses the existing `@earendil-works/pi-agent-core` / `@earendil-works/pi-ai` model
 * abstraction (`Agent` with zero tools, single turn) so tests can reuse `fauxAssistantMessage`
 * or pass a `FakeMemoryExtractor` directly—zero direct HTTP or network calls.
 */
import { Agent, type StreamFn } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type {
  ConversationTurn,
  ExtractedCandidate,
  MemoryCategory,
  MemoryExtractor,
} from "@open-instinct/memory-evolve";

const VALID_CATEGORIES = new Set<MemoryCategory>([
  "preference",
  "profile",
  "relationship",
  "routine",
  "constraint",
  "fact",
]);

const EXTRACTION_SYSTEM_PROMPT = [
  "You extract durable personal memory facts and explicit user corrections from an owner-assistant turn.",
  "Return ONLY a JSON array of objects (no prose, no markdown fences if possible).",
  "Each item must have:",
  '  { "kind": "fact" | "correction", "category": "preference" | "profile" | "relationship" | "routine" | "constraint" | "fact", "key": "<short_snake_case_topic>", "value": "<concise statement in the owner\'s language>", "confidence": 0.0..1.0, "highImpact": boolean }',
  "Use kind=\"correction\" ONLY when the owner explicitly corrects, overrides, or updates an earlier fact or preference.",
  "Return [] when nothing durable was stated.",
].join("\n");

export interface ModelExtractorOptions {
  model: Model<any>;
  streamFn?: StreamFn;
  getApiKey?: (provider: string) => Promise<string | undefined> | string | undefined;
}

export function parseExtractedJson(raw: string): ExtractedCandidate[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Strip optional ```json ... ``` code fences
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  const start = unfenced.indexOf("[");
  const end = unfenced.lastIndexOf("]");
  if (start < 0 || end < start) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const out: ExtractedCandidate[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const key = typeof rec.key === "string" ? rec.key.trim() : "";
    const value = typeof rec.value === "string" ? rec.value.trim() : "";
    if (!key || !value) continue;

    const kind = rec.kind === "correction" ? "correction" : "fact";
    const rawCat = typeof rec.category === "string" ? (rec.category as MemoryCategory) : "fact";
    const category: MemoryCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : "fact";
    const confidence =
      typeof rec.confidence === "number" && Number.isFinite(rec.confidence)
        ? Math.max(0, Math.min(1, rec.confidence))
        : undefined;
    const highImpact = typeof rec.highImpact === "boolean" ? rec.highImpact : undefined;
    const tags = Array.isArray(rec.tags)
      ? rec.tags.filter((t): t is string => typeof t === "string")
      : undefined;

    out.push({
      kind,
      category,
      key,
      value,
      ...(confidence !== undefined ? { confidence } : {}),
      ...(highImpact !== undefined ? { highImpact } : {}),
      ...(tags ? { tags } : {}),
    });
  }
  return out;
}

export class ModelMemoryExtractor implements MemoryExtractor {
  private readonly opts: ModelExtractorOptions;

  constructor(opts: ModelExtractorOptions) {
    this.opts = opts;
  }

  async extract(turns: readonly ConversationTurn[]): Promise<ExtractedCandidate[]> {
    if (turns.length === 0) return [];
    const transcript = turns
      .map((t) => `${t.role === "owner" ? "Owner" : "Assistant"}: ${t.text}`)
      .join("\n\n");

    const agent = new Agent({
      initialState: {
        systemPrompt: EXTRACTION_SYSTEM_PROMPT,
        model: this.opts.model,
        thinkingLevel: "minimal",
        tools: [],
        messages: [],
      },
      streamFn: this.opts.streamFn ?? (streamSimple as StreamFn),
      getApiKey: this.opts.getApiKey,
      toolExecution: "sequential",
    });

    await agent.prompt(`Extract durable facts or corrections from this turn:\n\n${transcript}`);
    await agent.waitForIdle();

    for (let i = agent.state.messages.length - 1; i >= 0; i--) {
      const msg = agent.state.messages[i];
      if (!msg || msg.role !== "assistant") continue;
      const text = msg.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n")
        .trim();
      if (text) return parseExtractedJson(text);
    }
    return [];
  }
}
