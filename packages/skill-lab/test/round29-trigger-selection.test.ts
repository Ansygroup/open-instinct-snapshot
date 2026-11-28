import { describe, expect, it } from "vitest";
import { evaluateSkillTriggerSelection } from "../../../tools/eval-skill-trigger-selection.mjs";

describe("Round 29 synthetic skill-trigger selection evaluation", () => {
  it("measures the first-match control against the lifecycle resolver", () => {
    const result = evaluateSkillTriggerSelection();
    expect(result.fixture).toMatchObject({
      name: "synthetic-exact-trigger-selection",
      cases: 8,
      claimants: 14,
    });
    expect(result.metrics.firstMatchControl.top1Accuracy).toEqual({ hits: 4, total: 8, rate: 0.5 });
    expect(result.metrics.firstMatchControl.conflictDetection).toEqual({
      truePositives: 0,
      falsePositives: 0,
      falseNegatives: 4,
      trueNegatives: 4,
      precision: null,
      recall: 0,
    });
    expect(result.metrics.currentResolver.top1Accuracy).toEqual({ hits: 8, total: 8, rate: 1 });
    expect(result.metrics.currentResolver.combinedTop1AndConflictAccuracy).toEqual({ hits: 8, total: 8, rate: 1 });
    expect(result.metrics.currentResolver.conflictDetection).toEqual({
      truePositives: 4,
      falsePositives: 0,
      falseNegatives: 0,
      trueNegatives: 4,
      precision: 1,
      recall: 1,
    });
    expect(result.results.every(row => row.resolver.correct)).toBe(true);
    expect(result.results.filter(row => !row.baseline.correct).map(row => row.id)).toEqual([
      "recent-use-beats-registration-order",
      "stable-lexical-tie-break",
      "explicit-pin-selects-active-claimant",
      "last-use-can-outweigh-newer-activation",
    ]);
  });
});
