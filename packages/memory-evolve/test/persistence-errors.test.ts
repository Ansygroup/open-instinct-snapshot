import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { JsonFileMemoryBackend, MemoryStore } from "../src/index.js";
import type { MemorySnapshot } from "../src/types.js";

const tempDirs: string[] = [];
const NOW = new Date("2026-11-27T12:00:00.000Z");

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function memoryFile(contents: string): { filePath: string; contents: string } {
  const dir = mkdtempSync(join(tmpdir(), "memory-corrupt-round33-"));
  tempDirs.push(dir);
  const filePath = join(dir, "memory.json");
  writeFileSync(filePath, contents, "utf8");
  return { filePath, contents };
}

function snapshotFor(writer: number): MemorySnapshot {
  const store = new MemoryStore({ now: () => NOW, dedupeSimilarityThreshold: 1.01 });
  const padding = "x".repeat(256);
  for (let item = 0; item < 48; item++) {
    store.add({
      subject: `writer-${writer}`,
      category: "fact",
      key: `writer_${writer}_item_${item}`,
      value: `Complete snapshot from writer ${writer}, item ${item}: ${padding}`,
      source: "owner_explicit",
      now: NOW,
    });
  }
  return {
    version: 1,
    savedAt: new Date(NOW.getTime() + writer * 1000).toISOString(),
    facts: store.listAll(true, NOW),
  };
}

describe("corrupt JSON memory snapshot errors and recovery", () => {
  it("reports invalid JSON in plain English and preserves the original file for recovery", () => {
    const { filePath, contents } = memoryFile('{"version":1,"facts":[\n');
    expect(() => new MemoryStore({ backend: new JsonFileMemoryBackend(filePath) })).toThrow(
      `Memory file "${filePath}" is not valid JSON. Preserve a copy before restoring or repairing it.`,
    );
    expect(readFileSync(filePath, "utf8")).toBe(contents);
  });

  it("distinguishes valid JSON with an unsupported snapshot shape", () => {
    const { filePath, contents } = memoryFile('{"version":2,"entries":[]}\n');
    expect(() => new MemoryStore({ backend: new JsonFileMemoryBackend(filePath) })).toThrow(
      `Memory file "${filePath}" does not match snapshot version 1 (expected a facts array). Preserve a copy before restoring or repairing it.`,
    );
    expect(readFileSync(filePath, "utf8")).toBe(contents);
  });

  it("ignores an interrupted partial temp file and loads the last complete snapshot", () => {
    const { filePath } = memoryFile("");
    const original = new MemoryStore({ backend: new JsonFileMemoryBackend(filePath), now: () => NOW });
    const { fact } = original.add({ category: "preference", key: "tea", value: "Mint tea in the evening", now: NOW });
    const completeSnapshot = readFileSync(filePath, "utf8");
    writeFileSync(`${filePath}.tmp.interrupted`, '{"version":1,"facts":[', "utf8");

    const recovered = new MemoryStore({ backend: new JsonFileMemoryBackend(filePath), now: () => NOW });
    expect(recovered.get(fact.id)?.value).toBe("Mint tea in the evening");
    expect(readFileSync(filePath, "utf8")).toBe(completeSnapshot);
  });

  it("allows explicit backup restoration after a truncated main memory file", () => {
    const { filePath } = memoryFile("");
    const backend = new JsonFileMemoryBackend(filePath);
    const original = new MemoryStore({ backend, now: () => NOW });
    const { fact } = original.add({ category: "routine", key: "walk", value: "Walk after breakfast", now: NOW });
    const backupPath = `${filePath}.backup`;
    const backup = readFileSync(filePath, "utf8");
    writeFileSync(backupPath, backup, "utf8");

    const truncated = '{"version":1,"facts":[\n';
    writeFileSync(filePath, truncated, "utf8");
    expect(() => new MemoryStore({ backend: new JsonFileMemoryBackend(filePath) })).toThrow(/not valid JSON/);
    expect(readFileSync(filePath, "utf8")).toBe(truncated);

    // Recovery is explicit: keep the damaged file until the preserved copy is restored.
    writeFileSync(filePath, readFileSync(backupPath, "utf8"), "utf8");
    const recovered = new MemoryStore({ backend: new JsonFileMemoryBackend(filePath), now: () => NOW });
    expect(recovered.get(fact.id)?.value).toBe("Walk after breakfast");
  });
});

describe("concurrent memory persistence", () => {
  it("retains every fact from parallel async writes through one file-backed MemoryStore", async () => {
    const { filePath } = memoryFile("");
    const store = new MemoryStore({ backend: new JsonFileMemoryBackend(filePath), now: () => NOW, dedupeSimilarityThreshold: 1.01 });

    await Promise.all(Array.from({ length: 32 }, (_, index) => Promise.resolve().then(() => store.add({
      subject: "owner",
      category: "fact",
      key: `parallel_write_${index}`,
      value: `Distinct concurrent write ${index}`,
      now: NOW,
    }))));

    const reloaded = new MemoryStore({ backend: new JsonFileMemoryBackend(filePath), now: () => NOW });
    expect(reloaded.listAll(false, NOW)).toHaveLength(32);
    expect(new Set(reloaded.listAll(false, NOW).map(fact => fact.key))).toHaveProperty("size", 32);
    const onDisk = JSON.parse(readFileSync(filePath, "utf8")) as { facts: unknown[] };
    expect(onDisk.facts).toHaveLength(32);
  });

  it("keeps the target valid when worker threads write complete snapshots at the same time", async () => {
    const { filePath } = memoryFile("");
    const snapshots = Array.from({ length: 8 }, (_, writer) => snapshotFor(writer));
    const gateBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
    const gate = new Int32Array(gateBuffer);
    const workers = snapshots.map(snapshot => new Worker(new URL("./fixtures/memory-persistence-writer.worker.mjs", import.meta.url), {
      workerData: { filePath, snapshot, gate: gateBuffer, fixedNow: 1_700_000_000_000 },
    }));
    const ready = workers.map(async worker => {
      const [message] = await once(worker, "message");
      expect(message).toBe("ready");
    });
    const exited = Promise.all(workers.map(async worker => {
      const [code] = await once(worker, "exit");
      expect(code).toBe(0);
    }));
    // Attach the rejection handler before waiting for readiness, so early worker errors
    // cannot become unhandled while the remaining workers are at the start barrier.
    void exited.catch(() => undefined);

    try {
      await Promise.all(ready);
      Atomics.store(gate, 0, 1);
      Atomics.notify(gate, 0, workers.length);
      await exited;
    } finally {
      Atomics.store(gate, 0, 1);
      Atomics.notify(gate, 0, workers.length);
      await Promise.all(workers.map(worker => worker.terminate().catch(() => -1)));
    }

    const serialized = readFileSync(filePath, "utf8");
    const actual = JSON.parse(serialized) as MemorySnapshot;
    expect(actual.version).toBe(1);
    expect(actual.facts).toHaveLength(48);
    expect(snapshots.some(snapshot => `${JSON.stringify(snapshot, null, 2)}\n` === serialized)).toBe(true);
  }, 20_000);
});
