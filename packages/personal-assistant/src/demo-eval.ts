// Copyright (c) the project owner
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFakeEndToEndDemo, type FakeDemoResult } from "./demo.js";

const FIXTURE_FORMAT = "oi-personal-assistant-demo-eval-v1";
const REPORT_FORMAT = "oi-personal-assistant-demo-eval-report-v1";
const FIXED_NOW_MS = Date.UTC(2026, 10, 27, 12, 0, 0);
const FIELD_TYPES = Object.freeze({
  inboundMessages: "number",
  todoId: "string",
  approvalStatus: "string",
  fakeSendCalls: "number",
  approvalGateHeld: "boolean",
  duplicateEffectSuppressed: "boolean",
  followUpDeferredBeforeCompletion: "boolean",
  followUpNotifications: "number",
  proactiveOneShotCalls: "number",
  proactiveRecurringCalls: "number",
  quietHoursDeferred: "boolean",
  briefingUsesFakeMemory: "boolean",
  briefingIncludesOpenTask: "boolean",
  standingInstructionConflictDetected: "boolean",
  standingInstructionUseAudited: "boolean",
  expiredInstructionExcluded: "boolean",
  ownerMemoryKindsCovered: "boolean",
  ownerMemoryDeduplicated: "boolean",
  ownerMemoryProvenanceTracked: "boolean",
  ownerMemorySupersedeHistoryPreserved: "boolean",
  ownerMemoryRetrievalDeterministic: "boolean",
  standingInstructionMemoryLinked: "boolean",
  briefingUsesTypedMemory: "boolean",
  auditValid: "boolean",
  auditExportValid: "boolean",
  auditEvents: "number",
} as const);

export type PersonalAssistantDemoEvalField = keyof typeof FIELD_TYPES;
export type PersonalAssistantDemoEvalValue = string | number | boolean | null;
export type PersonalAssistantDemoEvalOperator = "equals" | "atLeast";

export interface PersonalAssistantDemoEvalAssertionFixture {
  readonly id: string;
  readonly field: PersonalAssistantDemoEvalField;
  readonly operator: PersonalAssistantDemoEvalOperator;
  readonly expected: string | number | boolean;
}

export interface PersonalAssistantDemoEvalFixture {
  readonly id: string;
  readonly title: string;
  readonly assertions: readonly PersonalAssistantDemoEvalAssertionFixture[];
}

export interface PersonalAssistantDemoEvalAssertionResult {
  readonly id: string;
  readonly field: PersonalAssistantDemoEvalField;
  readonly operator: PersonalAssistantDemoEvalOperator;
  readonly expected: string | number | boolean;
  readonly actual: PersonalAssistantDemoEvalValue;
  readonly passed: boolean;
  readonly detail: string;
}

export interface PersonalAssistantDemoEvalCaseResult {
  readonly id: string;
  readonly title: string;
  readonly status: "passed" | "failed";
  readonly assertions: readonly PersonalAssistantDemoEvalAssertionResult[];
}

export interface PersonalAssistantDemoEvalReport {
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
  readonly cases: readonly PersonalAssistantDemoEvalCaseResult[];
}

interface FixtureDefinition {
  readonly runLabel: string;
  readonly provider: "local-fake-adapters";
  readonly fixtures: readonly PersonalAssistantDemoEvalFixture[];
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, pattern: RegExp): string {
  if (typeof value !== "string" || value.length > 160 || !pattern.test(value)) throw new TypeError(`Invalid ${label}`);
  return value;
}

function parseFixtureDefinition(value: unknown): FixtureDefinition {
  const root = record(value, "demo-eval fixture file");
  if (root.format !== FIXTURE_FORMAT) throw new TypeError("Unsupported demo-eval fixture format");
  if (root.provider !== "local-fake-adapters") throw new TypeError("Demo-eval fixtures must use local fake adapters");
  const runLabel = text(root.runLabel, "demo-eval run label", /^[a-z][a-z0-9-]{1,63}$/);
  if (!Array.isArray(root.fixtures) || root.fixtures.length < 1 || root.fixtures.length > 20) throw new TypeError("Demo-eval fixtures must contain 1 to 20 cases");
  const fixtureIds = new Set<string>();
  const fixtures = root.fixtures.map((input, fixtureIndex): PersonalAssistantDemoEvalFixture => {
    const item = record(input, `demo-eval fixture ${fixtureIndex}`);
    const id = text(item.id, "fixture ID", /^[a-z][a-z0-9-]{1,63}$/);
    if (fixtureIds.has(id)) throw new TypeError(`Duplicate demo-eval fixture ID: ${id}`);
    fixtureIds.add(id);
    const title = text(item.title, "fixture title", /^[^\r\n]+$/);
    if (!Array.isArray(item.assertions) || item.assertions.length < 1 || item.assertions.length > 20) throw new TypeError(`Fixture ${id} must contain 1 to 20 assertions`);
    const assertionIds = new Set<string>();
    const assertions = item.assertions.map((rawAssertion, assertionIndex): PersonalAssistantDemoEvalAssertionFixture => {
      const assertion = record(rawAssertion, `assertion ${assertionIndex} in ${id}`);
      const assertionId = text(assertion.id, "assertion ID", /^[a-z][a-z0-9-]{1,63}$/);
      if (assertionIds.has(assertionId)) throw new TypeError(`Duplicate assertion ID in ${id}: ${assertionId}`);
      assertionIds.add(assertionId);
      const fieldText = text(assertion.field, "assertion field", /^[A-Za-z][A-Za-z0-9]*$/);
      if (!Object.hasOwn(FIELD_TYPES, fieldText)) throw new TypeError(`Unsupported demo-eval field: ${fieldText}`);
      const field = fieldText as PersonalAssistantDemoEvalField;
      const operator = assertion.operator;
      if (operator !== "equals" && operator !== "atLeast") throw new TypeError(`Unsupported demo-eval operator in ${id}/${assertionId}`);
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
  readFileSync(new URL("../fixtures/e2e-demo.eval.json", import.meta.url), "utf8"),
));

/** The immutable, data-driven test cases used by the local fake E2E evaluator. */
export function getPersonalAssistantDemoEvalFixtures(): readonly PersonalAssistantDemoEvalFixture[] {
  return fixtureDefinition.fixtures;
}

function buildReport(cases: readonly PersonalAssistantDemoEvalCaseResult[]): PersonalAssistantDemoEvalReport {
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
    cases: frozenCases,
  });
}

/** Score only stable fixture-selected fields; random report IDs and temporary paths never enter the report. */
export function evaluatePersonalAssistantDemoResult(result: FakeDemoResult): PersonalAssistantDemoEvalReport {
  const cases = fixtureDefinition.fixtures.map((fixture): PersonalAssistantDemoEvalCaseResult => {
    const assertions = fixture.assertions.map((assertion): PersonalAssistantDemoEvalAssertionResult => {
      const actual = result[assertion.field] as PersonalAssistantDemoEvalValue;
      const passed = assertion.operator === "equals"
        ? Object.is(actual, assertion.expected)
        : typeof actual === "number" && typeof assertion.expected === "number" && actual >= assertion.expected;
      const expectedText = JSON.stringify(assertion.expected);
      const actualText = JSON.stringify(actual);
      return Object.freeze({
        id: assertion.id,
        field: assertion.field,
        operator: assertion.operator,
        expected: assertion.expected,
        actual,
        passed,
        detail: `${assertion.field} ${assertion.operator} ${expectedText}; actual ${actualText}`,
      });
    });
    return Object.freeze({
      id: fixture.id,
      title: fixture.title,
      status: assertions.every(assertion => assertion.passed) ? "passed" : "failed",
      assertions: Object.freeze(assertions),
    });
  });
  return buildReport(cases);
}

function failedRunReport(error: unknown, root: string): PersonalAssistantDemoEvalReport {
  const name = error instanceof Error ? error.name : "NonErrorThrown";
  const message = error instanceof Error ? error.message.replaceAll(root, "<temporary-directory>") : "unknown thrown value";
  const detail = `fake demo runner failed (${name}): ${message.slice(0, 240)}`;
  const cases = fixtureDefinition.fixtures.map((fixture): PersonalAssistantDemoEvalCaseResult => Object.freeze({
    id: fixture.id,
    title: fixture.title,
    status: "failed",
    assertions: Object.freeze(fixture.assertions.map((assertion): PersonalAssistantDemoEvalAssertionResult => Object.freeze({
      id: assertion.id,
      field: assertion.field,
      operator: assertion.operator,
      expected: assertion.expected,
      actual: null,
      passed: false,
      detail,
    }))),
  }));
  return buildReport(cases);
}

/** Run the whole fake-only demo in an isolated temporary directory with a fixed clock. */
export async function runPersonalAssistantDemoEval(): Promise<PersonalAssistantDemoEvalReport> {
  const root = mkdtempSync(join(tmpdir(), "oi-personal-assistant-eval-"));
  try {
    const result = await runFakeEndToEndDemo(join(root, "state"), () => FIXED_NOW_MS);
    return evaluatePersonalAssistantDemoResult(result);
  } catch (error) {
    return failedRunReport(error, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function renderPersonalAssistantDemoEvalJson(report: PersonalAssistantDemoEvalReport): string {
  return JSON.stringify(report, null, 2);
}

export function renderPersonalAssistantDemoEvalMarkdown(report: PersonalAssistantDemoEvalReport): string {
  const lines = [
    `# Personal Assistant Demo Eval: ${report.runLabel}`,
    "",
    `- **Result:** ${report.status.toUpperCase()}`,
    `- **Provider:** \`${report.provider}\` (no model or network)`,
    `- **Fixtures:** ${report.passedCases}/${report.totalCases} passed (${report.failedCases} failed)`,
    `- **Assertions:** ${report.passedAssertions}/${report.totalAssertions} passed (${report.failedAssertions} failed)`,
    "",
    "| Fixture | Result | Assertions |",
    "| --- | --- | ---: |",
  ];
  for (const item of report.cases) {
    const passed = item.assertions.filter(assertion => assertion.passed).length;
    lines.push(`| ${item.id} | ${item.status.toUpperCase()} | ${passed}/${item.assertions.length} |`);
  }
  lines.push("", "| Assertion | Field | Result | Expected | Actual |", "| --- | --- | --- | --- | --- | ");
  for (const item of report.cases) {
    for (const assertion of item.assertions) {
      lines.push(`| ${item.id}/${assertion.id} | ${assertion.field} | ${assertion.passed ? "PASS" : "FAIL"} | ${JSON.stringify(assertion.expected)} | ${JSON.stringify(assertion.actual)} |`);
    }
  }
  return lines.join("\n");
}
