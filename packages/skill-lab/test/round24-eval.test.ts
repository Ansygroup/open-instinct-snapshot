import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateDesignBrief } from "../src/design-brief.js";
import { SkillLifecycleCatalog } from "../src/skill-lifecycle.js";

type LifecycleSkillFixture = {
  skillId: string;
  version: number;
  title: string;
  summary: string;
  instructions: string;
  tags: string[];
  createdAtMs: number;
  checksAtMs: number;
  reviewedAtMs: number;
  activatedAtMs: number;
  usedAtMs?: number;
};

type DesignBriefFixture = {
  id: string;
  brief: unknown;
  expectedValid: boolean;
  expectedIssueCodes: string[];
};

const fixture = JSON.parse(readFileSync(new URL("../fixtures/round24-skills-design.eval.json", import.meta.url), "utf8")) as {
  format: string;
  provider: string;
  skillLifecycle: {
    skills: LifecycleSkillFixture[];
    selectionAtMs: number;
    tagTaskTags: string[];
    recencyTaskTags: string[];
    expected: {
      oldDailyBriefState: string;
      currentDailyBriefState: string;
      tagWinner: string;
      recencyWinner: string;
      dailyBriefVersions: number[];
    };
  };
  designBriefCases: DesignBriefFixture[];
};

describe("Round 24 fake-only skill lifecycle and design-brief eval fixtures", () => {
  it("replays draft, checklist, review, activation, version replacement, recency, and tag selection", () => {
    expect(fixture).toMatchObject({ format: "oi-skill-design-round24-eval-v1", provider: "local-fake-fixtures" });
    const catalog = new SkillLifecycleCatalog();
    for (const skill of fixture.skillLifecycle.skills) {
      const draft = catalog.registerDraft({
        skillId: skill.skillId, version: skill.version, title: skill.title, summary: skill.summary,
        instructions: skill.instructions, tags: skill.tags,
      }, skill.createdAtMs);
      expect(draft.state).toBe("draft");
      expect(() => catalog.reviewSkill(skill.skillId, skill.version, skill.checksAtMs)).toThrow(/checklist is incomplete/);
      expect(() => catalog.activateSkill(skill.skillId, skill.version, skill.checksAtMs)).toThrow(/reviewed/);
      for (const check of draft.reviewChecklist) {
        catalog.setReviewCheck(skill.skillId, skill.version, check.id, true, skill.checksAtMs, `Fake fixture passed ${check.id}.`);
      }
      expect(catalog.reviewSkill(skill.skillId, skill.version, skill.reviewedAtMs).state).toBe("reviewed");
      expect(catalog.activateSkill(skill.skillId, skill.version, skill.activatedAtMs).state).toBe("active");
      if (skill.usedAtMs !== undefined) expect(catalog.markUsed(skill.skillId, skill.version, skill.usedAtMs).lastUsedAtMs).toBe(skill.usedAtMs);
    }

    const expected = fixture.skillLifecycle.expected;
    expect(catalog.getSkill("daily-brief", 1)?.state).toBe(expected.oldDailyBriefState);
    expect(catalog.getSkill("daily-brief", 2)?.state).toBe(expected.currentDailyBriefState);
    expect(catalog.listVersions("daily-brief").map(skill => skill.version)).toEqual(expected.dailyBriefVersions);
    const tagSelections = catalog.selectForTask(fixture.skillLifecycle.tagTaskTags, fixture.skillLifecycle.selectionAtMs);
    expect(tagSelections[0]?.skill.skillId).toBe(expected.tagWinner);
    expect(tagSelections[0]?.matchedTags).toEqual(["arabic", "briefing"]);
    const recencySelections = catalog.selectForTask(fixture.skillLifecycle.recencyTaskTags, fixture.skillLifecycle.selectionAtMs);
    expect(recencySelections[0]?.skill.skillId).toBe(expected.recencyWinner);
    expect(recencySelections.map(item => ({ id: item.skill.skillId, version: item.skill.version, score: item.score })))
      .toEqual(catalog.selectForTask(fixture.skillLifecycle.recencyTaskTags, fixture.skillLifecycle.selectionAtMs)
        .map(item => ({ id: item.skill.skillId, version: item.skill.version, score: item.score })));
    expect(catalog.history("daily-brief").map(event => event.action)).toContain("retired");
    expect(catalog.listActiveSkills().every(skill => skill.state === "active")).toBe(true);

    expect(catalog.retireSkill("quick-summary", 1, fixture.skillLifecycle.selectionAtMs + 1).state).toBe("retired");
    expect(catalog.selectForTask(fixture.skillLifecycle.recencyTaskTags, fixture.skillLifecycle.selectionAtMs + 1)
      .some(item => item.skill.skillId === "quick-summary")).toBe(false);
  });

  it.each(fixture.designBriefCases)("validates design brief fixture $id", testCase => {
    const result = validateDesignBrief(testCase.brief);
    expect(result.valid).toBe(testCase.expectedValid);
    expect([...new Set(result.issues.map(issue => issue.code))].sort()).toEqual([...testCase.expectedIssueCodes].sort());
    if (testCase.expectedValid) expect(result.brief).toBeDefined();
    else expect(result.brief).toBeUndefined();
  });

  it("detects free-text column conflicts and reports normalized RTL/Arabic options", () => {
    const invalid = validateDesignBrief({
      audience: "Owners on mobile",
      tone: "calm",
      layoutRules: ["Use a single-column layout", "Use a three-column layout"],
      accessibilityNotes: ["Use visible keyboard focus and sufficient contrast"],
    });
    expect(invalid.issues.some(issue => issue.code === "contradiction")).toBe(true);
    const normalized = validateDesignBrief({
      audience: " Arabic-speaking owners ",
      tone: " Direct and calm ",
      layoutRules: ["columns: 1"],
      accessibilityNotes: ["Support RTL/Arabic reading direction."],
      rtlArabicSupport: "required",
    });
    expect(normalized).toMatchObject({
      valid: true,
      brief: { audience: "Arabic-speaking owners", tone: "Direct and calm", rtlArabicSupport: "required" },
      issues: [],
    });
  });
});
