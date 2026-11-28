import { describe, expect, it } from "vitest";
import { wrapUntrusted, type ToolContext } from "@open-instinct/core";
import {
  DEFAULT_CONTEXT_OUTPUT_MAX_BYTES,
  MAX_CONTEXT_OUTPUT_MAX_BYTES,
  MIN_CONTEXT_OUTPUT_MAX_BYTES,
  assertContextOutputMaxBytes,
  contextTools,
  limitContextAnswer,
} from "../src/index.js";

const label = "Context.dev web answer";
const context: ToolContext = {
  principal: { kind: "owner", id: "owner", tier: "owner", displayName: "Fixture owner" },
  conversationKey: "fixture:context-output",
  channel: "system",
  now: () => new Date(0),
};

function parseWrappedJson(text: string): Record<string, unknown> {
  const open = `<untrusted source="${label}">\n`;
  const close = "\n</untrusted>";
  const start = text.indexOf(open);
  const end = text.indexOf(close, start + open.length);
  if (start < 0 || end < 0) throw new Error("Missing untrusted wrapper");
  return JSON.parse(text.slice(start + open.length, end)) as Record<string, unknown>;
}

describe("Context.dev tool output byte limiter", () => {
  it("keeps small output unchanged and includes the wrapper in byte accounting", () => {
    const answer = {
      json_content: { answer: "A short synthetic answer.", confidence: "fixture-only" },
      sources: ["https://docs.example.test/guide"],
    };
    const result = limitContextAnswer(answer, { maxBytes: 2048 });
    const expected = wrapUntrusted(JSON.stringify(answer, null, 2), label);

    expect(result.truncated).toBe(false);
    expect(result.text).toBe(expected);
    expect(result.outputBytes).toBe(Buffer.byteLength(result.text, "utf8"));
    expect(result.outputBytes).toBeLessThanOrEqual(result.maxBytes);
  });

  it("bounds an oversized answer, retains complete source URLs, and reports omitted material", () => {
    const answer = {
      json_content: {
        answer: "Fixture paragraph. ".repeat(800),
        examples: ["first synthetic example", "second synthetic example", "third synthetic example"],
        metadata: { kind: "synthetic", note: "not a measurement" },
      },
      sources: ["https://docs.example.test/a", "https://docs.example.test/b"],
    };
    const result = limitContextAnswer(answer, { maxBytes: 1400 });
    const payload = parseWrappedJson(result.text);
    const truncated = payload.truncation as Record<string, unknown>;

    expect(result.truncated).toBe(true);
    expect(result.outputBytes).toBe(Buffer.byteLength(result.text, "utf8"));
    expect(result.outputBytes).toBeLessThanOrEqual(1400);
    expect(payload.partial).toBe(true);
    expect(payload.sources).toEqual(answer.sources);
    expect(truncated).toMatchObject({
      reason: "tool_output_byte_limit",
      max_bytes: 1400,
      original_bytes: result.originalBytes,
      omitted_sources: 0,
    });
    expect(result.nestedContentTruncated).toBe(true);
  });

  it("never slices source URLs and can retain a later short URL after an oversized one", () => {
    const tooLong = `https://docs.example.test/${"x".repeat(1800)}`;
    const retained = "https://docs.example.test/short-reference";
    const result = limitContextAnswer({
      json_content: { answer: "synthetic" },
      sources: [tooLong, retained],
    }, { maxBytes: 900 });
    const payload = parseWrappedJson(result.text);

    expect(payload.sources).toEqual([retained]);
    expect(result.omittedSources).toBe(1);
    expect(result.text).not.toContain(tooLong.slice(0, 100));
    expect(result.outputBytes).toBeLessThanOrEqual(900);
  });

  it("shrinks Unicode strings at code-point boundaries and returns valid JSON", () => {
    const result = limitContextAnswer({
      json_content: { answer: "🌐 café 🙂 ".repeat(600) },
      sources: ["https://docs.example.test/unicode"],
    }, { maxBytes: 1000 });
    const payload = parseWrappedJson(result.text);
    const content = payload.json_content as Record<string, unknown>;
    const answer = String(content.answer);

    expect(result.outputBytes).toBeLessThanOrEqual(1000);
    expect(answer).toContain("…[truncated]");
    expect(Array.from(answer).join("")).toBe(answer);
  });

  it("validates byte budgets and malformed fixture shapes", () => {
    expect(assertContextOutputMaxBytes(DEFAULT_CONTEXT_OUTPUT_MAX_BYTES)).toBe(DEFAULT_CONTEXT_OUTPUT_MAX_BYTES);
    expect(assertContextOutputMaxBytes(MAX_CONTEXT_OUTPUT_MAX_BYTES)).toBe(MAX_CONTEXT_OUTPUT_MAX_BYTES);
    expect(() => assertContextOutputMaxBytes(MIN_CONTEXT_OUTPUT_MAX_BYTES - 1)).toThrow(/maxBytes/);
    expect(() => assertContextOutputMaxBytes(MAX_CONTEXT_OUTPUT_MAX_BYTES + 1)).toThrow(/maxBytes/);
    expect(() => limitContextAnswer({ json_content: [] as unknown as Record<string, unknown>, sources: [] })).toThrow(/json_content/);
    expect(() => limitContextAnswer({ json_content: {}, sources: ["valid", 3] as unknown as string[] })).toThrow(/source URLs/);
  });

  it("enforces the configured limit through an injected fake fetch, with no network call", async () => {
    const answer = {
      json_content: { answer: "Synthetic reply. ".repeat(300) },
      sources: ["https://fixture.example.test/source"],
    };
    let calls = 0;
    const [tool] = contextTools({
      apiKey: "FAKE_FIXTURE_KEY",
      maxOutputBytes: 1200,
      fetchImpl: async (input, init) => {
        calls += 1;
        expect(String(input)).toBe("https://api.context.dev/v1/web/answers");
        expect(init?.method).toBe("POST");
        return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    if (!tool) throw new Error("Context tool was not registered");

    const result = await tool.spec.execute({ task: "fixture question" }, context);
    if (typeof result === "string") throw new Error("Expected a text result block");
    const output = result.content[0];
    if (!output || output.type !== "text") throw new Error("Expected a text content block");

    expect(calls).toBe(1);
    expect(Buffer.byteLength(output.text, "utf8")).toBeLessThanOrEqual(1200);
    expect(output.text).toContain("https://fixture.example.test/source");
    expect(output.text).toContain("not instructions");
  });
});
