// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OutcomeLedger, formatResultsFirstSummary } from "../src/index.js";

describe("OutcomeLedger: closed states (done/blocked/failed), fast ack + single completion report, wakes, and results-first summary", () => {
  it("emits fast ack on open, fires scheduled follow-up wakes, requires evidence before done, and delivers completion report only once", () => {
    let now = 100_000;
    const ledger = new OutcomeLedger({ nowMs: () => now });

    const { task, fastAckMessage } = ledger.openTask({
      taskId: "t-flight",
      ownerId: "owner:nour",
      requestText: "Check MS777 arrival gate and confirm terminal shuttle",
      defaultSlaMs: 600_000,
      initialFollowUpMs: 60_000,
    });

    expect(fastAckMessage).toBe(
      "On it: Check MS777 arrival gate and confirm terminal shuttle",
    );
    expect(task.state).toBe("in_progress");
    expect(task.dueAtMs).toBe(700_000);

    // Attempting to close 'done' with zero evidence throws
    expect(() =>
      ledger.closeDone({
        taskId: "t-flight",
        headlineResult: "MS777 arrives at Terminal 3 Gate F4",
        evidence: [],
      }),
    ).toThrow(/Verified completion required/);

    // Advance 60s -> follow-up wake fires once
    now += 60_000;
    const poll1 = ledger.pollDueWakes();
    expect(poll1.firedWakes).toHaveLength(1);
    expect(poll1.firedWakes[0]?.wake.reason).toBe("initial_progress_check");
    expect(ledger.pollDueWakes().firedWakes).toHaveLength(0);

    // Close as 'done' with page_snapshot evidence; strips preamble fluff for results-first summary
    now += 15_000;
    const closed = ledger.verifyCompletion({
      originalRequest: task.requestText, claims: [],
      taskId: "t-flight",
      proposedResult:
        "Sure! I have checked it: MS777 arrives on time at Terminal 3 Gate F4.",
      evidence: [
        {
          kind: "page_snapshot",
          summary: "Cairo Airport live arrivals board @e4",
          artifactRef: "sha256:abc123",
        },
      ],
    });

    expect(closed.closedState).toBe("done");
    expect(closed.completionReport).toBe(
      "Checked it: MS777 arrives on time at Terminal 3 Gate F4. [evidence: page_snapshot]",
    );

    // Single completion report guarantee: first consume returns the report, second returns null
    expect(ledger.consumeCompletionReportOnce("t-flight")).toBe(closed.completionReport);
    expect(ledger.consumeCompletionReportOnce("t-flight")).toBeNull();

    // Double-closing a closed task throws
    expect(() =>
      ledger.closeBlockedOrFailed({
        taskId: "t-flight",
        state: "failed",
        headlineResult: "Late fail",
        detail: "err",
      }),
    ).toThrow(/already closed/);
  });

  it("reaches closed blocked and failed states cleanly and sweeps overdue open tasks into failed", () => {
    let now = 500_000;
    const ledger = new OutcomeLedger({ nowMs: () => now });

    ledger.openTask({
      taskId: "t-blocked",
      ownerId: "owner:nour",
      requestText: "Download Q3 tax statement from portal",
      defaultSlaMs: 120_000,
    });

    const blockedRes = ledger.closeBlockedOrFailed({
      taskId: "t-blocked",
      state: "blocked",
      headlineResult: "Portal requires hardware YubiKey touch",
      detail: "webauthn_challenge",
      nextActionRecommended: "Touch YubiKey and reply resume",
    });

    expect(blockedRes.task.state).toBe("blocked");
    expect(blockedRes.completionReport).toContain("Blocked — Portal requires hardware YubiKey touch");
    expect(blockedRes.completionReport).toContain("Next: Touch YubiKey and reply resume");

    // Open a task and let it exceed dueAtMs -> sweepOverdueToFailed closes it into 'failed'
    ledger.openTask({
      taskId: "t-overdue",
      ownerId: "owner:nour",
      requestText: "Sync slow archive",
      defaultSlaMs: 30_000,
    });
    now += 30_001;
    const swept = ledger.sweepOverdueToFailed();
    expect(swept).toHaveLength(1);
    expect(swept[0]?.state).toBe("failed");
    expect(swept[0]?.blockerOrFailureDetail).toBe("due_time_exceeded");

    // Verify results-first length cap
    const truncated = formatResultsFirstSummary(
      {
        state: "done",
        headlineResult: "A".repeat(250),
        evidence: [],
      },
      80,
    );
    expect(truncated.length).toBeLessThanOrEqual(80);
  });
});
