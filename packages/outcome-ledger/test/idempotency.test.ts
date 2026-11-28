import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { EffectKeyConflict, JournalEffectReceiver, JsonlOutcomeJournal, OutcomeLedger, listenEffectReceiver, loopbackEffectClient } from "../src/index.js";

it("retries with fake-clock jitter after temporary failure and a lost receipt, applying once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "effect-http-"));
  const ledger = new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) });
  let sent = 0, now = 1;
  const sleeps: number[] = [];
  const receiver = new JournalEffectReceiver(ledger, () => now);
  const server = listenEffectReceiver(receiver, 0, { bearer: "LOCAL_EFFECT_TOKEN_PLACEHOLDER", before: () => sent++ === 0, after: receipt => !receipt.replayed });
  try {
    await once(server, "listening");
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("Expected loopback socket");
    const client = loopbackEffectClient(`http://127.0.0.1:${addr.port}`, { bearer: "LOCAL_EFFECT_TOKEN_PLACEHOLDER", clock: { sleep: async ms => { sleeps.push(ms); now += ms; } }, random: () => .25 });
    const request = { kind: "fixture", payload: { second: "two", first: "one" } };
    const receipt = await client.send("test-key", request);
    expect(receipt.replayed).toBe(true);
    expect(sleeps).toEqual([15, 30]);
    expect(ledger.auditRecords()).toHaveLength(1);
    expect(new JournalEffectReceiver(new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) })).accept("test-key", { payload: { first: "one", second: "two" }, kind: "fixture" })).toEqual(receipt);
    await expect(client.send("test-key", { kind: "changed" })).rejects.toBeInstanceOf(EffectKeyConflict);
    expect(sleeps).toEqual([15, 30]);
    expect(ledger.auditRecords()).toHaveLength(1);
  } finally {
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    rmSync(dir, { recursive: true, force: true });
  }
});
it("keeps no receipt if the atomic append fails and never calls outside the literal loopback contract", () => {
  const ledger = new OutcomeLedger({ journal: { replay: () => [], append: () => { throw new Error("disk unavailable"); } } });
  const receiver = new JournalEffectReceiver(ledger);
  expect(() => receiver.accept("fixture", { notice: "fixture" })).toThrow(/disk unavailable/);
  expect(() => receiver.accept("fixture", { notice: "different" })).toThrow(/disk unavailable/);
  expect(ledger.auditRecords()).toEqual([]);
  expect(() => loopbackEffectClient("https://example.invalid", { bearer: "LOCAL_EFFECT_TOKEN_PLACEHOLDER", clock: { sleep: async () => {} } })).toThrow(/loopback/);
});

it("rejects missing and incorrect loopback credentials before recording an effect", async () => {
  const ledger = new OutcomeLedger();
  const server = listenEffectReceiver(new JournalEffectReceiver(ledger), 0, { bearer: "LOCAL_EFFECT_TOKEN_PLACEHOLDER" });
  try {
    await once(server, "listening");
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("Expected loopback socket");
    const url = `http://127.0.0.1:${addr.port}/effects`;
    for (const auth of [undefined, "Bearer WRONG_FIXTURE_PLACEHOLDER"]) {
      const res = await fetch(url, { method: "POST", headers: { "idempotency-key": "fixture", ...(auth ? { authorization: auth } : {}) }, body: '{"notice":"fixture"}' });
      expect(res.status).toBe(401);
      await res.body?.cancel();
      expect(ledger.auditRecords()).toEqual([]);
    }
    const res = await fetch(url, { method: "POST", headers: { "idempotency-key": "fixture", authorization: "Bearer LOCAL_EFFECT_TOKEN_PLACEHOLDER" }, body: '{"notice":"fixture"}' });
    expect(res.status).toBe(201);
    await res.body?.cancel();
    expect(ledger.auditRecords()).toHaveLength(1);
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
});
