import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { listRound17SkillIndex, loadSkillPlugin, runPluginFixture } from "../src/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const index = listRound17SkillIndex();
const expectedIds = [
  "ab-test-design",
  "adoption-plan",
  "instrument-feature",
  "launch-review",
  "c4-architecture",
  "requirements-clarity",
  "seo-title-optimization",
  "memory-leak-debugging",
] as const;
const fixturePolicy = new Set(["fixture.read"]);

it("ships a stable Round 17 index for exactly eight distinct data-only skill fixtures", () => {
  expect(index.map(item => item.id)).toEqual(expectedIds);
  expect(new Set(index.map(item => item.repository)).size).toBe(4);
  expect(index.every(item => item.version === "1.0.0" && item.commit.length === 40 && item.sourceSha256.length === 64)).toBe(true);
  expect(Object.isFrozen(index)).toBe(true);
});

it("loads every indexed Round 17 skill, runs only its fake rows, and verifies the retained source bytes", () => {
  const ownerPolicy = new OwnerPolicyStore();
  for (const item of index) {
    const directory = fileURLToPath(new URL(`../samples/${item.samplePath}/`, import.meta.url));
    const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });
    expect(plugin.manifest).toMatchObject({ id: item.id, version: item.version, needs: { tools: [expect.stringMatching(/^fixture\./)], policy: ["fixture.read"] } });
    expect(plugin.entry.title).toBe(item.title);
    expect(plugin.tests).toHaveLength(1);
    expect(readdirSync(directory).sort()).toEqual(["README.md", "entry.json", "manifest.json", "tests.json"]);

    const readme = readFileSync(join(directory, "README.md"), "utf8");
    expect(readme).toContain("Modified for open-instinct");
    expect(readme).toContain(item.repository);
    expect(readme).toContain(item.commit);
    expect(readme).toContain(item.sourceSha256);
    expect(readme).toContain(item.license);
    expect(readFileSync(join(root, item.licenseFile), "utf8").length).toBeGreaterThan(0);
    const retained = readFileSync(join(root, item.retainedPath));
    expect(createHash("sha256").update(retained).digest("hex")).toBe(item.sourceSha256);

    for (const fixture of plugin.tests) {
      const result = runPluginFixture(plugin, fixture, fixturePolicy);
      expect(result.text).toContain("Synthetic");
      for (const expected of fixture.expectContains) expect(result.text).toContain(expected);
      expect(() => runPluginFixture(plugin, fixture, new Set())).toThrow(/Missing declared fixture policy/);
    }
  }
});

it("loads the index from the bundled JSON file and remains independent of upstream workflows", () => {
  const raw = JSON.parse(readFileSync(new URL("../samples/round-17-index.json", import.meta.url), "utf8"));
  expect(raw).toMatchObject({ format: "oi-plugin-skill-fixture-index-v1", round: 17, mode: "data-only-synthetic-fixtures" });
  expect(raw.skills).toHaveLength(8);
  expect(index.every(item => item.retainedPath.startsWith("third_party/") && item.samplePath === `${item.id}/1.0.0`)).toBe(true);
});
