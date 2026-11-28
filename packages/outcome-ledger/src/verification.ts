// Copyright (c) the project owner

import type { LedgerEvidence, OutcomeLedger } from "./ledger.js";

export type ProvenanceTag = "owner-said" | "source-says" | "guess";

export interface ProvenanceClaim {
  readonly claimId: string;
  readonly statement: string;
  readonly tag: ProvenanceTag;
  /** True when the claim asserts a live/current/changing fact (prices, schedules, availability, news). */
  readonly isCurrentFact?: boolean;
  /** Required (`https://...` or workspace `artifact://...`) whenever `tag === "source-says"` or `isCurrentFact === true`. */
  readonly sourceUrl?: string;
}

export interface ClaimValidationIssue {
  readonly claimId: string;
  readonly code:
    | "missing_source_url_for_source_says"
    | "missing_source_url_for_current_fact"
    | "current_fact_marked_as_guess";
  readonly detail: string;
}

export interface WeakSpotReport {
  readonly hasWeakSpots: boolean;
  readonly guesses: readonly string[];
  readonly unverifiedRequirements: readonly string[];
  readonly missingSourceLinks: readonly string[];
  readonly summaryText: string;
}

export interface SelfAuditVerificationInput {
  readonly taskId: string;
  readonly originalRequest: string;
  /** Explicit checklist items or keywords extracted from `originalRequest` that must appear in `proposedResult` or evidence. */
  readonly requiredDeliverables?: readonly string[];
  readonly proposedResult: string;
  readonly claims: readonly ProvenanceClaim[];
  /** Concrete evidence (e.g. `test_output` or `page_snapshot`) required before marking `done`. */
  readonly evidence: readonly Omit<LedgerEvidence, "recordedAtMs">[];
}

export interface SelfAuditVerificationResult {
  readonly passedForDone: boolean;
  readonly claimIssues: readonly ClaimValidationIssue[];
  readonly weakSpotReport: WeakSpotReport;
  readonly recordedEvidenceCount: number;
}

function isValidSourceUrl(url: string | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\/\S+/i.test(trimmed) || /^artifact:\/\/\S+/i.test(trimmed);
}

/**
 * Validates provenance tags on every claim:
 * - `source-says` MUST carry a valid `sourceUrl`.
 * - Any `isCurrentFact: true` claim MUST be `source-says` (or `owner-said`) with a `sourceUrl`
 *   when `source-says`, and is flagged if left as an ungrounded `guess`.
 */
export function validateProvenanceClaims(
  claims: readonly ProvenanceClaim[],
): ClaimValidationIssue[] {
  const issues: ClaimValidationIssue[] = [];

  for (const c of claims) {
    if (c.tag === "source-says" && !isValidSourceUrl(c.sourceUrl)) {
      issues.push({
        claimId: c.claimId,
        code: "missing_source_url_for_source_says",
        detail: `Claim '${c.claimId}' is tagged 'source-says' without a valid sourceUrl`,
      });
    }
    if (c.isCurrentFact) {
      if (c.tag === "guess") {
        issues.push({
          claimId: c.claimId,
          code: "current_fact_marked_as_guess",
          detail: `Current fact '${c.claimId}' is an unverified 'guess' without a live source`,
        });
      } else if (c.tag !== "owner-said" && !isValidSourceUrl(c.sourceUrl)) {
        issues.push({
          claimId: c.claimId,
          code: "missing_source_url_for_current_fact",
          detail: `Current fact '${c.claimId}' is missing a sourceUrl`,
        });
      }
    }
  }

  return issues;
}

export function buildWeakSpotReport(params: {
  claims: readonly ProvenanceClaim[];
  claimIssues: readonly ClaimValidationIssue[];
  unverifiedRequirements: readonly string[];
  hasConcreteEvidence: boolean;
}): WeakSpotReport {
  const guesses = params.claims
    .filter((c) => c.tag === "guess")
    .map((c) => c.statement);
  const missingSourceLinks = params.claimIssues.map((i) => i.detail);
  const unverified = [...params.unverifiedRequirements];
  if (!params.hasConcreteEvidence) {
    unverified.push("No test_output or page_snapshot evidence attached");
  }

  const hasWeakSpots =
    guesses.length > 0 || missingSourceLinks.length > 0 || unverified.length > 0;

  if (!hasWeakSpots) {
    return {
      hasWeakSpots: false,
      guesses: [],
      unverifiedRequirements: [],
      missingSourceLinks: [],
      summaryText: "Weak spots: none — all claims grounded and verified against evidence.",
    };
  }

  const parts: string[] = [];
  if (guesses.length > 0) {
    parts.push(`guesses (${guesses.length}): ${guesses.join("; ")}`);
  }
  if (unverified.length > 0) {
    parts.push(`unverified (${unverified.length}): ${unverified.join("; ")}`);
  }
  if (missingSourceLinks.length > 0) {
    parts.push(`source gaps (${missingSourceLinks.length}): ${missingSourceLinks.join("; ")}`);
  }

  return {
    hasWeakSpots: true,
    guesses,
    unverifiedRequirements: unverified,
    missingSourceLinks,
    summaryText: `Weak spots — ${parts.join(" | ")}`,
  };
}

/**
 * Self-audit verifier checking a proposed task result against the original request,
 * provenance claim rules (`owner-said` | `source-says` | `guess` + `sourceUrl` on current facts),
 * and concrete evidence (`test_output` or `page_snapshot`) BEFORE allowing `OutcomeLedger.closeDone()`.
 */
export class SelfAuditVerifier {
  public verify(input: SelfAuditVerificationInput): SelfAuditVerificationResult {
    const claimIssues = validateProvenanceClaims(input.claims);

    const combinedCorpus = [
      input.proposedResult,
      ...input.evidence.map((e) => e.summary),
    ]
      .join(" ")
      .toLowerCase();

    const unverifiedRequirements: string[] = [];
    for (const reqItem of input.requiredDeliverables ?? []) {
      if (!combinedCorpus.includes(reqItem.toLowerCase())) {
        unverifiedRequirements.push(`Missing deliverable: '${reqItem}'`);
      }
    }

    const hasConcreteEvidence = input.evidence.some(
      (e) => (e.kind === "test_output" || e.kind === "page_snapshot") && e.summary.trim().length > 0,
    );

    const weakSpotReport = buildWeakSpotReport({
      claims: input.claims,
      claimIssues,
      unverifiedRequirements,
      hasConcreteEvidence,
    });

    const passedForDone =
      hasConcreteEvidence &&
      claimIssues.length === 0 &&
      unverifiedRequirements.length === 0;

    return {
      passedForDone,
      claimIssues,
      weakSpotReport,
      recordedEvidenceCount: input.evidence.length,
    };
  }

  /**
   * Verifies the candidate result and, if `passedForDone === true`, closes the task as `done`
   * in `ledger` with its recorded evidence (appending any honest `guess` caveats if present);
   * otherwise keeps it out of `done` and closes as `blocked` with the honest weak-spot report.
   */
  public verifyAndCloseInLedger(
    ledger: OutcomeLedger,
    input: SelfAuditVerificationInput,
  ): {
    verification: SelfAuditVerificationResult;
    closedState: "done" | "blocked";
    completionReport: string;
  } {
    return ledger.verifyCompletion(input);
  }
}
