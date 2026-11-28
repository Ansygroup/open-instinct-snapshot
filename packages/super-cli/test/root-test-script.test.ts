import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("builds all workspace package exports before running the aggregate test suite", () => {
  const root = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
  expect(root.scripts.test).toMatch(/^node tools\/ensure-workspace-build\.mjs && node --test /);
  expect(root.scripts.test).toContain("tools/generate-module-map.test.mjs");
  expect(root.scripts.test).toContain("tools/eval-memory-retrieval-round31-heldout.test.mjs");
  expect(root.scripts.test).toContain("tools/run-pnpm.test.mjs");
  expect(root.scripts.test).toMatch(/&& node tools\/run-workspace-tests\.mjs$/);
});

it("bounds aggregate package concurrency, Vitest workers, heap, and package duration", () => {
  const runner = readFileSync(new URL("../../../tools/run-workspace-tests.mjs", import.meta.url), "utf8");
  expect(runner).toContain('boundedIntegerEnv("OI_TEST_CONCURRENCY", 1, 1, 2)');
  expect(runner).toContain('boundedIntegerEnv("OI_TEST_PACKAGE_TIMEOUT_MS", 180_000, 10_000, 600_000)');
  expect(runner).toContain('boundedIntegerEnv("OI_TEST_MAX_OLD_SPACE_MB", 768, 512, 4_096)');
  expect(runner).toContain('"--maxWorkers=1"');
  expect(runner).toContain('`--outputFile=${reportFile}`');
});
