// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  OutcomeLedger,
  SelfAuditVerifier,
  validateProvenanceClaims,
} from "../src/index.js";

describe("Provenance tags, SelfAuditVerifier, and honest WeakSpotReport", () => {
  it("validates owner-said, source-says (requiring sourceUrl), and guess (blocking ungrounded current facts)", () => {
    const valid = validateProvenanceClaims([
      {
        claimId: "c1",
        statement: "Owner prefers aisle seats",
        tag: "owner-said",
      },
      {
        claimId: "c2",
        statement: "BA155 departs at 17:15 UTC",
        tag: "source-says",
        isCurrentFact: true,
        sourceUrl: "https://flightstatus.example/ba155",
      },
      {
        claimId: "c3",
        statement: "Boarding likely starts 45m prior",
        tag: "guess",
        isCurrentFact: false,
      },
    ]);
    expect(valid).toEqual([]);

    const invalid = validateProvenanceClaims([
      {
        claimId: "bad-1",
        statement: "USD/EGP spot rate is 49.20",
        tag: "guess",
        isCurrentFact: true,
      },
      {
        claimId: "bad-2",
        statement: "Docs state API v2 is live",
        tag: "source-says",
      },
    ]);
    expect(invalid.map((i) => i.code)).toEqual([
      "current_fact_marked_as_guess",
      "missing_source_url_for_source_says",
    ]);
  });

  it("blocks 'done' in OutcomeLedger when test_output/page_snapshot evidence or requested deliverables are missing, and emits an honest weak-spot report", () => {
    const ledger = new OutcomeLedger({ nowMs: () => 200_000 });
    const verifier = new SelfAuditVerifier();

    ledger.openTask({
      taskId: "t-unverified",
      ownerId: "owner:nour",
      requestText: "Check BA155 gate and baggage carousel",
    });

    // Missing 'baggage carousel' deliverable AND missing test_output/page_snapshot
    const blockedRun = verifier.verifyAndCloseInLedger(ledger, {
      taskId: "t-unverified",
      originalRequest: "Check BA155 gate and baggage carousel",
      requiredDeliverables: ["gate", "carousel"],
      proposedResult: "BA155 departs from Gate A10",
      claims: [
        {
          claimId: "c-gate",
          statement: "Gate A10",
          tag: "source-says",
          isCurrentFact: true,
          sourceUrl: "https://airport.example/ba155",
        },
      ],
      evidence: [],
    });

    expect(blockedRun.closedState).toBe("blocked");
    expect(blockedRun.verification.passedForDone).toBe(false);
    expect(blockedRun.verification.weakSpotReport.hasWeakSpots).toBe(true);
    expect(blockedRun.verification.weakSpotReport.summaryText).toContain("Missing deliverable: 'carousel'");
    expect(blockedRun.verification.weakSpotReport.summaryText).toContain("No test_output or page_snapshot evidence");
  });

  it("allows 'done' when test_output/page_snapshot and source links pass, while still surfacing non-current guesses honestly in weakSpotReport", () => {
    const ledger = new OutcomeLedger({ nowMs: () => 300_000 });
    const verifier = new SelfAuditVerifier();

    ledger.openTask({
      taskId: "t-verified",
      ownerId: "owner:nour",
      requestText: "Run auth unit tests and check login status",
    });

    const passedRun = verifier.verifyAndCloseInLedger(ledger, {
      taskId: "t-verified",
      originalRequest: "Run auth unit tests and check login status",
      requiredDeliverables: ["auth", "login"],
      proposedResult: "Auth unit tests passed (14/14) and login flow is healthy",
      claims: [
        {
          claimId: "c-tests",
          statement: "14/14 auth tests green",
          tag: "source-says",
          sourceUrl: "artifact://sha256:testlog01",
        },
        {
          claimId: "c-guess",
          statement: "Legacy OAuth1 path may be unused by mobile clients",
          tag: "guess",
          isCurrentFact: false,
        },
      ],
      evidence: [
        {
          kind: "test_output",
          summary: "vitest auth.test.ts: 14 passed",
          artifactRef: "sha256:testlog01",
        },
      ],
    });

    expect(passedRun.closedState).toBe("done");
    expect(passedRun.verification.passedForDone).toBe(true);
    expect(passedRun.verification.weakSpotReport.guesses).toEqual([
      "Legacy OAuth1 path may be unused by mobile clients",
    ]);
    expect(ledger.getTask("t-verified")?.state).toBe("done");
    expect(ledger.getTask("t-verified")?.evidence).toHaveLength(1);
  });
});
