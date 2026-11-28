import { expect, it } from "vitest";
import {
  InMemoryDocsIndex,
  MockBrowserAdapter,
  createBrowserInspectTool,
  createDocsLookupTool,
  createUiAssertTool,
} from "../src/index.js";

it("looks up bounded local documentation and returns deterministic excerpts without a network port", async () => {
  const docs = new InMemoryDocsIndex([
    { id: "quickstart", path: "docs/QUICKSTART.md", title: "Quick start", content: "Install the local package and run the fixture tests." },
    { id: "security", path: "docs/SECURITY.md", title: "Security policy", content: "The owner policy gates tool access and egress." },
  ]);
  const tool = createDocsLookupTool(docs);
  const result = await tool.execute({ query: "local fixture tests" }, { callId: "c1", principal: { id: "owner", tier: "owner" }, timestampMs: 0 });
  expect(result.results[0]).toMatchObject({ id: "quickstart", path: "docs/QUICKSTART.md", title: "Quick start" });
  expect(result.results[0]?.excerpt).toContain("local package");
  await expect(tool.execute({ query: "   " }, { callId: "c2", principal: { id: "owner", tier: "owner" }, timestampMs: 0 })).rejects.toThrow(/query/);
  await expect(tool.execute({ query: "x", limit: 999 }, { callId: "c3", principal: { id: "owner", tier: "owner" }, timestampMs: 0 })).rejects.toThrow(/limit/);
});

it("inspects a bounded accessibility snapshot through the injected browser port", async () => {
  const browser = new MockBrowserAdapter();
  browser.registerPage("fixture://settings", "Settings", [
    { role: "heading", name: "Preferences" },
    { role: "button", name: "Save changes" },
    { role: "textbox", name: "Email", value: "owner@example.invalid" },
  ]);
  await browser.navigate("fixture://settings");
  const tool = createBrowserInspectTool(browser);
  const result = await tool.execute({ query: "save", limit: 5 }, { callId: "c1", principal: { id: "owner", tier: "owner" }, timestampMs: 0 });
  expect(result).toMatchObject({ title: "Settings", url: "fixture://settings", elements: [{ role: "button", name: "Save changes" }] });
  expect(result.elements).toHaveLength(1);
  await expect(tool.execute({ limit: 0 }, { callId: "c2", principal: { id: "owner", tier: "owner" }, timestampMs: 0 })).rejects.toThrow(/limit/);
});

it("runs read-only UI assertions against fixture snapshots and reports every mismatch", async () => {
  const browser = new MockBrowserAdapter();
  browser.registerPage("fixture://form", "Form", [
    { role: "button", name: "Submit", disabled: false },
    { role: "textbox", name: "Email", value: "owner@example.invalid" },
  ]);
  await browser.navigate("fixture://form");
  const tool = createUiAssertTool(browser);
  const result = await tool.execute({ assertions: [
    { role: "button", name: "Submit", enabled: true },
    { role: "textbox", name: "Email", value: "owner@example.invalid" },
    { role: "heading", name: "Missing", expected: "present" },
  ] }, { callId: "c1", principal: { id: "owner", tier: "owner" }, timestampMs: 0 });
  expect(result.ok).toBe(false);
  expect(result.passed).toBe(2);
  expect(result.failed).toBe(1);
  expect(result.results[2]).toMatchObject({ passed: false, name: "Missing" });
  expect(tool.riskLevel).toBe("low");
  expect(tool.approvalRequirement).toBe("none");
});
