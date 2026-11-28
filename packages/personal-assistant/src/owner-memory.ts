// Copyright (c) the project owner
import { canonicalTokenSet, normalizeKey, normalizeText } from "@open-instinct/memory-evolve";
import type { OwnerMemoryAddPlan, OwnerMemoryDraft, OwnerMemoryEntry, OwnerMemoryKind, OwnerMemoryMatch, OwnerMemoryQueryOptions, OwnerMemorySource } from "./types.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const MAX_TIMESTAMP = 8_640_000_000_000_000;
const DAY_MS = 86_400_000;
const KINDS = new Set<OwnerMemoryKind>(["fact", "preference", "commitment"]);
const SOURCES = new Set<OwnerMemorySource>(["user_correction", "owner_explicit", "tool_observation", "conversation_inferred", "standing_instruction", "fake_fixture"]);
const SOURCE_WEIGHT: Readonly<Record<OwnerMemorySource, number>> = Object.freeze({
  user_correction: 500,
  standing_instruction: 450,
  owner_explicit: 400,
  tool_observation: 250,
  fake_fixture: 150,
  conversation_inferred: 100,
});
const KIND_WEIGHT: Readonly<Record<OwnerMemoryKind, number>> = Object.freeze({ preference: 250, commitment: 200, fact: 100 });

type EntryPredicate = (entry: OwnerMemoryEntry) => boolean;

function validTimestamp(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_TIMESTAMP) throw new TypeError(`Invalid ${label}`);
  return value;
}
function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function freezeEntry(entry: OwnerMemoryEntry): OwnerMemoryEntry {
  return Object.freeze({
    ...structuredClone(entry),
    provenance: Object.freeze({ ...entry.provenance }),
    supersedesIds: Object.freeze([...entry.supersedesIds]),
  });
}
function compareText(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }

/** Local deterministic memory projection. The journal in PersonalAssistant is its persistence layer. */
export class OwnerMemoryStore {
  readonly #entries = new Map<string, OwnerMemoryEntry>();

  planAdd(input: OwnerMemoryDraft): OwnerMemoryAddPlan {
    const id = cleanText(input.id, "owner-memory ID", 96);
    if (!ID.test(id)) throw new TypeError("Invalid owner-memory ID");
    if (this.#entries.has(id)) throw new Error("Owner-memory ID already exists");
    if (!KINDS.has(input.kind)) throw new TypeError("Invalid owner-memory kind");
    const key = cleanText(input.key, "owner-memory key", 200);
    const normalizedKey = normalizeKey(key);
    if (!normalizedKey) throw new TypeError("Owner-memory key must contain searchable text");
    const value = cleanText(input.value, "owner-memory value", 4_000);
    const normalizedValue = normalizeText(value);
    if (!normalizedValue) throw new TypeError("Owner-memory value must contain searchable text");
    const source = input.provenance?.source;
    if (typeof source !== "string" || !SOURCES.has(source as OwnerMemorySource)) throw new TypeError("Invalid owner-memory provenance source");
    const recordedAtMs = validTimestamp(input.provenance.recordedAtMs, "owner-memory provenance date");
    const confidence = input.confidence ?? 0.9;
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new TypeError("Owner-memory confidence must be in [0, 1]");
    const dueAtMs = input.dueAtMs === undefined ? undefined : validTimestamp(input.dueAtMs, "owner-memory due date");
    if (dueAtMs !== undefined && input.kind !== "commitment") throw new TypeError("Only owner-memory commitments may have a due date");
    const expiresAtMs = input.expiresAtMs === undefined ? undefined : validTimestamp(input.expiresAtMs, "owner-memory expiry");
    if (expiresAtMs !== undefined && expiresAtMs <= recordedAtMs) throw new TypeError("Owner-memory expiry must be after its provenance date");
    const reference = input.provenance.reference === undefined ? undefined : cleanText(input.provenance.reference, "owner-memory provenance reference", 200);
    const standingInstructionId = input.standingInstructionId === undefined ? undefined : cleanText(input.standingInstructionId, "standing-instruction link", 96);
    if (standingInstructionId !== undefined && !ID.test(standingInstructionId)) throw new TypeError("Invalid standing-instruction link");

    const active = [...this.#entries.values()].filter(entry =>
      entry.status === "active" && (entry.expiresAtMs === undefined || recordedAtMs < entry.expiresAtMs) &&
      entry.kind === input.kind && entry.normalizedKey === normalizedKey,
    );
    const duplicate = active.find(entry => entry.normalizedValue === normalizedValue && entry.dueAtMs === dueAtMs);
    if (duplicate) return Object.freeze({ duplicate: freezeEntry(duplicate), supersededIds: Object.freeze([]) });

    const supersededIds = active.map(entry => entry.id).sort(compareText);
    const entry: OwnerMemoryEntry = Object.freeze({
      id, kind: input.kind, key, normalizedKey, value, normalizedValue,
      provenance: Object.freeze({ source: source as OwnerMemorySource, recordedAtMs, date: new Date(recordedAtMs).toISOString(), ...(reference === undefined ? {} : { reference }) }),
      confidence, status: "active", supersedesIds: Object.freeze(supersededIds),
      ...(dueAtMs === undefined ? {} : { dueAtMs }),
      ...(expiresAtMs === undefined ? {} : { expiresAtMs }),
      ...(standingInstructionId === undefined ? {} : { standingInstructionId }),
    });
    return Object.freeze({ entry, supersededIds: Object.freeze(supersededIds) });
  }

  applyAdded(entryInput: OwnerMemoryEntry): OwnerMemoryEntry {
    if (this.#entries.has(entryInput.id)) throw new Error("Owner-memory entry already applied");
    const entry = freezeEntry(entryInput);
    for (const id of entry.supersedesIds) {
      const old = this.#entries.get(id);
      if (old?.status === "active") {
        this.#entries.set(id, Object.freeze({ ...old, status: "superseded", supersededAtMs: entry.provenance.recordedAtMs, supersededById: entry.id }));
      }
    }
    this.#entries.set(entry.id, entry);
    return freezeEntry(entry);
  }

  revoke(id: string, atMs: number): boolean {
    const entry = this.#entries.get(id);
    if (!entry || entry.status !== "active") return false;
    this.#entries.set(id, Object.freeze({ ...entry, status: "revoked", revokedAtMs: validTimestamp(atMs, "owner-memory revocation time") }));
    return true;
  }

  get(id: string): OwnerMemoryEntry | undefined {
    const entry = this.#entries.get(id);
    return entry ? freezeEntry(entry) : undefined;
  }

  list(): readonly OwnerMemoryEntry[] {
    return Object.freeze([...this.#entries.values()]
      .sort((a, b) => a.provenance.recordedAtMs - b.provenance.recordedAtMs || compareText(a.id, b.id))
      .map(freezeEntry));
  }

  retrieve(queryInput: string, options: OwnerMemoryQueryOptions = {}, includeEntry: EntryPredicate = () => true): readonly OwnerMemoryMatch[] {
    const query = cleanText(queryInput, "owner-memory query", 1_000);
    const atMs = validTimestamp(options.atMs ?? 0, "owner-memory retrieval time");
    const limit = options.limit ?? 10;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError("Owner-memory retrieval limit must be from 1 through 100");
    const minScore = options.minScore ?? 0;
    if (!Number.isSafeInteger(minScore) || minScore < 0) throw new TypeError("Owner-memory minimum score must be a nonnegative integer");
    if (options.includeSuperseded !== undefined && typeof options.includeSuperseded !== "boolean") throw new TypeError("Owner-memory includeSuperseded must be a boolean");
    const queryTokens = [...canonicalTokenSet(query)].sort(compareText);
    const normalizedQuery = normalizeKey(query);
    const matches: OwnerMemoryMatch[] = [];
    for (const entry of this.#entries.values()) {
      if (entry.status === "revoked" || (entry.status === "superseded" && !options.includeSuperseded) ||
          (entry.expiresAtMs !== undefined && atMs >= entry.expiresAtMs) || !includeEntry(entry)) continue;
      const entryTokens = canonicalTokenSet(`${entry.key} ${entry.value}`);
      const matchedTerms = queryTokens.filter(token => entryTokens.has(token));
      const ageDays = Math.floor(Math.max(0, atMs - entry.provenance.recordedAtMs) / DAY_MS);
      const recencyScore = Math.max(0, 365 - Math.min(365, ageDays));
      const coverageScore = queryTokens.length > 0 && matchedTerms.length === queryTokens.length ? 500 : 0;
      const exactKeyScore = normalizedQuery === entry.normalizedKey ? 2_500 : 0;
      const score = matchedTerms.length * 1_000 + coverageScore + exactKeyScore + Math.round(entry.confidence * 1_000) +
        SOURCE_WEIGHT[entry.provenance.source] + KIND_WEIGHT[entry.kind] + recencyScore;
      if (score < minScore) continue;
      matches.push(Object.freeze({ entry: freezeEntry(entry), score, matchedTerms: Object.freeze(matchedTerms) }));
    }
    return Object.freeze(matches
      .sort((a, b) => b.score - a.score || b.entry.provenance.recordedAtMs - a.entry.provenance.recordedAtMs || compareText(a.entry.id, b.entry.id))
      .slice(0, limit));
  }
}
