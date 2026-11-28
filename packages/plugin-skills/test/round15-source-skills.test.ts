import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { loadSkillPlugin, runPluginFixture } from "../src/index.js";

const sourceSkills = [
  "accessibility-audit",
  "security-review",
  "context-map",
  "feature-brief",
  "user-interviews",
  "unhappy-paths",
  "qa-test-plan",
  "seo-blog-intro",
  "seo-fact-check",
  "agent-safety-review",
  "test-plan-red-green",
  "debugging-triage",
  "api-contract-review",
  "customer-pain-map",
  "internal-link-audit",
  "api-handoff",
  "readme-brief",
  "flow-ux-budget",
  "happy-path-audit",
  "a11y-snapshot-review",
  "devtools-observation-triage",
  "devtools-connection-triage",
] as const;
const enabledFixturePolicy = new Set(["fixture.read"]);
const samplePath = (id: string) => fileURLToPath(new URL(`../samples/${id}/1.0.0`, import.meta.url));

it.each(sourceSkills)("loads %s as a data-only source-adapted fixture", (id) => {
  const ownerPolicy = new OwnerPolicyStore();
  const directory = samplePath(id);
  const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });

  expect(plugin.manifest.id).toBe(id);
  expect(plugin.manifest.version).toBe("1.0.0");
  expect(plugin.manifest.needs.policy).toEqual(["fixture.read"]);
  expect(plugin.manifest.needs.tools).toHaveLength(1);
  expect(readFileSync(`${directory}/README.md`, "utf8")).toContain("Modified for open-instinct");

  for (const fixture of plugin.tests) {
    const result = runPluginFixture(plugin, fixture, enabledFixturePolicy);
    expect(result.text).toContain("Synthetic");
    for (const expected of fixture.expectContains) expect(result.text).toContain(expected);
    expect(() => runPluginFixture(plugin, fixture, new Set())).toThrow(/Missing declared fixture policy/);
  }
});

it("keeps unsigned adaptations in fixture mode and lets owner policy require signatures", () => {
  const ownerPolicy = new OwnerPolicyStore();
  const directory = samplePath("agent-safety-review");
  const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });
  expect(() => loadSkillPlugin(directory, { mode: "trusted", ownerPolicy })).toThrow(/Unsigned/);

  ownerPolicy.setPluginSignaturesRequired(true);
  expect(() => loadSkillPlugin(directory, { mode: "fixture", ownerPolicy })).toThrow(/Unsigned/);
  expect(() => runPluginFixture(plugin, plugin.tests[0]!, enabledFixturePolicy)).toThrow(/Owner requires plugin signatures/);
});
