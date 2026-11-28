import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { JsonlOutcomeJournal, OutcomeLedger, WakeScheduler } from "../src/index.js";
const dirs: string[] = [];
function directory() { const dir = mkdtempSync(join(tmpdir(), "outcome-")); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const input = { ownerId: "fixture-owner", requestText: "draft a fixture" };

it("replays committed tasks and audit, ignoring a crashed partial publication", () => {
  const dir = directory();
  const journal = new JsonlOutcomeJournal(dir);
  const policy = new OwnerPolicyStore({ auditSink: entry => journal.append([{ kind: "audit", entry }]) });
  const ledger = new OutcomeLedger({ journal, ownerPolicy: policy });
  const id = ledger.openTask(input).task.taskId;
  policy.setTaskVerificationRequired(id, false);
  ledger.closeDone({ taskId: id, headlineResult: "fixture", evidence: [] });
  expect(ledger.consumeCompletionReportOnce(id)).toBe("Fixture");
  writeFileSync(join(dir, ".pending-crash-fixture"), '{"kind":"tas');
  const recovered = new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) });
  expect(recovered.getTask(id)?.state).toBe("done");
  expect(recovered.consumeCompletionReportOnce(id)).toBeNull();
  expect(recovered.auditRecords()).toHaveLength(2);
  expect(recovered.openTask(input).task.taskId).not.toBe(id);
});

it("catches up a missed wake and retries a failed delivery after another restart", async () => {
  const dir = directory();
  let now = 1;
  const restart = () => new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir), nowMs: () => now });
  const wake = restart().openTask({ ...input, initialFollowUpMs: 10 }).task.followUps[0]!;
  now += 100;
  await expect(new WakeScheduler(restart(), async () => { throw new Error("fixture failure"); }).tick()).rejects.toThrow(/unacknowledged/);
  const ledger = restart();
  const seen: string[] = [];
  const abort = new AbortController();
  await new WakeScheduler(ledger, async item => { seen.push(item.wake.wakeId); })
    .run({ sleep: async ms => { now += ms; abort.abort(); } }, abort.signal, 25, () => { throw new Error("unexpected"); });
  expect(seen).toEqual([wake.wakeId]);
  expect(restart().pendingWakes()).toEqual([]);
});

it("fails closed on committed damage and does not mutate memory when append fails", () => {
  const dir = directory();
  writeFileSync(join(dir, "000000000001.jsonl"), "{");
  expect(() => new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) })).toThrow(/Incomplete/);
  const ledger = new OutcomeLedger({ journal: { replay: () => [], append: () => { throw new Error("disk failure"); } } });
  expect(() => ledger.openTask(input)).toThrow(/disk failure/);
  expect(ledger.listTasks()).toEqual([]);
});

it("stores and validates content-hash blobs across restart", () => {
  const dir = directory();
  const data = "fixture body";
  const ref = `sha256:${createHash("sha256").update(data).digest("hex")}`;
  const journal = new JsonlOutcomeJournal(dir);
  journal.persistBlob({ ref, data });
  journal.persistBlob({ ref, data });
  expect(new JsonlOutcomeJournal(dir).readBlob(ref)).toBe(data);
  expect(() => journal.persistBlob({ ref, data: "not the same" })).toThrow(/digest/);
});
