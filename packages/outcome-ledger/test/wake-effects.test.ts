import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createEffectWakeScheduler, JsonlOutcomeJournal, OutcomeLedger, wakeIdempotencyKey } from "../src/index.js";

const dirs: string[] = [];
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "wake-effects-")); dirs.push(dir);
  let now = 1;
  const reopen = () => new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir), nowMs: () => now });
  const task = reopen().openTask({ taskId: "fixture", ownerId: "owner", requestText: "fixture", initialFollowUpMs: 10 }).task;
  now = 20;
  const wakeId = task.followUps[0]!.wakeId;
  return { dir, reopen, key: wakeIdempotencyKey(task.taskId, wakeId) };
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it.each(["planned", "applied"] as const)("recovers after abrupt process exit at the %s boundary", async boundary => {
  const { dir, reopen, key } = setup();
  const dist = new URL("../dist/index.js", import.meta.url).href;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { createEffectWakeScheduler, JsonlOutcomeJournal, OutcomeLedger } from ${JSON.stringify(dist)};
    const ledger = new OutcomeLedger({ journal: new JsonlOutcomeJournal(process.argv[1]), nowMs: () => 20 });
    await createEffectWakeScheduler(ledger, { plan: () => ({ kind: 'mock.notice', payload: { message: 'fixture' } }),
      fault: at => { if (at === process.argv[2]) process.kill(process.pid, 'SIGKILL'); } }).tick();
  `, dir, boundary], { timeout: 5000 });
  expect(child.signal, child.stderr.toString()).toBe("SIGKILL");
  const recovered = reopen();
  expect(recovered.pendingWakes()).toHaveLength(1);
  expect(recovered.getWakeEffect(key)?.state).toBe(boundary);
  const scheduler = createEffectWakeScheduler(recovered, { plan: () => { throw new Error("Must replay stored plan"); } });
  await scheduler.tick(); await scheduler.tick();
  expect(reopen().pendingWakes()).toHaveLength(0);
  const receipts = [...new JsonlOutcomeJournal(dir).replay()].filter(row => row.kind === "effect" && row.effect.state === "applied");
  expect(receipts).toHaveLength(1);
});

it("resends exactly the same key to an idempotent fake when the external receipt is lost", async () => {
  const { reopen, key } = setup();
  const committed = new Set<string>();
  const calls: string[] = [];
  const receiver = { applyOnce: async (effect: { key: string }) => { calls.push(effect.key); committed.add(effect.key); } };
  const plan = () => ({ kind: "mock.notice", payload: {} });
  await expect(createEffectWakeScheduler(reopen(), { plan, receiver, fault: at => { if (at === "applied") throw new Error("crash"); } }).tick()).rejects.toThrow();
  await createEffectWakeScheduler(reopen(), { plan, receiver }).tick();
  expect(calls).toEqual([key, key]);
  expect([...committed]).toEqual([key]);
  expect(reopen().getWakeEffect(key)?.state).toBe("applied");
});
