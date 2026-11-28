// Copyright (c) the project owner

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkBenchCli } from "../tools/check-bench.mjs";

describe("tools/check-bench.mjs CLI budget gate", () => {
  it("passes cleanly on real workspace budgets and reports nonzero violations when budgets are tightened impossibly", async () => {
    const passRun = await checkBenchCli();
    expect(passRun.results.length).toBeGreaterThanOrEqual(6);
    expect(passRun.violations).toEqual([]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bench-gate-test-"));
    const strictBudgetPath = path.join(tmpDir, "impossible-budgets.json");
    try {
      fs.writeFileSync(
        strictBudgetPath,
        JSON.stringify({
          toleranceFractionDefault: 0,
          metrics: {
            "orchestra.replayEventLog.200_events": {
              maxMeanMs: 0.00001,
            },
          },
        }),
      );
      const failRun = await checkBenchCli(strictBudgetPath);
      expect(failRun.violations.length).toBe(1);
      expect(failRun.violations[0]?.metric).toBe("orchestra.replayEventLog.200_events");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
