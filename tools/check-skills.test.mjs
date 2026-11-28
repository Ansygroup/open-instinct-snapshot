// Copyright (c) the project owner

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkSkills } from "./check-skills.mjs";

function fixtureRoot(lines = 8) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-quality-gate-"));
  const skillDir = path.join(root, "skills", "demo-skill");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(root, "skills", "taxonomy.json"), JSON.stringify({
    version: 1,
    categories: { operations: "Local synthetic tasks." },
    skills: { "demo-skill": "operations" },
  }));
  const body = ["# Demo", "", "## Instructions", "Use a local synthetic fixture.", "", "## Do not", "- Do not call external services."];
  while (body.length + 4 < lines) body.push("Additional synthetic guidance.");
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), [
    "---", "name: demo-skill", "description: A synthetic local test skill.", "---", ...body,
  ].join("\n"));
  return root;
}

function removeFixture(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

test("accepts a complete skill with frontmatter, taxonomy coverage, and a safety section", () => {
  const root = fixtureRoot();
  try {
    const result = checkSkills(root);
    assert.equal(result.skillCount, 1);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, []);
  } finally {
    removeFixture(root);
  }
});

test("reports taxonomy/name and required safety-section errors without exposing skill content", () => {
  const root = fixtureRoot();
  try {
    const skillPath = path.join(root, "skills", "demo-skill", "SKILL.md");
    fs.writeFileSync(skillPath, "---\nname: wrong-name\ndescription: A synthetic local test skill.\n---\n# Demo\nNo safety section.\n");
    const result = checkSkills(root);
    assert.ok(result.errors.some(item => item.rule.includes("must match the skill directory")));
    assert.ok(result.errors.some(item => item.rule.includes("requires a ## Do not")));
    assert.ok(result.errors.every(item => !item.rule.includes("synthetic local test skill")));
  } finally {
    removeFixture(root);
  }
});

test("warns at the soft line target and rejects files over the hard limit", () => {
  const root = fixtureRoot(120);
  try {
    let result = checkSkills(root);
    assert.ok(result.warnings.some(item => item.rule.includes("target is under 120")));
    assert.deepEqual(result.errors, []);
    const skillPath = path.join(root, "skills", "demo-skill", "SKILL.md");
    const markdown = fs.readFileSync(skillPath, "utf8").trimEnd();
    const lines = markdown.split("\n");
    while (lines.length <= 160) lines.push("Additional synthetic guidance.");
    fs.writeFileSync(skillPath, lines.join("\n"));
    result = checkSkills(root);
    assert.ok(result.errors.some(item => item.rule.includes("160-line hard limit")));
  } finally {
    removeFixture(root);
  }
});
