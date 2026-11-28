import { expect, it } from "vitest";
import { renderReadOnlyStatusView, type LocalStatusSnapshot } from "../src/index.js";

const fixture: LocalStatusSnapshot = {
  source: "local-only",
  skills: [
    { id: "daily-brief", category: "communication", state: "available" },
    { id: "research", category: "research-and-discovery", state: "available" },
  ],
  memory: { activeFacts: 14, archivedFacts: 0, needsReverify: 0, fixtureFacts: 14 },
  evaluations: [
    { id: "memory-retrieval", passed: 8, failed: 0, pending: 0, warnings: 0, metrics: [
      { label: "Recall@1", value: 1, unit: "ratio" },
      { label: "MRR", value: 1, unit: "ratio" },
    ] },
    { id: "memory-runtime", passed: 120, failed: 0, pending: 0, warnings: 0, metrics: [
      { label: "p95", value: 10.8347, unit: "ms" },
      { label: "Throughput", value: 115, unit: "count" },
    ] },
    { id: "skills-quality", passed: 15, failed: 0, pending: 0, warnings: 2, metrics: [] },
  ],
};

it("renders skills, aggregate memory status, and evaluation summaries in a read-only English page", () => {
  const html = renderReadOnlyStatusView(fixture);
  expect(html).toContain('<html lang="en" dir="ltr">');
  for (const label of ["Skills", "Memory summary", "Evaluation results", "daily-brief", "research-and-discovery", "Active synthetic facts", "memory-retrieval", "Recall@1", "10.8347 ms", "2 warnings"]) {
    expect(html).toContain(label);
  }
  expect(html).not.toMatch(/<(?:button|form|input|script|iframe)\b/i);
  expect(html).not.toMatch(/(?:https?:\/\/|fetch\s*\()/i);
});

it("escapes user-provided metric labels and rejects unknown fields without rendering their contents", () => {
  const hostile = structuredClone(fixture) as unknown as Record<string, unknown>;
  const evaluations = hostile.evaluations as Array<Record<string, unknown>>;
  evaluations[0]!.metrics = [{ label: '<svg onload="x">', value: 1, unit: "ratio" }];
  const escaped = renderReadOnlyStatusView(hostile as unknown as LocalStatusSnapshot);
  expect(escaped).toContain("&lt;svg onload=&quot;x&quot;&gt;");
  expect(escaped).not.toContain("<svg");

  const invalid = structuredClone(fixture) as unknown as Record<string, unknown>;
  const invalidEvaluations = invalid.evaluations as Array<Record<string, unknown>>;
  invalidEvaluations[0]!.privatePayload = "synthetic private placeholder";
  const rejected = renderReadOnlyStatusView(invalid as unknown as LocalStatusSnapshot);
  expect(rejected).toContain("This status snapshot is invalid");
  expect(rejected).not.toContain("synthetic private placeholder");
});
