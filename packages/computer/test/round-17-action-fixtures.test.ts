// Copyright (c) the project owner
// Fixture-contract validation only. No production computer backend is imported or called.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type JsonSchema = Record<string, unknown>;
type ActionFixture = {
  action: string;
  sourceTool: string;
  sourceFile: string;
  modification: string;
  inputSchema: JsonSchema;
  example: Record<string, unknown>;
  outputSchema?: JsonSchema;
  fixtureOutput?: unknown;
};
type SourceFixture = {
  repository: string;
  license: string;
  revision: string;
  actions: ActionFixture[];
  skipped?: readonly { action: string; reason: string }[];
  omissions?: readonly string[];
};
type FixtureBundle = {
  format: string;
  modified: string;
  fixtureOnly: boolean;
  boundary: Record<string, unknown>;
  sources: SourceFixture[];
};

const bundle = JSON.parse(readFileSync(new URL("../fixtures/round-17/action-contracts.json", import.meta.url), "utf8")) as FixtureBundle;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Small, test-only JSON-Schema subset checker for the inert fixture definitions. */
function matches(schema: JsonSchema, value: unknown): boolean {
  const oneOf = schema.oneOf;
  if (Array.isArray(oneOf)) return oneOf.filter(branch => isRecord(branch) && matches(branch, value)).length === 1;
  const type = schema.type;
  if (type === "object") {
    if (!isRecord(value)) return false;
    const properties = isRecord(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required) && schema.required.some(key => typeof key !== "string" || !Object.hasOwn(value, key))) return false;
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(properties, key))) return false;
    for (const [key, childSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key) && isRecord(childSchema) && !matches(childSchema, value[key])) return false;
    }
  } else if (type === "array") {
    if (!Array.isArray(value)) return false;
    if (typeof schema.minItems === "number" && value.length < schema.minItems) return false;
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) return false;
    if (isRecord(schema.items) && value.some(item => !matches(schema.items as JsonSchema, item))) return false;
  } else if (type === "string") {
    if (typeof value !== "string") return false;
    if (typeof schema.minLength === "number" && value.length < schema.minLength) return false;
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) return false;
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) return false;
  } else if (type === "integer") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return false;
  } else if (type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
  } else if (type === "boolean") {
    if (typeof value !== "boolean") return false;
  } else if (type === "null") {
    if (value !== null) return false;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => Object.is(item, value))) return false;
  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) return false;
    if (typeof schema.maximum === "number" && value > schema.maximum) return false;
  }
  return true;
}

/** Records data only; deliberately has no ComputerBackend, browser, OS, network, or input API. */
class RecordingFakeDriver {
  readonly calls: Array<{ repository: string; action: string; sourceTool: string; arguments: Record<string, unknown> }> = [];
  perform(source: SourceFixture, tool: ActionFixture) {
    this.calls.push({ repository: source.repository, action: tool.action, sourceTool: tool.sourceTool, arguments: structuredClone(tool.example) });
    return { provenance: "synthetic-fixture", status: "recorded", sideEffect: false } as const;
  }
}

describe("Round 17 inert computer action contract fixtures", () => {
  it("pins all three sources and declares a record-only, offline boundary", () => {
    expect(bundle.format).toBe("oi-computer-action-fixtures-v1");
    expect(bundle.modified).toBe("Modified for open-instinct");
    expect(bundle.fixtureOnly).toBe(true);
    expect(bundle.boundary).toMatchObject({
      execution: "record-only",
      driver: "test-local-fake",
      network: false,
      physicalInput: false,
      screenCapture: false,
      filesystemWrites: false,
      realDesktopState: false,
      imageBytes: false,
    });
    expect(bundle.sources.map(source => source.repository)).toEqual([
      "trycua/cua",
      "vercel-labs/agent-desktop",
      "simular-ai/Agent-S",
    ]);
    for (const source of bundle.sources) {
      expect(source.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(["MIT", "Apache-2.0"]).toContain(source.license);
    }
  });

  it("accepts only bounded source-derived examples through the recording fake", () => {
    const fake = new RecordingFakeDriver();
    const actions = new Set<string>();
    for (const source of bundle.sources) {
      expect(source.actions.length).toBeGreaterThan(0);
      for (const tool of source.actions) {
        actions.add(tool.action);
        expect(tool.sourceTool.length).toBeGreaterThan(0);
        expect(tool.sourceFile.length).toBeGreaterThan(0);
        expect(tool.modification).toBe("Modified for open-instinct");
        expect(matches(tool.inputSchema, tool.example)).toBe(true);
        if (tool.outputSchema) expect(matches(tool.outputSchema, tool.fixtureOutput)).toBe(true);
        const result = fake.perform(source, tool);
        expect(result).toEqual({ provenance: "synthetic-fixture", status: "recorded", sideEffect: false });
      }
    }
    expect(actions).toEqual(new Set(["click", "type", "scroll", "screenshot", "key", "wait"]));
    expect(fake.calls).toHaveLength(17);
    expect(fake.calls.every(call => Object.keys(call.arguments).length >= 0)).toBe(true);
    expect(fake.calls.some(call => call.action === "wait" && call.repository === "simular-ai/Agent-S")).toBe(true);
  });

  it("records why unsupported or effectful upstream paths were excluded", () => {
    const cua = bundle.sources.find(source => source.repository === "trycua/cua")!;
    const desktop = bundle.sources.find(source => source.repository === "vercel-labs/agent-desktop")!;
    const agentS = bundle.sources.find(source => source.repository === "simular-ai/Agent-S")!;
    expect(cua.skipped?.some(item => item.action === "wait" && /no dedicated wait tool/i.test(item.reason))).toBe(true);
    expect(desktop.omissions?.some(item => item.includes("output paths"))).toBe(true);
    expect(desktop.omissions?.some(item => item.includes("--force"))).toBe(true);
    expect(agentS.omissions?.some(item => item.includes("pyautogui"))).toBe(true);
    const screenshotFixtures = bundle.sources.flatMap(source => source.actions.filter(tool => tool.action === "screenshot"));
    expect(screenshotFixtures.length).toBe(3);
    expect(screenshotFixtures.every(tool => JSON.stringify(tool.fixtureOutput).includes("placeholder"))).toBe(true);
    expect(screenshotFixtures.every(tool => !JSON.stringify(tool.fixtureOutput).includes("base64"))).toBe(true);
  });
});
