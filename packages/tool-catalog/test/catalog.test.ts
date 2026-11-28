import { describe, expect, it } from "vitest";
import { ToolCatalog, type ToolManifestInput } from "../src/index.js";

const tool = (overrides: Partial<ToolManifestInput> = {}): ToolManifestInput => ({
  id: "docs.lookup",
  version: "1.0.0",
  title: "Documentation lookup",
  description: "Search a bounded local documentation index.",
  category: "docs",
  riskLevel: "low",
  requiredTier: "owner",
  approvalRequirement: "none",
  readOnly: true,
  capabilities: ["docs:read"],
  tags: ["docs", "local"],
  inputSchema: { type: "object", properties: { query: { type: "string", maxLength: 200 } }, required: ["query"], additionalProperties: false },
  ...overrides,
});

describe("ToolCatalog", () => {
  it("registers immutable data-only manifests with deterministic content hashes", () => {
    const catalog = new ToolCatalog();
    const input = tool();
    const registered = catalog.register(input);
    input.tags.push("mutated");
    expect(registered.tags).toEqual(["docs", "local"]);
    expect(registered.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.isFrozen(registered)).toBe(true);
    expect(Object.isFrozen(registered.inputSchema.properties)).toBe(true);
    expect(() => (registered.tags as string[]).push("x")).toThrow();
    expect(catalog.get("docs.lookup", "1.0.0")).toBe(registered);
  });

  it("rejects executable and malformed metadata, and batch registration is atomic", () => {
    const catalog = new ToolCatalog();
    expect(() => catalog.register({ ...tool(), execute: () => "unsafe" } as unknown as ToolManifestInput)).toThrow(/Unknown field/);
    expect(() => catalog.register(tool({ id: "../escape" }))).toThrow(/id/);
    expect(() => catalog.register(tool({ version: "01.0.0" }))).toThrow(/version/);
    expect(() => catalog.register(tool({ capabilities: ["docs:read", "docs:read"] }))).toThrow(/Duplicate/);
    expect(() => catalog.registerMany([tool({ id: "tools.first" }), tool({ id: "tools.first" })])).toThrow(/already registered/);
    expect(catalog.list()).toHaveLength(0);
  });

  it("filters and searches deterministically, with stable pagination and exact capability checks", () => {
    const catalog = new ToolCatalog();
    catalog.registerMany([
      tool({ id: "browser.inspect", title: "Browser inspection", category: "browser", capabilities: ["browser:read"], tags: ["page", "accessibility"] }),
      tool({ id: "docs.lookup", title: "Documentation lookup", tags: ["docs", "local"] }),
      tool({ id: "ui.assert", title: "UI assertion", category: "browser", capabilities: ["browser:read", "ui:assert"], tags: ["assertion"] }),
    ]);
    expect(catalog.search("BROWSER", { category: "browser", readOnly: true, limit: 1 }).map(item => item.id)).toEqual(["browser.inspect"]);
    expect(catalog.search("ui assert").map(item => item.id)).toEqual(["ui.assert"]);
    expect(catalog.search("docs", { capability: "browser:read" })).toEqual([]);
    expect(catalog.search("", { category: "browser", cursor: "browser.inspect@1.0.0" }).map(item => item.id)).toEqual(["ui.assert"]);
  });

  it("resolves semantic-version latest and computes an order-independent snapshot digest", () => {
    const left = new ToolCatalog();
    const right = new ToolCatalog();
    const versions = [tool({ id: "memory.recall", version: "1.9.0" }), tool({ id: "memory.recall", version: "1.11.0" }), tool({ id: "memory.recall", version: "2.0.0" })];
    left.registerMany(versions);
    right.registerMany([...versions].reverse());
    expect(left.latest("memory.recall")?.version).toBe("2.0.0");
    expect(left.snapshot().digest).toBe(right.snapshot().digest);
    expect(left.snapshot().tools.map(entry => entry.version)).toEqual(["2.0.0", "1.11.0", "1.9.0"]);
  });
});
