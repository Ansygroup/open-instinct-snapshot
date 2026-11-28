import { expect, it } from "vitest";
import { getReadOnlyStatusViewContrastAudit, renderReadOnlyStatusView, type LocalStatusSnapshot } from "../src/index.js";

const fixture: LocalStatusSnapshot = {
  source: "local-only",
  skills: [],
  memory: { activeFacts: 0, archivedFacts: 0, needsReverify: 0, fixtureFacts: 0 },
  evaluations: [
    { id: "passed-check", passed: 1, failed: 0, pending: 0, warnings: 0, metrics: [] },
    { id: "review-check", passed: 0, failed: 0, pending: 1, warnings: 0, metrics: [] },
    { id: "failed-check", passed: 0, failed: 1, pending: 0, warnings: 0, metrics: [] },
  ],
};

function headingLevels(html: string): number[] {
  return [...html.matchAll(/<h([1-6])\b[^>]*>/g)].map(match => Number(match[1]));
}

it("checks static language, main label, section labels, and heading order", () => {
  const html = renderReadOnlyStatusView(fixture);
  const headings = headingLevels(html);
  const sectionLabels = [...html.matchAll(/<section\b[^>]*aria-labelledby="([^"]+)"[^>]*>/g)]
    .map(match => match[1]);

  expect(html).toContain('<html lang="en" dir="ltr">');
  expect(html).toContain('<main aria-labelledby="page-title">');
  expect(html).toContain('<h1 id="page-title">Local status</h1>');
  expect(headings[0]).toBe(1);
  expect(headings.filter(level => level === 1)).toHaveLength(1);
  expect(headings.every((level, index) => index === 0 || level <= headings[index - 1] + 1)).toBe(true);
  expect(sectionLabels).toEqual(["skills-heading", "memory-heading", "evaluations-heading"]);
  for (const label of sectionLabels) {
    expect([...html.matchAll(new RegExp(`<h2 id="${label}">`, "g"))]).toHaveLength(1);
  }

  expect(html).toContain('<span class="pill passed">Passed</span>');
  expect(html).toContain('<span class="pill warning">Review</span>');
  expect(html).toContain('<span class="pill failed">Failed</span>');
  expect(html).not.toMatch(/<(?:a|button|form|input|script|iframe)\b/i);
});

it("computes WCAG text contrast from the same static color tokens emitted in the render", () => {
  const html = renderReadOnlyStatusView(fixture);
  const checks = getReadOnlyStatusViewContrastAudit();

  expect(checks.map(check => check.label)).toEqual([
    "Body text on page",
    "Muted text on page",
    "Muted text on section",
    "Default status label",
    "Review status label",
    "Failed status label",
  ]);
  expect(checks).toHaveLength(6);
  for (const check of checks) {
    expect(Number.isFinite(check.ratio)).toBe(true);
    expect(check.minimum).toBe(4.5);
    expect(check.passes).toBe(true);
    expect(check.ratio).toBeGreaterThanOrEqual(4.5);
    expect(html).toContain(check.foreground);
    expect(html).toContain(check.background);
  }
  expect(html).toContain("color: var(--status-text)");
  expect(html).toContain("background: var(--status-page)");
  expect(html).toContain("color: var(--status-warning-text)");
  expect(html).toContain("color: var(--status-failed-text)");
});

it("keeps the named status message and page heading in the invalid static render", () => {
  const invalid = renderReadOnlyStatusView({ ...fixture, source: "remote" } as unknown as LocalStatusSnapshot);
  expect(invalid).toContain('<main aria-labelledby="page-title">');
  expect(invalid).toContain('<h1 id="page-title">Local status</h1>');
  expect(invalid).toContain('<p role="status">This status snapshot is invalid.');
  expect(headingLevels(invalid)).toEqual([1]);
});
