import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { exportPlainMemoryFile, loadPlainMemoryFile, MemoryStore, parsePlainMemory, recallPlainMemoryFile, serializePlainMemory } from "../src/index.js";

const now = new Date("2026-11-27T10:00:00.000Z");
const dirs: string[] = [];
function tempPath() {
  const dir = mkdtempSync(join(tmpdir(), "oi-memory-plain-"));
  dirs.push(dir);
  return { dir, file: join(dir, "memory.md") };
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("exports a canonical human-readable Markdown file and parses the exact full snapshot", () => {
  const store = new MemoryStore({ now: () => now });
  store.add({ category: "preference", key: "seat", value: "Prefers window seats", source: "owner_explicit", provenance: { speaker: "owner", excerpt: "Window, please." }, now });
  store.add({ category: "constraint", key: "allergy", value: "Avoid peanuts", source: "user_correction", now });
  const facts = store.listAll(true, now);
  const snapshot = { version: 1 as const, savedAt: now.toISOString(), facts };
  const serialized = serializePlainMemory(snapshot);
  expect(serialized).toContain("# Open Instinct memory export v1");
  expect(serialized).toContain("Prefers window seats");
  expect(serialized).toBe(serializePlainMemory(snapshot));
  const parsed = parsePlainMemory(serialized);
  expect(parsed).toEqual({ ...snapshot, facts: [...facts].sort((a, b) => a.id.localeCompare(b.id)) });
});

it("exports an atomic owner-only file and recalls deterministically without touching access state", () => {
  const { file } = tempPath();
  const store = new MemoryStore({ now: () => now });
  store.add({ category: "preference", key: "drink", value: "Likes mint tea", source: "owner_explicit", now });
  store.add({ category: "routine", key: "morning", value: "Reads local notes", source: "conversation_inferred", now });
  const result = exportPlainMemoryFile(file, store, { now });
  expect(result).toMatchObject({ factCount: 2, sha256: expect.stringMatching(/^sha256:[a-f0-9]{64}$/) });
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(readFileSync(file, "utf8")).toContain("Likes mint tea");
  expect(loadPlainMemoryFile(file).facts).toHaveLength(2);
  const before = store.listAll(true, now).map(fact => fact.accessCount);
  const first = recallPlainMemoryFile(file, "mint tea", { now });
  const second = recallPlainMemoryFile(file, "mint tea", { now });
  expect(first.map(row => row.fact.value)).toEqual(["Likes mint tea"]);
  expect(second).toEqual(first);
  expect(store.listAll(true, now).map(fact => fact.accessCount)).toEqual(before);
});

it("rejects checksum edits, malformed record payloads and symlinked input files", () => {
  const { dir, file } = tempPath();
  const store = new MemoryStore({ now: () => now });
  store.add({ category: "fact", key: "favorite", value: "Local fixture", now });
  exportPlainMemoryFile(file, store, { now });
  const text = readFileSync(file, "utf8");
  expect(() => parsePlainMemory(text.replace("Local fixture", "Changed fixture"))).toThrow(/checksum/);
  expect(() => parsePlainMemory("# Open Instinct memory export v1\n" + "<!-- oi-memory-record:%%% -->\n")).toThrow();
  const link = join(dir, "memory-link.md");
  symlinkSync(file, link);
  expect(() => loadPlainMemoryFile(link)).toThrow();
});
