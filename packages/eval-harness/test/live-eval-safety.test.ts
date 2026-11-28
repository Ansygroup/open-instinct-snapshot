import { expect, it } from "vitest";
import { OwnerPolicyStore, type LiveEvaluationSettings } from "@open-instinct/owner-policy";
import { LiveEvaluationSafety, redactEvaluationFields, type EvaluationConsent } from "../src/index.js";
const consent: EvaluationConsent = { id: "consent-fixture", subjectId: "fixture-subject", grantedAtMs: 1, expiresAtMs: 90,
  corpus: ["fixture"], tasks: ["summary"], primaryProviders: ["fixture-primary"], shadowProviders: ["fixture-shadow"], fields: ["body"], maxSpendMicros: 100 };
const input = { consentId: consent.id, corpus: "fixture", task: "summary", provider: "fixture-primary", reserveMicros: 10, fields: { body: "Test owner@example.invalid", id: "raw-fixture-id" } };
const outcome = { outcome: "passed" as const, latencyMs: 3, spendMicros: 10 };
function setup(overrides: Partial<LiveEvaluationSettings> = {}) {
  const policy = new OwnerPolicyStore(); let now = 5;
  policy.updateSettings({ liveEval: { enabled: true, expiresAtMs: 80, maxSpendMicros: 100, maxTasks: 4, ...overrides } });
  const artifacts = new Map<string, string>();
  const gate = new LiveEvaluationSafety(policy, { put: (id, text) => { artifacts.set(id, text); }, delete: id => { artifacts.delete(id); } }, () => now);
  gate.grant(consent);
  return { gate, artifacts, policy, time: (value: number) => { now = value; }, prepare: (episodeId: string, patch = {}) => gate.prepare({ ...input, episodeId, ...patch }) };
}
it("requires explicit opt-in, consented fields, corpus, task, and distinct shadow authorization", () => {
  const disabled = setup({ enabled: false }); expect(() => disabled.prepare("one")).toThrow(/disabled/);
  const { prepare, policy } = setup();
  expect(() => prepare("one", { corpus: "not-allowed" })).toThrow(/scope/);
  expect(() => prepare("one", { consentId: "missing" })).toThrow(/consent/);
  expect(() => prepare("one", { shadowProvider: "fixture-shadow" })).toThrow(/scope/);
  policy.updateSettings({ liveEval: { shadowEnabled: true } });
  expect(prepare("one", { shadowProvider: "fixture-shadow" }).fields).toEqual({ body: "Test [email]" });
});
it("redacts a deterministic fuzz corpus of mixed examples and drops unknown fields", () => {
  let n = 817;
  const tags = ["[email]", "[phone]", "[url]", "[id]"];
  for (let i = 0; i < 240; i++) {
    n = (Math.imul(1664525, n) + 1013904223) >>> 0;
    const email = `f${n}@example.invalid`, phone = `+1 (202) 555-01${String(n % 100).padStart(2, "0")}`;
    const url = `https://example.invalid/fixture/${n}`, id = `record_id:fixture-${n}`;
    const units = [email, phone, url, id].slice(n % 4).concat([email, phone, url, id].slice(0, n % 4));
    const result = redactEvaluationFields({ body: `Start • ${units.join(" | ")} • end`, unknown: "secret fixture" });
    for (const unit of units) expect(result.body).not.toContain(unit);
    for (const tag of tags) expect(result.body).toContain(tag);
    expect(Object.keys(result)).toEqual(["body"]);
  }
  expect(redactEvaluationFields({ body: "f＠example.invalid and id=number-42" }).body).toBe("[email] and [id]");
  expect(() => redactEvaluationFields({ body: { embedded: "value" } })).toThrow(/strings/);
});
it("stops on budget reservation, global expiry and task cap", () => {
  const budget = setup({ maxSpendMicros: 15 }); budget.prepare("one"); expect(() => budget.prepare("two")).toThrow(/budget/); expect(budget.gate.signal.aborted).toBe(true);
  const expired = setup(); expired.time(80); expect(() => expired.prepare("one")).toThrow(/expired/);
  const capped = setup({ maxTasks: 1 }); capped.prepare("one"); expect(() => capped.prepare("two")).toThrow(/task_limit/);
  capped.gate.finish("one", outcome); expect(capped.gate.aggregate().episodes).toBe(1);
});
it("stops on two consecutive timeouts, missing usage or spend exceeding its reservation", () => {
  const a = setup(); a.prepare("one"); a.gate.finish("one", { ...outcome, outcome: "timeout" });
  a.prepare("two"); expect(() => a.gate.finish("two", { ...outcome, outcome: "timeout" })).toThrow(/two_timeouts/);
  for (const spendMicros of [null, 11]) {
    const fixture = setup(); fixture.prepare("one"); expect(() => fixture.gate.finish("one", { ...outcome, spendMicros })).toThrow(/unaccounted_spend/);
  }
});
it("kills or withdraws in-flight work; withdrawal deletes artifacts and removes only that subject's episodes", () => {
  const stopped = setup(); const inFlight = stopped.prepare("one"); stopped.gate.kill();
  expect(inFlight.signal.aborted).toBe(true); expect(() => stopped.prepare("two")).toThrow(/kill_switch/);
  const fixture = setup(); fixture.prepare("one"); fixture.gate.finish("one", { ...outcome, output: "Visit https://example.invalid" });
  expect(fixture.artifacts.get("one")).toBe("Visit [url]");
  const flight = fixture.prepare("two");
  fixture.gate.grant({ ...consent, subjectId: "other-subject", id: "other-consent" });
  fixture.prepare("three", { consentId: "other-consent" }); fixture.gate.finish("three", outcome);
  fixture.gate.withdraw(consent.subjectId); expect(flight.signal.aborted).toBe(true);
  fixture.gate.finish("two", { ...outcome, output: "Do not retain" });
  expect(fixture.artifacts.size).toBe(0); expect(fixture.gate.aggregate()).toMatchObject({ episodes: 1, costMicros: 10 });
  expect(() => fixture.prepare("four")).toThrow(/consent/);
});

it("aborts active reservations when the owner lowers the ceiling below spend plus outstanding work", () => {
  const { gate, policy, prepare } = setup();
  prepare("settled"); gate.finish("settled", outcome);
  const one = prepare("active-one");
  const two = prepare("active-two");
  policy.updateSettings({ liveEval: { maxSpendMicros: 30 } }); gate.tick();
  expect(one.signal.aborted).toBe(false);
  policy.updateSettings({ liveEval: { maxSpendMicros: 29 } }); gate.tick();
  expect(gate.stopReason).toBe("budget");
  expect(one.signal.reason).toBe("budget");
  expect(two.signal.aborted).toBe(true);
  gate.finish("active-one", outcome);
  expect(gate.aggregate().episodes).toBe(1);
});
