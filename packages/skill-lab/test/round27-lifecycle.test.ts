// Copyright (c) the project owner
import { describe, expect, it } from "vitest";
import { SKILL_REVIEW_CHECKS, SkillLifecycleCatalog } from "../src/skill-lifecycle.js";

function activate(
  catalog: SkillLifecycleCatalog,
  skillId: string,
  version: number,
  tags: readonly string[],
  createdAtMs: number,
) {
  catalog.registerDraft({
    skillId,
    version,
    title: `${skillId} v${version}`,
    summary: "A local fixture skill for lifecycle resolution.",
    instructions: "Use only the local fixture data.",
    tags,
  }, createdAtMs);
  for (const check of SKILL_REVIEW_CHECKS) {
    catalog.setReviewCheck(skillId, version, check.id, true, createdAtMs + 1, `Passed ${check.id}.`);
  }
  catalog.reviewSkill(skillId, version, createdAtMs + 2);
  return catalog.activateSkill(skillId, version, createdAtMs + 3);
}

describe("Round 27 skill trigger lifecycle", () => {
  it("reports shared-trigger conflicts and uses stable precedence for the default", () => {
    const catalog = new SkillLifecycleCatalog();
    activate(catalog, "zeta", 1, ["daily-brief"], 100);
    activate(catalog, "alpha", 1, ["daily-brief"], 100);

    const first = catalog.resolveTrigger("DAILY-BRIEF", 1_000);
    const repeated = catalog.resolveTrigger("daily-brief", 1_000);
    expect(first).toEqual(repeated);
    expect(first).toMatchObject({
      trigger: "daily-brief",
      selection: { skill: { skillId: "alpha", version: 1 } },
      conflict: {
        trigger: "daily-brief",
        candidates: [
          { skillId: "alpha", version: 1 },
          { skillId: "zeta", version: 1 },
        ],
      },
    });
  });

  it("marks active skills deprecated, audits the transition, and excludes them from selection", () => {
    const catalog = new SkillLifecycleCatalog();
    activate(catalog, "legacy-brief", 1, ["daily-brief"], 100);

    const deprecated = catalog.deprecateSkill("legacy-brief", 1, 110);
    expect(deprecated).toMatchObject({ state: "deprecated", deprecatedAtMs: 110 });
    expect(catalog.history("legacy-brief").at(-1)).toMatchObject({
      skillId: "legacy-brief", version: 1, action: "deprecated", atMs: 110,
    });
    expect(catalog.listActiveSkills()).toEqual([]);
    expect(catalog.selectForTask(["daily-brief"], 120)).toEqual([]);
    expect(catalog.resolveTrigger("daily-brief", 120).selection).toBeUndefined();
    expect(() => catalog.markUsed("legacy-brief", 1, 120)).toThrow(/active skills/);
    expect(catalog.retireSkill("legacy-brief", 1, 111).state).toBe("retired");
  });

  it("pins an exact active version and fails closed rather than falling back from a retired pin", () => {
    const catalog = new SkillLifecycleCatalog();
    activate(catalog, "versioned-brief", 1, ["daily-brief"], 100);
    activate(catalog, "versioned-brief", 2, ["daily-brief"], 200);
    activate(catalog, "fallback-brief", 1, ["daily-brief"], 300);

    expect(catalog.getSkill("versioned-brief", 1)?.state).toBe("retired");
    expect(catalog.resolveTrigger("daily-brief", 500).selection?.skill.skillId).toBe("fallback-brief");
    expect(catalog.resolveTrigger("daily-brief", 500, { skillId: "versioned-brief", version: 2 })
      .selection?.skill).toMatchObject({ skillId: "versioned-brief", version: 2, state: "active" });
    expect(() => catalog.resolveTrigger("daily-brief", 500, { skillId: "versioned-brief", version: 1 }))
      .toThrow(/is not an active claimant/);
  });
});
