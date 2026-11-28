import { expect, it } from "vitest";
import { renderReadOnlyStatusView, type LocalStatusSnapshot } from "../src/index.js";

const fixture: LocalStatusSnapshot = {
  source: "local-only",
  skills: [
    { id: "daily-brief", category: "communication", state: "available" },
    { id: "research", category: "research-and-discovery", state: "draft" },
  ],
  memory: { activeFacts: 7, archivedFacts: 2, needsReverify: 1, fixtureFacts: 7 },
  evaluations: [
    { id: "retrieval-fixture", passed: 16, failed: 0, pending: 0, warnings: 1, metrics: [
      { label: "Recall at one", value: 0.875, unit: "ratio" },
      { label: "p95 latency", value: 12.5, unit: "ms" },
    ] },
    { id: "skills-gate", passed: 15, failed: 0, pending: 0, warnings: 0, metrics: [] },
  ],
};

it("renders a complete fixture-only English status page with named sections and readable summaries", () => {
  const html = renderReadOnlyStatusView(fixture);

  expect(html).toContain("<!doctype html><html lang=\"en\" dir=\"ltr\">");
  expect(html).toContain("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
  expect(html).toContain("<title>Local status</title>");
  expect(html).toContain("Repository fixture · local-only · read-only");
  expect(html).toContain("Fixture-only snapshot; it has no live refresh and does not connect to an agent or service.");
  expect(html).toContain("<section aria-labelledby=\"skills-heading\"><h2 id=\"skills-heading\">Skills</h2>");
  expect(html).toContain("<section aria-labelledby=\"memory-heading\"><h2 id=\"memory-heading\">Memory summary</h2>");
  expect(html).toContain("<section aria-labelledby=\"evaluations-heading\"><h2 id=\"evaluations-heading\">Evaluation results</h2>");
  expect(html).toContain("Active synthetic facts</dt><dd>7");
  expect(html).toContain("16 passed · 0 failed · 0 pending · 1 warning");
  expect(html).toContain("<span class=\"pill warning\">Review</span>");
  expect(html).toContain("Recall at one</bdi>: <strong>0.8750</strong>");
  expect(html).toContain("p95 latency</bdi>: <strong>12.5000 ms</strong>");
});

it("embeds responsive wrapping and keeps status readable without color, controls, or network code", () => {
  const html = renderReadOnlyStatusView(fixture);

  expect(html).toContain("overflow-wrap: anywhere");
  expect(html).toContain("@media (max-width: 38rem)");
  expect(html).toContain("@media (max-width: 25rem)");
  expect(html).toContain("unicode-bidi: isolate");
  expect(html).toContain("class=\"pill warning\">Review</span>");
  expect(html).not.toMatch(/<(?:a|button|form|input|script|iframe)\b/i);
  expect(html).not.toMatch(/(?:https?:\/\/|fetch\s*\()/i);
});

it("renders useful empty and invalid states instead of implying data was refreshed", () => {
  const empty: LocalStatusSnapshot = {
    source: "local-only",
    skills: [],
    memory: { activeFacts: 0, archivedFacts: 0, needsReverify: 0, fixtureFacts: 0 },
    evaluations: [],
  };
  const emptyHtml = renderReadOnlyStatusView(empty);
  expect(emptyHtml).toContain("No local skills are listed.");
  expect(emptyHtml).toContain("No evaluation results are listed.");

  const invalid = { ...empty, unexpected: "do not render this" } as LocalStatusSnapshot;
  const invalidHtml = renderReadOnlyStatusView(invalid);
  expect(invalidHtml).toContain("This status snapshot is invalid.");
  expect(invalidHtml).not.toContain("do not render this");
});
