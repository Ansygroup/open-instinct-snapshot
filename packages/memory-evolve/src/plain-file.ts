// Copyright (c) the project owner
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { MemoryFact, MemoryPersistenceBackend, MemoryQuery, MemorySnapshot, ScoredMemoryFact } from "./types.js";
import { MemoryStore } from "./store.js";

const HEADER = "# Open Instinct memory export v1";
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_FACTS = 10_000;
const FACT_FIELDS = new Set(["id", "subject", "category", "key", "normalizedKey", "value", "normalizedValue", "confidence", "source", "status", "lockedByCorrection", "halfLifeDays", "highImpact", "lastVerifiedAt", "needsReverify", "provenance", "history", "createdAt", "updatedAt", "lastAccessedAt", "accessCount", "tags", "supersedesIds", "supersededById"]);
const CATEGORIES = new Set(["preference", "profile", "relationship", "routine", "constraint", "fact"]);
const SOURCES = new Set(["user_correction", "owner_explicit", "tool_observation", "conversation_inferred"]);
const STATUSES = new Set(["active", "superseded", "archived"]);
const ACTIONS = new Set(["created", "reinforced", "decayed", "archived", "merged_into", "merged_from", "superseded_by_correction", "corrected_previous", "reverified"]);
const DIGEST_LINE = /^<!-- oi-memory-digest:sha256:([a-f0-9]{64}) -->\n?$/;
const RECORD_LINE = /^<!-- oi-memory-record:([A-Za-z0-9_-]+) -->$/;

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function string(value: unknown, label: string, max = 16_000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(`Invalid ${label}`);
  return value;
}
function optionalString(value: unknown, label: string, max = 16_000): string | undefined {
  return value === undefined ? undefined : string(value, label, max);
}
function finite(value: unknown, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new TypeError(`Invalid ${label}`);
  return value;
}
function iso(value: unknown, label: string): string {
  const result = string(value, label, 100);
  if (!Number.isFinite(Date.parse(result))) throw new TypeError(`Invalid ${label}`);
  return result;
}
function strings(value: unknown, label: string, maxItems = 1_000): string[] {
  if (!Array.isArray(value) || value.length > maxItems) throw new TypeError(`Invalid ${label}`);
  return value.map(item => string(item, label, 2_000));
}
function provenance(value: unknown, label: string) {
  const row = object(value, label);
  for (const key of Object.keys(row)) if (!["conversationId", "excerpt", "timestamp", "speaker"].includes(key)) throw new TypeError(`Unknown ${label} field`);
  return {
    ...(row.conversationId === undefined ? {} : { conversationId: string(row.conversationId, `${label} conversationId`, 300) }),
    ...(row.excerpt === undefined ? {} : { excerpt: string(row.excerpt, `${label} excerpt`, 200) }),
    timestamp: iso(row.timestamp, `${label} timestamp`),
    speaker: string(row.speaker, `${label} speaker`, 200),
  };
}
function validateFact(value: unknown): MemoryFact {
  const row = object(value, "memory fact");
  for (const key of Object.keys(row)) if (!FACT_FIELDS.has(key)) throw new TypeError(`Unknown memory fact field '${key}'`);
  const category = string(row.category, "fact category", 32);
  const source = string(row.source, "fact source", 32);
  const status = string(row.status, "fact status", 32);
  if (!CATEGORIES.has(category) || !SOURCES.has(source) || !STATUSES.has(status)) throw new TypeError("Invalid memory fact category, source, or status");
  if (typeof row.lockedByCorrection !== "boolean" || typeof row.highImpact !== "boolean" || typeof row.needsReverify !== "boolean") throw new TypeError("Invalid memory fact flags");
  const historyInput = row.history;
  if (!Array.isArray(historyInput) || historyInput.length > 10_000) throw new TypeError("Invalid memory fact history");
  const history = historyInput.map((item, index) => {
    const event = object(item, `fact history ${index + 1}`);
    for (const key of Object.keys(event)) if (!["at", "action", "confidenceBefore", "confidenceAfter", "source", "provenance", "relatedFactIds", "note"].includes(key)) throw new TypeError("Unknown memory history field");
    const action = string(event.action, "history action", 40);
    const eventSource = string(event.source, "history source", 32);
    if (!ACTIONS.has(action) || !SOURCES.has(eventSource)) throw new TypeError("Invalid memory history action or source");
    const confidenceAfter = finite(event.confidenceAfter, "history confidenceAfter", 0, 1);
    const confidenceBefore = event.confidenceBefore === undefined ? undefined : finite(event.confidenceBefore, "history confidenceBefore", 0, 1);
    const relatedFactIds = event.relatedFactIds === undefined ? undefined : strings(event.relatedFactIds, "related fact IDs");
    return {
      at: iso(event.at, "history timestamp"), action: action as MemoryFact["history"][number]["action"],
      ...(confidenceBefore === undefined ? {} : { confidenceBefore }), confidenceAfter,
      source: eventSource as MemoryFact["source"],
      ...(event.provenance === undefined ? {} : { provenance: provenance(event.provenance, "history provenance") }),
      ...(relatedFactIds === undefined ? {} : { relatedFactIds }),
      ...(event.note === undefined ? {} : { note: string(event.note, "history note", 2_000) }),
    };
  });
  const result: MemoryFact = {
    id: string(row.id, "fact ID", 200), subject: string(row.subject, "fact subject", 300), category: category as MemoryFact["category"],
    key: string(row.key, "fact key", 500), normalizedKey: string(row.normalizedKey, "normalized fact key", 500),
    value: string(row.value, "fact value", 16_000), normalizedValue: string(row.normalizedValue, "normalized fact value", 16_000),
    confidence: finite(row.confidence, "fact confidence", 0, 1), source: source as MemoryFact["source"], status: status as MemoryFact["status"],
    lockedByCorrection: row.lockedByCorrection, halfLifeDays: finite(row.halfLifeDays, "halfLifeDays", 0, 100_000),
    highImpact: row.highImpact, lastVerifiedAt: iso(row.lastVerifiedAt, "lastVerifiedAt"), needsReverify: row.needsReverify,
    provenance: provenance(row.provenance, "fact provenance"), history,
    createdAt: iso(row.createdAt, "createdAt"), updatedAt: iso(row.updatedAt, "updatedAt"), lastAccessedAt: iso(row.lastAccessedAt, "lastAccessedAt"),
    accessCount: finite(row.accessCount, "accessCount", 0, Number.MAX_SAFE_INTEGER), tags: strings(row.tags, "fact tags"), supersedesIds: strings(row.supersedesIds, "superseded fact IDs"),
    ...(row.supersededById === undefined ? {} : { supersededById: string(row.supersededById, "supersededById", 200) }),
  };
  if (!Number.isSafeInteger(result.accessCount)) throw new TypeError("Invalid memory accessCount");
  return result;
}
function canonical(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Non-finite number in memory export");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const row = object(value, "canonical memory data");
  return `{${Object.keys(row).sort().map(key => `${JSON.stringify(key)}:${canonical(row[key])}`).join(",")}}`;
}
function sha256(text: string): string { return createHash("sha256").update(text, "utf8").digest("hex"); }
function escapeMarkdown(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r\n?/g, "\n")
    .split("\n").map(line => line.replace(/([\\`*_{}\[\]()#+.!|~-])/g, "\\$1")).join("<br>");
}
function displayFact(fact: MemoryFact): string[] {
  const citation = `${fact.provenance.speaker} · ${fact.provenance.timestamp}${fact.provenance.excerpt ? ` · ${fact.provenance.excerpt}` : ""}`;
  return [`## ${escapeMarkdown(fact.category)} — ${escapeMarkdown(fact.key)} (${fact.status})`,
    `- ID: \`${escapeMarkdown(fact.id)}\``, `- Subject: ${escapeMarkdown(fact.subject)}`, `- Value: ${escapeMarkdown(fact.value)}`,
    `- Source: ${fact.source} · confidence ${fact.confidence.toFixed(6)}`, `- Provenance: ${escapeMarkdown(citation)}`];
}
function buildPrefix(savedAt: string, facts: readonly MemoryFact[]): { prefix: string; records: readonly string[] } {
  const records = facts.map(fact => Buffer.from(canonical(fact), "utf8").toString("base64url"));
  const lines = [HEADER, `Saved at: ${savedAt}`];
  for (let index = 0; index < facts.length; index++) {
    lines.push("", ...displayFact(facts[index]!), `<!-- oi-memory-record:${records[index]} -->`);
  }
  return { prefix: `${lines.join("\n")}\n`, records };
}

/** Deterministic human-readable Markdown plus canonical, integrity-checked fact records. */
export function serializePlainMemory(snapshot: MemorySnapshot): string {
  if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.facts) || snapshot.facts.length > MAX_FACTS) throw new TypeError("Invalid memory snapshot");
  const savedAt = iso(snapshot.savedAt, "memory snapshot savedAt");
  const facts = snapshot.facts.map(validateFact).sort((a, b) => a.id.localeCompare(b.id));
  if (new Set(facts.map(fact => fact.id)).size !== facts.length) throw new TypeError("Duplicate memory fact ID");
  const { prefix } = buildPrefix(savedAt, facts);
  const contents = `${prefix}<!-- oi-memory-digest:sha256:${sha256(prefix)} -->\n`;
  if (Buffer.byteLength(contents, "utf8") > MAX_FILE_BYTES) throw new RangeError("Plain memory export exceeds 16 MiB");
  return contents;
}

/** Validate the digest and canonical Markdown rendering before returning a defensive snapshot. */
export function parsePlainMemory(contents: string): MemorySnapshot {
  if (typeof contents !== "string" || Buffer.byteLength(contents, "utf8") > MAX_FILE_BYTES) throw new RangeError("Invalid or oversized plain memory file");
  const footerAt = contents.lastIndexOf("<!-- oi-memory-digest:");
  if (footerAt < 0) throw new Error("Missing plain memory checksum");
  const prefix = contents.slice(0, footerAt);
  const footer = contents.slice(footerAt);
  const match = DIGEST_LINE.exec(footer);
  if (!match || sha256(prefix) !== match[1]) throw new Error("Plain memory checksum mismatch");
  const lines = prefix.split("\n");
  if (lines[0] !== HEADER || !lines[1]?.startsWith("Saved at: ")) throw new Error("Invalid plain memory file header");
  const savedAt = iso(lines[1].slice("Saved at: ".length), "memory savedAt");
  const tokens: string[] = [];
  for (const line of lines.slice(2)) {
    if (!line.includes("<!-- oi-memory-record:")) continue;
    const record = RECORD_LINE.exec(line);
    if (!record) throw new Error("Malformed plain memory record");
    tokens.push(record[1]!);
  }
  if (tokens.length > MAX_FACTS) throw new RangeError("Plain memory file contains too many facts");
  const facts = tokens.map(token => {
    const bytes = Buffer.from(token, "base64url");
    if (bytes.toString("base64url") !== token) throw new Error("Invalid plain memory record encoding");
    const json = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const fact = validateFact(JSON.parse(json));
    if (canonical(fact) !== json) throw new Error("Non-canonical plain memory record");
    return fact;
  });
  if (new Set(facts.map(fact => fact.id)).size !== facts.length) throw new Error("Duplicate memory fact ID");
  for (let i = 1; i < facts.length; i++) if (facts[i - 1]!.id.localeCompare(facts[i]!.id) > 0) throw new Error("Plain memory facts are not in canonical order");
  const snapshot: MemorySnapshot = { version: 1, savedAt, facts };
  if (buildPrefix(savedAt, facts).prefix !== prefix) throw new Error("Plain memory display does not match its fact records");
  return snapshot;
}

export interface PlainMemoryExportResult { readonly factCount: number; readonly sha256: string; readonly savedAt: string }
/** Atomically export all facts to a UTF-8 Markdown file with owner-only mode (0600). */
export function exportPlainMemoryFile(filePath: string, store: MemoryStore, options: { now?: Date } = {}): PlainMemoryExportResult {
  if (typeof filePath !== "string" || !filePath.trim()) throw new TypeError("Invalid plain memory file path");
  const now = options.now ?? new Date();
  const snapshot: MemorySnapshot = { version: 1, savedAt: now.toISOString(), facts: store.listAll(true, now) };
  const contents = serializePlainMemory(snapshot);
  const digest = sha256(contents.slice(0, contents.lastIndexOf("<!-- oi-memory-digest:")));
  const parent = dirname(filePath);
  mkdirSync(parent, { recursive: true });
  const temporary = `${filePath}.tmp.${process.pid}.${randomUUID()}`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    writeSync(fd, contents, 0, "utf8");
    fsyncSync(fd);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  } finally { closeSync(fd); }
  try { renameSync(temporary, filePath); }
  catch (error) { rmSync(temporary, { force: true }); throw error; }
  return Object.freeze({ factCount: snapshot.facts.length, sha256: `sha256:${digest}`, savedAt: snapshot.savedAt });
}

/** Open only a regular file and refuse symbolic-link input. */
export function loadPlainMemoryFile(filePath: string): MemorySnapshot {
  const fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) throw new Error("Invalid or oversized plain memory file");
    const bytes = readFileSync(fd);
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error("Oversized plain memory file");
    return parsePlainMemory(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally { closeSync(fd); }
}

export type PlainMemoryRecallOptions = Omit<MemoryQuery, "text" | "touch" | "now"> & { readonly now?: Date };
/** Read-only deterministic recall from an exported text string; defaults its clock to Saved at. */
export function recallPlainMemory(contents: string, query: string, options: PlainMemoryRecallOptions = {}): ScoredMemoryFact[] {
  const snapshot = parsePlainMemory(contents);
  const now = options.now ?? new Date(snapshot.savedAt);
  const backend: MemoryPersistenceBackend = { load: () => structuredClone(snapshot), save: () => {} };
  const store = new MemoryStore({ backend, now: () => now });
  return store.query({ ...options, text: query, touch: false, now });
}
export function recallPlainMemoryFile(filePath: string, query: string, options: PlainMemoryRecallOptions = {}): ScoredMemoryFact[] {
  return recallPlainMemory(serializePlainMemory(loadPlainMemoryFile(filePath)), query, options);
}
