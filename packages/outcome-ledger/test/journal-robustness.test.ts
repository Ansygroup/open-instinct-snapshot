import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { JsonlOutcomeJournal, type JournalRow } from "../src/index.js";
const row = (n: number): JournalRow => ({ kind: "audit", entry: { kind: "fixture", atMs: n, actor: "fixture", details: {} } });

it("locks concurrent publication, rejects stale writers, and reopens cleanly", () => {
  const dir = mkdtempSync(join(tmpdir(), "writer-lock-"));
  try {
    const waiting = new JsonlOutcomeJournal(dir);
    let locked = false;
    const writer = new JsonlOutcomeJournal(dir, { fs: { writeFileSync: (fd, text, options) => {
      expect(() => waiting.append([row(2)])).toThrow(/lock is held/); locked = true;
      writeFileSync(fd, text, options);
    } } });
    writer.append([row(1)]);
    expect(locked).toBe(true);
    expect(() => waiting.append([row(2)])).toThrow(/Stale/);
    new JsonlOutcomeJournal(dir).append([row(2)]);
    expect([...writer.replay()]).toEqual([row(1), row(2)]);
    expect(readdirSync(dir)).not.toContain(".journal-writer");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it.each(["partial last line", "duplicate segment", "out of order"])("rejects %s without silently dropping data", damage => {
  const dir = mkdtempSync(join(tmpdir(), "damaged-log-"));
  try {
    const journal = new JsonlOutcomeJournal(dir); journal.append([row(1)]); journal.append([row(2)]);
    const first = join(dir, "000000000001.jsonl"), last = join(dir, "000000000002.jsonl");
    const a = readFileSync(first, "utf8"), b = readFileSync(last, "utf8");
    if (damage === "partial last line") writeFileSync(last, b.slice(0, -5));
    else if (damage === "duplicate segment") writeFileSync(join(dir, "000000000003.jsonl"), b);
    else { writeFileSync(first, b); writeFileSync(last, a); }
    expect(() => Array.from(journal.replay({ full: true }))).toThrow(damage === "partial last line" ? /Incomplete/ : /out of order or duplicated/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("simulates ENOSPC after a partial staging write without publishing it", () => {
  const dir = mkdtempSync(join(tmpdir(), "disk-full-"));
  try {
    const healthy = new JsonlOutcomeJournal(dir); healthy.append([row(1)]);
    const bad = new JsonlOutcomeJournal(dir, { fs: { writeFileSync: (fd, data) => {
      writeFileSync(fd, String(data).slice(0, 8)); throw Object.assign(new Error("simulated full disk"), { code: "ENOSPC" });
    } } });
    expect(() => bad.append([row(2)])).toThrow(/full disk/);
    expect(() => bad.append([row(2)])).toThrow(/uncertain write/);
    expect(readdirSync(dir).some(name => name.startsWith(".pending") || name === ".journal-writer")).toBe(false);
    const recovered = new JsonlOutcomeJournal(dir);
    expect([...recovered.replay()]).toEqual([row(1)]);
    recovered.append([row(2)]);
    expect([...recovered.replay()]).toEqual([row(1), row(2)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
