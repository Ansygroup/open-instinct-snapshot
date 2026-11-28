import { randomUUID } from "node:crypto";
// Copyright (c) the project owner

import type { OutcomeLedger } from "@open-instinct/outcome-ledger";
import type { OrchestraEvent } from "@open-instinct/agent-orchestra";
import {
  compareRunsAB,
  evaluateSuite,
  renderABReportMarkdown,
  type ABComparisonReport,
  type EvalChecker,
} from "@open-instinct/eval-harness";

export type SkillLifecycleStatus = "draft" | "active" | "rejected_by_owner" | "retired";

export interface SkillPlaybook {
  readonly skillId: string;
  readonly version: number;
  readonly title: string;
  readonly triggerDescription: string;
  readonly instructionsMarkdown: string;
  readonly requiredCapabilities: readonly string[];
  status: SkillLifecycleStatus;
}

export interface SkillLintResult {
  readonly valid: boolean;
  readonly issues: readonly string[];
}

const SECRET_LIKE_RE = /\b(?:sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,})\b/;

export function lintSkillPlaybook(skill: SkillPlaybook): SkillLintResult {
  const issues: string[] = [];
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(skill.skillId)) {
    issues.push(`Invalid skillId '${skill.skillId}'`);
  }
  if (!skill.title.trim()) {
    issues.push("Missing skill title");
  }
  if (!skill.instructionsMarkdown.trim()) {
    issues.push("Empty instructionsMarkdown");
  }
  if (SECRET_LIKE_RE.test(skill.instructionsMarkdown)) {
    issues.push("Skill instructions appear to contain a raw secret/API key");
  }
  return { valid: issues.length === 0, issues };
}

export interface SkillReplayEpisode {
  readonly episodeId: string;
  readonly baselineEvents: readonly OrchestraEvent[];
  readonly candidateEvents: readonly OrchestraEvent[];
  readonly checkers: readonly EvalChecker[];
}

export interface SkillABProposal {
  readonly proposalId: string;
  readonly skill: SkillPlaybook;
  readonly lint: SkillLintResult;
  readonly abReport: ABComparisonReport;
  readonly recommendation: "promote" | "reject";
  readonly recommendationSummary: string;
  readonly markdownSummary: string;
  ownerDecision?: "promoted" | "rejected";
}

/**
 * Skill laboratory running offline A/B replay comparisons via `@open-instinct/eval-harness`
 * and preparing a transparent `promote` vs `reject` recommendation—while NEVER auto-promoting
 * without an explicit `applyOwnerDecision(proposalId, decision)` call from the owner.
 */
export class SkillLab {
  private readonly skills = new Map<string, SkillPlaybook>();
  private readonly proposals = new Map<string, SkillABProposal>();
  #decisions = new Map<string, "active" | "rejected_by_owner">();

  constructor(private readonly decisionLedger?: OutcomeLedger) {
    for (const entry of decisionLedger?.auditRecords() ?? []) {
      if (!("kind" in entry) || entry.kind !== "skill.owner_decision") continue;
      const { skillId, version, skill, decision } = entry.details;
      if (typeof skillId !== "string" || typeof version !== "number" || (decision !== "promote" && decision !== "reject")) throw new Error("Malformed skill decision audit");
      const status = decision === "promote" ? "active" : "rejected_by_owner";
      const key = this.keyFor({ skillId, version });
      if (this.#decisions.has(key)) throw new Error("Duplicate skill decision audit");
      this.#decisions.set(key, status);
      if (skill && typeof skill === "object") {
        const restored = { ...skill, status } as SkillPlaybook;
        if (restored.skillId !== skillId || restored.version !== version || typeof restored.title !== "string" ||
            typeof restored.instructionsMarkdown !== "string" || !Array.isArray(restored.requiredCapabilities)) throw new Error("Skill decision snapshot mismatch");
        this.skills.set(key, restored);
      }
    }
  }

  public registerDraft(skill: Omit<SkillPlaybook, "status">): SkillPlaybook {
    const rec: SkillPlaybook = {
      ...skill,
      status: "draft",
    };
    const key = this.keyFor(rec);
    if (this.skills.has(key)) throw new Error("Skill version already registered");
    rec.status = this.#decisions.get(key) ?? "draft";
    this.skills.set(key, structuredClone(rec));
    return structuredClone(rec);
  }

  /** Compare two explicit versions on identical paired episodes without changing promotion state. */
  public compareSkillVersions(baseline: string, candidate: string, episodes: readonly SkillReplayEpisode[]): ABComparisonReport {
    if (baseline === candidate) throw new Error("Distinct skill versions required");
    const ids = new Set(episodes.map(({ episodeId }) => episodeId));
    if (!ids.size || ids.has("") || ids.size !== episodes.length) throw new Error("Replay requires nonempty, uniquely identified paired episodes");
    return compareRunsAB(
      evaluateSuite(baseline, episodes.map(ep => ({ episodeId: ep.episodeId, events: ep.baselineEvents, checkers: ep.checkers }))),
      evaluateSuite(candidate, episodes.map(ep => ({ episodeId: ep.episodeId, events: ep.candidateEvents, checkers: ep.checkers }))),
    );
  }

  public evaluateCandidateAB(params: {
    skill: SkillPlaybook;
    baselineLabel?: string;
    episodes: readonly SkillReplayEpisode[];
  }): SkillABProposal {
    const skill = this.skills.get(this.keyFor(params.skill));
    if (!skill || skill.status !== "draft") throw new Error("Register a draft first");
    const lint = lintSkillPlaybook(skill);
    const abReport = this.compareSkillVersions(params.baselineLabel ?? "incumbent-baseline", `${skill.skillId}@v${skill.version}`, params.episodes);
    const shouldPromote =
      lint.valid && abReport.recommendation === "promote_candidate";

    const recommendation: "promote" | "reject" = shouldPromote ? "promote" : "reject";
    const recommendationSummary = !lint.valid
      ? `Recommend REJECT: skill lint failed (${lint.issues.join("; ")})`
      : shouldPromote
        ? `Recommend PROMOTE '${params.skill.skillId}@v${params.skill.version}': passRate ${(abReport.passRateBaseline * 100).toFixed(0)}% -> ${(abReport.passRateCandidate * 100).toFixed(0)}%, meanLatencyDelta=${abReport.meanWallTimeDeltaMs}ms, meanCostDelta=$${abReport.meanCostDeltaUsd.toFixed(6)} (owner decides)`
        : `Recommend REJECT '${params.skill.skillId}@v${params.skill.version}': ${abReport.recommendation} (safetyRegressions=${abReport.safetyRegressions}, passRateDelta=${abReport.passRateDelta})`;

    const proposal: SkillABProposal = {
      proposalId: `skill-prop-${randomUUID()}`,
      skill: structuredClone(skill),
      lint,
      abReport,
      recommendation,
      recommendationSummary,
      markdownSummary: renderABReportMarkdown(abReport),
    };

    this.proposals.set(proposal.proposalId, proposal);
    return structuredClone(proposal);
  }

  /**
   * Only the owner decides whether a candidate skill becomes `active` or `rejected_by_owner`.
   */
  public applyOwnerDecision(
    proposalId: string,
    decision: "promote" | "reject",
    owner?: { taskId: string; ownerId: string },
  ): SkillPlaybook {
    const prop = this.proposals.get(proposalId);
    if (!prop) throw new Error(`Unknown skill proposal '${proposalId}'`);

    const key = this.keyFor(prop.skill);
    const stored = this.skills.get(key);
    if (!stored || stored.status !== "draft") throw new Error("Skill version already decided");
    if (decision !== "promote" && decision !== "reject") throw new Error("Invalid owner decision");
    const task = owner && this.decisionLedger?.getTask(owner.taskId);
    if (!owner || !task || !this.decisionLedger || task.ownerId !== owner.ownerId) throw new Error("Owner decision must be recorded in the task ledger");
    if (this.#decisions.has(key)) throw new Error("Owner decision already recorded for this version");
    this.decisionLedger.recordAudit({ kind: "skill.owner_decision", atMs: Date.now(), actor: owner.ownerId,
      details: { taskId: owner.taskId, proposalId, skillId: stored.skillId, version: stored.version, skill: stored, decision, recommendation: prop.recommendation } });
    this.#decisions.set(key, decision === "promote" ? "active" : "rejected_by_owner");
    if (decision === "promote") {
      stored.status = "active";
      prop.ownerDecision = "promoted";
    } else {
      stored.status = "rejected_by_owner";
      prop.ownerDecision = "rejected";
    }
    this.skills.set(key, stored);
    return structuredClone(stored);
  }

  private keyFor(skill: Pick<SkillPlaybook, "skillId" | "version">): string {
    return `${skill.skillId}@v${skill.version}`;
  }

  public getSkill(skillId: string, version: number): SkillPlaybook | undefined {
    return structuredClone(this.skills.get(this.keyFor({ skillId, version })));
  }

  public listActiveSkills(): SkillPlaybook[] {
    return Array.from(this.skills.values())
      .filter((s) => s.status === "active")
      .map((s) => structuredClone(s));
  }
}
