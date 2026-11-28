import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { listRound20SkillIndex, loadSkillPlugin, runPluginFixture, searchPluginSkills } from "../src/index.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const index = listRound20SkillIndex();
const samplePath = (id: string) => fileURLToPath(new URL(`../samples/${id}/1.0.0`, import.meta.url));
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const enabledFixturePolicy = new Set(["fixture.read"]);

it.each(index.map(({ id }) => id))("loads %s through an owner-gated data-only manifest and records test evidence", (id) => {
  const item = index.find(entry => entry.id === id)!;
  const directory = samplePath(id);
  const ownerPolicy = new OwnerPolicyStore();
  const plugin = loadSkillPlugin(directory, { mode: "fixture", ownerPolicy });
  expect(plugin.manifest).toMatchObject({
    id,
    version: "1.0.0",
    needs: { policy: ["fixture.read"], tools: ["fixture.round20.rows"] },
  });
  expect(readFileSync(join(directory, "README.md"), "utf8")).toContain("Modified for open-instinct");
  expect(readFileSync(join(repo, item.licenseFile), "utf8")).toMatch(/MIT License|Apache License|BSD 3-Clause License|Permission is hereby granted/);
  const snapshot = readFileSync(join(repo, item.retainedPath));
  expect(sha256(snapshot)).toBe(item.snapshotSha256);
  expect(item.snapshotSha256).toBe(item.sourceSha256);

  const ledger = new OutcomeLedger({ ownerPolicy, nowMs: () => 1_700_000_000_000 });
  for (const fixture of plugin.tests) {
    const result = runPluginFixture(plugin, fixture, enabledFixturePolicy);
    expect(result.text).toContain("Modified for open-instinct");
    for (const expected of fixture.expectContains) expect(result.text).toContain(expected);
    expect(() => runPluginFixture(plugin, fixture, new Set())).toThrow(/Missing declared fixture policy/);

    const opened = ledger.openTask({
      ownerId: "owner:local-test",
      requestText: `Verify synthetic fixture output for ${id}`,
      requiredDeliverables: ["fixture output"],
    });
    const closed = ledger.verifyCompletion({
      taskId: opened.task.taskId,
      originalRequest: opened.task.requestText,
      requiredDeliverables: ["fixture output"],
      proposedResult: `Fixture output checked for ${id}`,
      claims: [],
      evidence: [{ kind: "test_output", summary: `fixture output recorded for ${id}/${fixture.id}` }],
    });
    expect(closed.closedState).toBe("done");
    expect(ledger.listTasks({ state: "done", ownerId: "owner:local-test" })).toHaveLength(1);
  }
});

it("lets the owner require publisher signatures and denies a previously loaded unsigned fixture", () => {
  const ownerPolicy = new OwnerPolicyStore();
  const plugin = loadSkillPlugin(samplePath(index[0]!.id), { mode: "fixture", ownerPolicy });
  ownerPolicy.setPluginSignaturesRequired(true);
  expect(() => runPluginFixture(plugin, plugin.tests[0]!, enabledFixturePolicy)).toThrow(/Owner requires plugin signatures/);
  expect(() => loadSkillPlugin(samplePath(index[0]!.id), { mode: "fixture", ownerPolicy })).toThrow(/Unsigned/);
});

it("keeps local memory, evaluation, and design fixtures free of hosted keys, endpoints, and telemetry clients", () => {
  for (const id of ["memory-scope", "memory-history", "eval-signal-boundary", "design-brief-integrity"]) {
    const directory = samplePath(id);
    const packageText = ["README.md", "manifest.json", "entry.json", "tests.json"]
      .map(file => readFileSync(join(directory, file), "utf8"))
      .join("\n");
    expect(packageText).not.toMatch(/MEM0_API_KEY|OPENAI_API_KEY|api\.mem0\.ai|posthog|https?:\/\//i);
  }
});

it("exposes Round 20 fixture IDs through local-only skill search", () => {
  expect(searchPluginSkills("local skill lifecycle").map(skill => skill.id)).toContain("skill-lifecycle");
  expect(searchPluginSkills("failure hypothesis agent evaluation").map(skill => skill.id)).toContain("skill-rationalization-test");
  expect(searchPluginSkills("memory scope expiry").map(skill => skill.id)).toContain("memory-scope");
  expect(searchPluginSkills("memory change history").map(skill => skill.id)).toContain("memory-history");
  expect(searchPluginSkills("synthetic evaluation signal provider errors").map(skill => skill.id)).toContain("eval-signal-boundary");
  expect(searchPluginSkills("synthetic design brief supported claims").map(skill => skill.id)).toContain("design-brief-integrity");
  expect(searchPluginSkills("not-a-round-20-skill")).toEqual([]);
});

it("validates every Round 20 index pin, digest, sample path, and repository identifier", () => {
  expect(index).toHaveLength(6);
  expect(new Set(index.map(item => item.id)).size).toBe(index.length);
  for (const item of index) {
    expect(item.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(item.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.snapshotSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.repository).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
    expect(item.samplePath).toBe(`${item.id}/1.0.0`);
  }
});
