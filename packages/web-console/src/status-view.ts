// Copyright (c) the project owner

export type LocalSkillAvailability = "available" | "draft" | "deprecated" | "unknown";
export type LocalStatusMetricUnit = "ratio" | "ms" | "count";

export interface LocalStatusSkill {
  readonly id: string;
  readonly category: string;
  readonly state: LocalSkillAvailability;
}

export interface LocalStatusMemorySummary {
  readonly activeFacts: number;
  readonly archivedFacts: number;
  readonly needsReverify: number;
  readonly fixtureFacts: number;
}

export interface LocalStatusMetric {
  readonly label: string;
  readonly value: number;
  readonly unit: LocalStatusMetricUnit;
}

export interface LocalStatusEvaluation {
  readonly id: string;
  readonly passed: number;
  readonly failed: number;
  readonly pending: number;
  readonly warnings: number;
  readonly metrics: readonly LocalStatusMetric[];
}

/** Bounded, pre-redacted local summary. It intentionally excludes memory text and action payloads. */
export interface LocalStatusSnapshot {
  readonly source: "local-only";
  readonly skills: readonly LocalStatusSkill[];
  readonly memory: LocalStatusMemorySummary;
  readonly evaluations: readonly LocalStatusEvaluation[];
}

const MAX_ROWS = 50;
const MAX_EVALUATIONS = 20;
const MAX_METRICS_PER_EVALUATION = 12;
const MAX_COUNT = 100_000;
const SLUG = /^[a-z][a-z0-9-]{0,63}$/;
const UNITS = new Set<LocalStatusMetricUnit>(["ratio", "ms", "count"]);
const SKILL_STATES = new Set<LocalSkillAvailability>(["available", "draft", "deprecated", "unknown"]);
const EVALUATION_FIELDS = ["failed", "id", "metrics", "passed", "pending", "warnings"];
const SKILL_FIELDS = ["category", "id", "state"];
const MEMORY_FIELDS = ["activeFacts", "archivedFacts", "fixtureFacts", "needsReverify"];
const SNAPSHOT_FIELDS = ["evaluations", "memory", "skills", "source"];
const COLORS = Object.freeze({
  bodyText: "#172b35",
  pageBackground: "#f4f7f5",
  surfaceBackground: "#ffffff",
  mutedText: "#53666d",
  pillText: "#234a3e",
  pillBackground: "#e8f1ed",
  warningText: "#634500",
  warningBackground: "#fff3d9",
  failedText: "#7c2520",
  failedBackground: "#fde8e7",
});
const CONTRAST_PAIRS = Object.freeze([
  { label: "Body text on page", foreground: COLORS.bodyText, background: COLORS.pageBackground },
  { label: "Muted text on page", foreground: COLORS.mutedText, background: COLORS.pageBackground },
  { label: "Muted text on section", foreground: COLORS.mutedText, background: COLORS.surfaceBackground },
  { label: "Default status label", foreground: COLORS.pillText, background: COLORS.pillBackground },
  { label: "Review status label", foreground: COLORS.warningText, background: COLORS.warningBackground },
  { label: "Failed status label", foreground: COLORS.failedText, background: COLORS.failedBackground },
]);

export interface LocalStatusContrastAuditItem {
  readonly label: string;
  readonly foreground: string;
  readonly background: string;
  readonly ratio: number;
  readonly minimum: 4.5;
  readonly passes: boolean;
}

function channelLuminance(hex: string): number {
  const value = Number.parseInt(hex, 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color: string): number {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) throw new TypeError(`Expected an opaque six-digit hex color, got ${color}`);
  const hex = match[1]!;
  return 0.2126 * channelLuminance(hex.slice(0, 2)) +
    0.7152 * channelLuminance(hex.slice(2, 4)) +
    0.0722 * channelLuminance(hex.slice(4, 6));
}

/** Compute WCAG 2.x contrast ratios for the text/background pairs used by this static view. */
export function getReadOnlyStatusViewContrastAudit(): readonly LocalStatusContrastAuditItem[] {
  return CONTRAST_PAIRS.map(pair => {
    const foreground = relativeLuminance(pair.foreground);
    const background = relativeLuminance(pair.background);
    const ratio = Number(((Math.max(foreground, background) + 0.05) /
      (Math.min(foreground, background) + 0.05)).toFixed(4));
    return Object.freeze({ ...pair, ratio, minimum: 4.5 as const, passes: ratio >= 4.5 });
  });
}

const CSS = `
:root {
  color-scheme: light;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: var(--status-text);
  background: var(--status-page);
  --status-text: ${COLORS.bodyText};
  --status-page: ${COLORS.pageBackground};
  --status-surface: ${COLORS.surfaceBackground};
  --status-muted: ${COLORS.mutedText};
  --status-pill-text: ${COLORS.pillText};
  --status-pill-background: ${COLORS.pillBackground};
  --status-warning-text: ${COLORS.warningText};
  --status-warning-background: ${COLORS.warningBackground};
  --status-failed-text: ${COLORS.failedText};
  --status-failed-background: ${COLORS.failedBackground};
  line-height: 1.5;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
}
* { box-sizing: border-box; }
body { margin: 0; padding: clamp(1rem, 4vw, 3rem); }
main { max-width: 58rem; margin: 0 auto; min-width: 0; }
header { padding: 0 0 1.4rem; border-bottom: 1px solid #d5e0dc; }
h1, h2, h3, p { margin-top: 0; }
h1 { font-size: clamp(1.8rem, 4vw, 2.45rem); letter-spacing: -.03em; margin-bottom: .45rem; line-height: 1.15; }
h2 { font-size: 1.12rem; margin-bottom: .8rem; }
h3 { font-size: 1rem; margin-bottom: 0; overflow-wrap: anywhere; }
.eyebrow, .muted { color: var(--status-muted); }
.eyebrow { text-transform: uppercase; letter-spacing: .08em; font-size: .78rem; font-weight: 700; margin-bottom: .6rem; }
section { margin: 1rem 0 0; padding: 1rem 1.1rem; background: var(--status-surface); border: 1px solid #dce6e2; border-radius: 10px; }
ul { margin: 0; padding-left: 1.25rem; }
li + li { margin-top: .55rem; }
.skill-row, .eval-head { display: flex; flex-wrap: wrap; gap: .45rem .8rem; align-items: baseline; min-width: 0; }
.skill-row > *, .eval-head > * { min-width: 0; overflow-wrap: anywhere; }
.pill { display: inline-block; border-radius: 999px; padding: .15rem .55rem; background: var(--status-pill-background); color: var(--status-pill-text); font-size: .82rem; font-weight: 650; }
.pill.warning { background: var(--status-warning-background); color: var(--status-warning-text); }
.pill.failed { background: var(--status-failed-background); color: var(--status-failed-text); }
bdi { unicode-bidi: isolate; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: minmax(11rem, 1fr) minmax(0, auto); gap: .55rem 1rem; margin: 0; }
dt { color: var(--status-muted); overflow-wrap: anywhere; }
dd { margin: 0; font-variant-numeric: tabular-nums; font-weight: 650; }
.metrics { display: flex; flex-wrap: wrap; gap: .45rem .7rem; margin: .8rem 0 0; padding: 0; list-style: none; }
.metrics li { max-width: 100%; background: var(--status-page); border-radius: 8px; padding: .4rem .55rem; font-size: .9rem; overflow-wrap: anywhere; }
.note { margin: .7rem 0 0; color: var(--status-muted); font-size: .9rem; }
@media (max-width: 38rem) {
  body { padding: 1rem; }
  section { padding: .9rem; }
  dl { grid-template-columns: minmax(0, 1fr) auto; gap: .25rem .75rem; }
  .skill-row { gap: .35rem .6rem; }
  .metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 25rem) {
  dl { grid-template-columns: 1fr; gap: .1rem; }
  dd + dt { margin-top: .45rem; }
  .metrics { grid-template-columns: 1fr; }
}
`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return actual.length === sortedExpected.length && actual.every((key, index) => key === sortedExpected[index]);
}

function safeCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;
}

function safeText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(value);
}

function validSkill(value: unknown): value is LocalStatusSkill {
  if (!isRecord(value) || !hasExactKeys(value, SKILL_FIELDS)) return false;
  return typeof value.id === "string" && SLUG.test(value.id) &&
    typeof value.category === "string" && SLUG.test(value.category) &&
    typeof value.state === "string" && SKILL_STATES.has(value.state as LocalSkillAvailability);
}

function validMemory(value: unknown): value is LocalStatusMemorySummary {
  return isRecord(value) && hasExactKeys(value, MEMORY_FIELDS) &&
    safeCount(value.activeFacts) && safeCount(value.archivedFacts) &&
    safeCount(value.needsReverify) && safeCount(value.fixtureFacts);
}

function validMetric(value: unknown): value is LocalStatusMetric {
  if (!isRecord(value) || !hasExactKeys(value, ["label", "unit", "value"]) ||
      !safeText(value.label, 64) || typeof value.unit !== "string" || !UNITS.has(value.unit as LocalStatusMetricUnit) ||
      typeof value.value !== "number" || !Number.isFinite(value.value) || value.value < 0) return false;
  if (value.unit === "ratio") return value.value <= 1;
  if (value.unit === "count") return Number.isSafeInteger(value.value) && value.value <= MAX_COUNT;
  return value.value <= 60_000;
}

function validEvaluation(value: unknown): value is LocalStatusEvaluation {
  if (!isRecord(value) || !hasExactKeys(value, EVALUATION_FIELDS) ||
      typeof value.id !== "string" || !SLUG.test(value.id) ||
      !safeCount(value.passed) || !safeCount(value.failed) || !safeCount(value.pending) || !safeCount(value.warnings) ||
      !Array.isArray(value.metrics) || value.metrics.length > MAX_METRICS_PER_EVALUATION) return false;
  return value.metrics.every(validMetric);
}

function isValidSnapshot(value: unknown): value is LocalStatusSnapshot {
  return isRecord(value) && hasExactKeys(value, SNAPSHOT_FIELDS) && value.source === "local-only" &&
    Array.isArray(value.skills) && value.skills.length <= MAX_ROWS && value.skills.every(validSkill) &&
    validMemory(value.memory) && Array.isArray(value.evaluations) && value.evaluations.length <= MAX_EVALUATIONS &&
    value.evaluations.every(validEvaluation);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function metricValue(metric: LocalStatusMetric): string {
  if (metric.unit === "ratio") return metric.value.toFixed(4);
  if (metric.unit === "ms") return `${metric.value.toFixed(4)} ms`;
  return String(metric.value);
}

function page(body: string): string {
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local status</title><style>${CSS}</style></head><body><main aria-labelledby="page-title">${body}</main></body></html>`;
}

/** Render a standalone English-first read-only status page. It has no scripts, controls, or network calls. */
export function renderReadOnlyStatusView(snapshot: LocalStatusSnapshot): string {
  if (!isValidSnapshot(snapshot)) {
    return page(`<header><p class="eyebrow">Local-only · read-only</p><h1 id="page-title">Local status</h1><p role="status">This status snapshot is invalid. No supplied values were displayed.</p></header>`);
  }

  const skills = snapshot.skills.length
    ? `<ul>${snapshot.skills.map(skill => `<li class="skill-row"><strong><bdi lang="en" dir="ltr">${escapeHtml(skill.id)}</bdi></strong><span class="pill">${escapeHtml(skill.state)}</span><span class="muted">${escapeHtml(skill.category)}</span></li>`).join("")}</ul>`
    : `<p class="muted">No local skills are listed.</p>`;
  const evaluationRows = snapshot.evaluations.length
    ? snapshot.evaluations.map(result => {
      const state = result.failed > 0 ? "failed" : result.pending > 0 || result.warnings > 0 ? "warning" : "passed";
      const label = state === "failed" ? "Failed" : state === "warning" ? "Review" : "Passed";
      const metrics = result.metrics.length
        ? `<ul class="metrics">${result.metrics.map(metric => `<li><bdi dir="auto">${escapeHtml(metric.label)}</bdi>: <strong>${metricValue(metric)}</strong></li>`).join("")}</ul>`
        : "";
      const warningLabel = result.warnings === 1 ? "warning" : "warnings";
      return `<li><article><div class="eval-head"><h3><bdi lang="en" dir="ltr">${escapeHtml(result.id)}</bdi></h3><span class="pill ${state}">${label}</span></div><p>${result.passed} passed · ${result.failed} failed · ${result.pending} pending · ${result.warnings} ${warningLabel}</p>${metrics}</article></li>`;
    }).join("")
    : `<li class="muted">No evaluation results are listed.</li>`;

  return page(`<header><p class="eyebrow">Repository fixture · local-only · read-only</p><h1 id="page-title">Local status</h1><p class="muted">Fixture-only snapshot; it has no live refresh and does not connect to an agent or service. Memory content is omitted.</p></header>
<section aria-labelledby="skills-heading"><h2 id="skills-heading">Skills</h2>${skills}</section>
<section aria-labelledby="memory-heading"><h2 id="memory-heading">Memory summary</h2><dl><dt>Active synthetic facts</dt><dd>${snapshot.memory.activeFacts}</dd><dt>Archived facts</dt><dd>${snapshot.memory.archivedFacts}</dd><dt>Need re-verification</dt><dd>${snapshot.memory.needsReverify}</dd><dt>Fixture facts in retrieval set</dt><dd>${snapshot.memory.fixtureFacts}</dd></dl><p class="note">Memory values and provenance are not included.</p></section>
<section aria-labelledby="evaluations-heading"><h2 id="evaluations-heading">Evaluation results</h2><ul>${evaluationRows}</ul></section>`);
}
