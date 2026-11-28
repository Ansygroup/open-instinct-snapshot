import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { listRound19SkillIndex, loadSkillPlugin, runPluginFixture, searchPluginSkills } from "../src/index.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const index = listRound19SkillIndex();
const samplePath = (id: string) => fileURLToPath(new URL(`../samples/${id}/1.0.0`, import.meta.url));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const enabledFixturePolicy = new Set(["fixture.read"]);

it.each(index.map(({ id }) => id))("loads %s through the oi-skill-v1 fixture contract", (id) => {
  const item = index.find(entry => entry.id === id)!;
  const directory = samplePath(id);
  const ownerPolicy = new OwnerPolicyStore();
  const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });
  expect(plugin.manifest).toMatchObject({ id, version: "1.0.0", needs: { policy: ["fixture.read"], tools: ["fixture.round19.rows"] } });
  expect(readFileSync(join(directory, "README.md"), "utf8")).toContain("Modified for open-instinct");
  expect(sha256(readFileSync(join(repo, item.retainedPath)))).toBe(item.snapshotSha256);
  expect(readFileSync(join(repo, item.licenseFile), "utf8")).toMatch(/MIT License|Apache License/);

  for (const fixture of plugin.tests) {
    const result = runPluginFixture(plugin, fixture, enabledFixturePolicy);
    expect(result.text).toContain("Synthetic");
    for (const expected of fixture.expectContains) expect(result.text).toContain(expected);
    expect(() => runPluginFixture(plugin, fixture, new Set())).toThrow(/Missing declared fixture policy/);
  }
});

it("indexes the pinned source path, source digest, local snapshot digest, and license for every item", () => {
  expect(index).toHaveLength(15);
  expect(new Set(index.map(item => item.id)).size).toBe(15);
  for (const item of index) {
    expect(item.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(item.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.snapshotSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.samplePath).toBe(`${item.id}/1.0.0`);
    const retainedBytes = readFileSync(join(repo, item.retainedPath));
    const retainedText = retainedBytes.toString("utf8");
    if (item.snapshotSha256 === item.sourceSha256) expect(sha256(retainedBytes)).toBe(item.sourceSha256);
    else expect(retainedText).toContain("Modified for open-instinct");
  }
});

it("makes Round 19 adaptations discoverable through the built-in skill search", () => {
  expect(searchPluginSkills("verification loop").map(item => item.id)).toContain("verification-loop");
  expect(searchPluginSkills("owner-reviewed calendar").map(item => item.id)).toContain("instagram-calendar");
  expect(searchPluginSkills("not-a-skill-query")).toEqual([]);
});

it("keeps unsigned adaptations in fixture mode and lets owner policy require signatures", () => {
  const ownerPolicy = new OwnerPolicyStore();
  const directory = samplePath("session-memory");
  const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });
  expect(() => loadSkillPlugin(directory, { mode: "trusted", ownerPolicy })).toThrow(/Unsigned/);
  ownerPolicy.setPluginSignaturesRequired(true);
  expect(() => loadSkillPlugin(directory, { mode: "fixture", ownerPolicy })).toThrow(/Unsigned/);
  expect(() => runPluginFixture(plugin, plugin.tests[0]!, enabledFixturePolicy)).toThrow(/Owner requires plugin signatures/);
});
