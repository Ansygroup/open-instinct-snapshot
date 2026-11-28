// Copyright (c) the project owner
import { readFileSync } from "node:fs";
import { runPersonalAssistantDemoV2Scenario, type PersonalAssistantDemoV2Result } from "./demo-v2.js";

const FIXTURE_FORMAT = "oi-personal-assistant-demo-v2-eval-v1";
const REPORT_FORMAT = "oi-personal-assistant-demo-v2-eval-report-v1";
const FIELD_TYPES = Object.freeze({
  proactiveWakeCompleted: "boolean",
  fakeNotificationCount: "number",
  dailyBriefingGenerated: "boolean",
  briefingIncludesOpenTask: "boolean",
  briefingUsesSupersedingMemory: "boolean",
  briefingExcludesSupersededMemory: "boolean",
  memorySupersedeHistoryPreserved: "boolean",
  standingInstructionConflictReported: "boolean",
  standingInstructionConflictVisible: "boolean",
  standingInstructionUseAudited: "boolean",
  selectorRepeatable: "boolean",
  skillTriggerConflictReported: "boolean",
  selectedSkillId: "string",
  selectedSkillVersion: "number",
  skillUseRecorded: "boolean",
  auditValid: "boolean",
  auditExportValid: "boolean",
  auditTrailIncludesSchedulerCompletion: "boolean",
  auditTrailIncludesSkillUse: "boolean",
  auditEventCount: "number",
} as const);

export type PersonalAssistantDemoV2EvalField = keyof typeof FIELD_TYPES;
export type PersonalAssistantDemoV2EvalValue = string | number | boolean | null;
export type PersonalAssistantDemoV2EvalOperator = "equals" | "atLeast";

export interface PersonalAssistantDemoV2EvalAssertionFixture {
  readonly id: string;
  readonly field: PersonalAssistantDemoV2EvalField;
  readonly operator: PersonalAssistantDemoV2EvalOperator;
  readonly expected: string | number | boolean;
}

export interface PersonalAssistantDemoV2EvalFixture {
  readonly id: string;
  readonly title: string;
  readonly assertions: readonly PersonalAssistantDemoV2EvalAssertionFixture[];
}

export interface PersonalAssistantDemoV2EvalAssertionResult {
  readonly id: string;
  readonly field: PersonalAssistantDemoV2EvalField;
  readonly operator: PersonalAssistantDemoV2EvalOperator;
  readonly expected: string | number | boolean;
  readonly actual: PersonalAssistantDemoV2EvalValue;
  readonly passed: boolean;
  readonly detail: string;
}

export interface PersonalAssistantDemoV2EvalCaseResult {
  readonly id: string;
  readonly title: string;
  readonly status: "passed" | "failed";
  readonly assertions: readonly PersonalAssistantDemoV2EvalAssertionResult[];
}

export interface PersonalAssistantDemoV2EvalReport {
  readonly format: typeof REPORT_FORMAT;
  readonly runLabel: string;
  readonly provider: "local-fake-adapters";
  readonly status: "passed" | "failed";
  readonly totalCases: number;
  readonly passedCases: number;
  readonly failedCases: number;
  readonly totalAssertions: number;
  readonly passedAssertions: number;
  readonly failedAssertions: number;
  readonly result: PersonalAssistantDemoV2Result;
  readonly cases: readonly PersonalAssistantDemoV2EvalCaseResult[];
}

interface FixtureDefinition {
  readonly runLabel: string;
  readonly provider: "local-fake-adapters";
  readonly fixtures: readonly PersonalAssistantDemoV2EvalFixture[];
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, pattern: RegExp): string {
  if (typeof value !== "string" || value.length > 180 || !pattern.test(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function parseFixtureDefinition(value: unknown): FixtureDefinition {
  const root = record(value, "Round 25 demo-eval fixture file");
  if (root.format !== FIXTURE_FORMAT) throw new TypeError("Unsupported Round 25 demo-eval fixture format");
  if (root.provider !== "local-fake-adapters") throw new TypeError("Round 25 demo-eval fixtures must use local fake adapters");
  const runLabel = text(root.runLabel, "Round 25 run label", /^[a-z][a-z0-9-]{1,63}$/);
  if (!Array.isArray(root.fixtures) || root.fixtures.length !== 1) throw new TypeError("Round 25 demo-eval must contain exactly one integrated scenario");
  const fixtureIds = new Set<string>();
  const fixtures = root.fixtures.map((input, fixtureIndex): PersonalAssistantDemoV2EvalFixture => {
    const item = record(input, `Round 25 fixture ${fixtureIndex}`);
    const id = text(item.id, "Round 25 fixture ID", /^[a-z][a-z0-9-]{1,63}$/);
    if (fixtureIds.has(id)) throw new TypeError(`Duplicate Round 25 fixture ID: ${id}`);
    fixtureIds.add(id);
    const title = text(item.title, "Round 25 fixture title", /^[^\r\n]+$/);
    if (!Array.isArray(item.assertions) || item.assertions.length < 1 || item.assertions.length > 40) throw new TypeError(`Round 25 fixture ${id} must contain 1 to 40 assertions`);
    const assertionIds = new Set<string>();
    const assertions = item.assertions.map((rawAssertion, assertionIndex): PersonalAssistantDemoV2EvalAssertionFixture => {
      const assertion = record(rawAssertion, `Round 25 assertion ${assertionIndex} in ${id}`);
      const assertionId = text(assertion.id, "Round 25 assertion ID", /^[a-z][a-z0-9-]{1,63}$/);
      if (assertionIds.has(assertionId)) throw new TypeError(`Duplicate assertion ID in ${id}: ${assertionId}`);
      assertionIds.add(assertionId);
      const fieldText = text(assertion.field, "Round 25 assertion field", /^[A-Za-z][A-Za-z0-9]*$/);
      if (!Object.hasOwn(FIELD_TYPES, fieldText)) throw new TypeError(`Unsupported Round 25 demo-eval field: ${fieldText}`);
      const field = fieldText as PersonalAssistantDemoV2EvalField;
      const operator = assertion.operator;
      if (operator !== "equals" && operator !== "atLeast") throw new TypeError(`Unsupported Round 25 demo-eval operator in ${id}/${assertionId}`);
      if (operator === "atLeast" && FIELD_TYPES[field] !== "number") throw new TypeError(`atLeast requires a numeric field in ${id}/${assertionId}`);
      const expected = assertion.expected;
      if (typeof expected !== FIELD_TYPES[field] || (typeof expected === "number" && !Number.isFinite(expected))) {
        throw new TypeError(`Expected value has the wrong type in ${id}/${assertionId}`);
      }
      return Object.freeze({ id: assertionId, field, operator, expected: expected as string | number | boolean });
    });
    return Object.freeze({ id, title, assertions: Object.freeze(assertions) });
  });
  return Object.freeze({ runLabel, provider: "local-fake-adapters", fixtures: Object.freeze(fixtures) });
}

const fixtureDefinition = parseFixtureDefinition(JSON.parse(
  readFileSync(new URL("../fixtures/e2e-demo-v2.eval.json", import.meta.url), "utf8"),
));

/** Return the one data-driven, fake-only Round 25 integration scenario. */
export function getPersonalAssistantDemoV2EvalFixtures(): readonly PersonalAssistantDemoV2EvalFixture[] {
  return fixtureDefinition.fixtures;
}

function buildReport(result: PersonalAssistantDemoV2Result, cases: readonly PersonalAssistantDemoV2EvalCaseResult[]): PersonalAssistantDemoV2EvalReport {
  const totalCases = cases.length;
  const passedCases = cases.filter(item => item.status === "passed").length;
  const totalAssertions = cases.reduce((sum, item) => sum + item.assertions.length, 0);
  const passedAssertions = cases.reduce((sum, item) => sum + item.assertions.filter(assertion => assertion.passed).length, 0);
  const frozenCases = Object.freeze(cases.map(item => Object.freeze({ ...item, assertions: Object.freeze([...item.assertions]) })));
  return Object.freeze({
    format: REPORT_FORMAT,
    runLabel: fixtureDefinition.runLabel,
    provider: fixtureDefinition.provider,
    status: passedCases === totalCases ? "passed" : "failed",
    totalCases,
    passedCases,
    failedCases: totalCases - passedCases,
    totalAssertions,
    passedAssertions,
    failedAssertions: totalAssertions - passedAssertions,
    result,
    cases: frozenCases,
  });
}

/** Score only stable fixture fields. Private journal hashes and temporary paths are not serialized into the eval report. */
export function evaluatePersonalAssistantDemoV2Result(result: PersonalAssistantDemoV2Result): PersonalAssistantDemoV2EvalReport {
  const cases = fixtureDefinition.fixtures.map((fixture): PersonalAssistantDemoV2EvalCaseResult => {
    const assertions = fixture.assertions.map((assertion): PersonalAssistantDemoV2EvalAssertionResult => {
      const actual = result[assertion.field] as PersonalAssistantDemoV2EvalValue;
      const passed = assertion.operator === "equals"
        ? Object.is(actual, assertion.expected)
        : typeof actual === "number" && typeof assertion.expected === "number" && actual >= assertion.expected;
      return Object.freeze({
        id: assertion.id,
        field: assertion.field,
        operator: assertion.operator,
        expected: assertion.expected,
        actual,
        passed,
        detail: `${assertion.field} ${assertion.operator} ${JSON.stringify(assertion.expected)}; actual ${JSON.stringify(actual)}`,
      });
    });
    return Object.freeze({
      id: fixture.id,
      title: fixture.title,
      status: assertions.every(assertion => assertion.passed) ? "passed" : "failed",
      assertions: Object.freeze(assertions),
    });
  });
  return buildReport(result, cases);
}

/** Run the integrated demo once and score its single fixed-clock fixture. */
export async function runPersonalAssistantDemoV2Eval(): Promise<PersonalAssistantDemoV2EvalReport> {
  return evaluatePersonalAssistantDemoV2Result(await runPersonalAssistantDemoV2Scenario());
}

export function renderPersonalAssistantDemoV2EvalJson(report: PersonalAssistantDemoV2EvalReport): string {
  return JSON.stringify(report, null, 2);
}

export function renderPersonalAssistantDemoV2EvalMarkdown(report: PersonalAssistantDemoV2EvalReport): string {
  const result = report.result;
  const lines = [
    `# Personal Assistant Demo v2 Eval: ${report.runLabel}`,
    "",
    `- **Result:** ${report.status.toUpperCase()}`,
    `- **Provider:** \`${report.provider}\` (local fakes; no model or network)`,
    `- **Scenario:** ${report.passedCases}/${report.totalCases} passed; ${report.passedAssertions}/${report.totalAssertions} assertions passed`,
    `- **Scheduler:** ${result.proactiveWakeCompleted ? "completed" : "failed"}; ${result.fakeNotificationCount} fake notification(s)`,
    `- **Selected skill:** \`${result.selectedSkillId}@v${result.selectedSkillVersion}\` (score ${result.selectedSkillScore})`,
    `- **Skill trigger conflict:** ${result.skillTriggerConflictReported ? "reported" : "not reported"}`,
    `- **Audit chain:** ${result.auditValid ? "valid" : "invalid"}; ${result.auditEventCount} personal-assistant journal events`,
    "",
    "## Generated daily briefing",
    "",
    "```text",
    result.briefingText,
    "```",
    "",
    "## Integrated audit trail",
    "",
    "| Time (UTC) | Source | Seq | Event | Entity |",
    "| --- | --- | ---: | --- | --- |",
  ];
  for (const event of result.auditTrail) {
    const entity = event.entity === null ? "—" : `\`${event.entity}\``;
    lines.push(`| ${new Date(event.atMs).toISOString()} | ${event.source} | ${event.seq} | \`${event.event}\` | ${entity} |`);
  }
  lines.push("", "## Fixture assertions", "", "| Assertion | Field | Result | Expected | Actual |", "| --- | --- | --- | --- | --- |");
  for (const item of report.cases) {
    for (const assertion of item.assertions) {
      lines.push(`| ${item.id}/${assertion.id} | ${assertion.field} | ${assertion.passed ? "PASS" : "FAIL"} | ${JSON.stringify(assertion.expected)} | ${JSON.stringify(assertion.actual)} |`);
    }
  }
  return lines.join("\n");
}
