// Copyright (c) the project owner

import { randomUUID } from "node:crypto";
import {
  canonicalTokenSet,
  hasPolarityConflict,
  normalizeKey,
  normalizeText,
  tokenSimilarity,
} from "./arabic.js";
import type {
  AddFactInput,
  AddFactResult,
  ConversationTurn,
  CorrectFactInput,
  CorrectFactResult,
  DecayOptions,
  DecayReport,
  FactExplanation,
  FactProvenance,
  LearnOptions,
  LearnReport,
  MemoryCategory,
  MemoryExtractor,
  MemoryFact,
  MemoryPersistenceBackend,
  MemoryQuery,
  MemorySource,
  MergeOptions,
  MergeReport,
  ProvenanceInput,
  ScoredMemoryFact,
} from "./types.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const MAX_EXCERPT_CHARS = 200;

export const DEFAULT_SOURCE_CONFIDENCE: Readonly<Record<MemorySource, number>> = {
  user_correction: 1.0,
  owner_explicit: 0.9,
  tool_observation: 0.78,
  conversation_inferred: 0.65,
};

export const SOURCE_AUTHORITY_RANK: Readonly<Record<MemorySource, number>> = {
  user_correction: 4,
  owner_explicit: 3,
  tool_observation: 2,
  conversation_inferred: 1,
};

export const DEFAULT_HALF_LIFE_DAYS: Readonly<Record<MemoryCategory, number>> = {
  constraint: 365,
  profile: 365,
  relationship: 365,
  preference: 120,
  routine: 60,
  fact: 45,
};

/**
 * Bilingual cues identifying high-impact facts (addresses, allergies/medical constraints,
 * bank/account details, money/spending limits) that require periodic re-verification.
 */
const HIGH_IMPACT_TOKENS = new Set([
  // English
  "address",
  "street",
  "apartment",
  "home_address",
  "office_address",
  "allergy",
  "allergic",
  "allergies",
  "medical",
  "medication",
  "blood",
  "account",
  "iban",
  "bank",
  "routing",
  "wallet",
  "limit",
  "budget",
  "cap",
  "spend",
  "money",
  "salary",
  // Arabic (normalized form: bare alef, bare yaa, teh marbuta -> ه)
  "عنوان",
  "شارع",
  "شقه",
  "منزل",
  "حساسيه",
  "دواء",
  "طبي",
  "فصيله",
  "حساب",
  "بنك",
  "ايبان",
  "محفظه",
  "حد",
  "سقف",
  "ميزانيه",
  "مصاريف",
  "فلوس",
  "انفاق",
]);

export function clipExcerpt(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  if (flat.length <= MAX_EXCERPT_CHARS) return flat;
  return flat.slice(0, MAX_EXCERPT_CHARS - 1) + "…";
}

// Keep the category argument for callers; the check uses only key, value and tags.
export function detectHighImpact(
  _category: MemoryCategory,
  key: string,
  value: string,
  tags: readonly string[] = [],
): boolean {
  const combined = `${key.replace(/_/g, " ")} ${value} ${tags.join(" ")}`;
  const tokens = canonicalTokenSet(combined);
  for (const tok of tokens) {
    if (HIGH_IMPACT_TOKENS.has(tok)) return true;
  }
  return false;
}

function buildProvenance(
  input: ProvenanceInput | undefined,
  fallbackSpeaker: string,
  now: Date,
  fallbackExcerpt?: string,
): FactProvenance {
  const excerpt = clipExcerpt(input?.excerpt ?? fallbackExcerpt);
  return {
    ...(input?.conversationId ? { conversationId: input.conversationId } : {}),
    ...(excerpt ? { excerpt } : {}),
    timestamp: input?.timestamp ?? now.toISOString(),
    speaker: input?.speaker?.trim() || fallbackSpeaker,
  };
}

function cloneFact(f: MemoryFact): MemoryFact {
  return {
    ...f,
    provenance: { ...f.provenance },
    history: f.history.map((h) => ({
      ...h,
      ...(h.provenance ? { provenance: { ...h.provenance } } : {}),
      ...(h.relatedFactIds ? { relatedFactIds: [...h.relatedFactIds] } : {}),
    })),
    tags: [...f.tags],
    supersedesIds: [...f.supersedesIds],
  };
}

export interface MemoryStoreOptions {
  backend?: MemoryPersistenceBackend;
  now?: () => Date;
  /** Similarity threshold [0, 1] used during `add()` to treat a statement as reinforcing an existing fact. Default: 0.88. */
  dedupeSimilarityThreshold?: number;
  /** Confidence boost formula parameter when a duplicate fact is observed again. Default: 0.25. */
  reinforcementRate?: number;
  /** Access count half-life stretch factor: effectiveHalfLife = halfLifeDays * (1 + accessStretch * ln(1 + accessCount)). Default: 0.35. */
  accessStretchFactor?: number;
  /** Default confidence threshold below which `decay()` archives facts. Default: 0.15. */
  archiveBelowConfidence?: number;
  /** Age threshold in days after which high-impact facts get `needsReverify: true`. Default: 90 days. */
  reverifyAfterDays?: number;
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, Number(value.toFixed(6))));
}

function uniqueStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeText(trimmed);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(trimmed);
    }
  }
  return out;
}

const ENGLISH_QUERY_STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "can", "did", "do", "does",
  "for", "from", "had", "has", "have", "how", "i", "in", "is", "it", "its", "me", "my", "of", "on", "or",
  "our", "so", "than", "that", "the", "their", "them", "then", "these", "they", "this", "to", "too", "was",
  "we", "were", "what", "when", "where", "which", "who", "why", "with", "you", "your",
]);

function compareToken(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Query-term coverage with exact matches assigned first and fuzzy matches capped one-to-one. */
function tokenCoverage(queryTokens: ReadonlySet<string>, fieldTokens: ReadonlySet<string>): number {
  if (queryTokens.size === 0 || fieldTokens.size === 0) return 0;
  const unmatchedQueries = new Set([...queryTokens].sort(compareToken));
  const availableFacts = new Set(fieldTokens);
  let matched = 0;

  for (const queryToken of [...unmatchedQueries]) {
    if (!availableFacts.has(queryToken)) continue;
    unmatchedQueries.delete(queryToken);
    availableFacts.delete(queryToken);
    matched += 1;
  }

  const fuzzyPairs: Array<{ query: string; fact: string }> = [];
  for (const query of unmatchedQueries) {
    if (query.length < 4) continue;
    for (const fact of availableFacts) {
      if (fact.length >= 4 && (fact.includes(query) || query.includes(fact))) fuzzyPairs.push({ query, fact });
    }
  }
  fuzzyPairs.sort((left, right) => compareToken(left.query, right.query) || compareToken(left.fact, right.fact));
  for (const pair of fuzzyPairs) {
    if (!unmatchedQueries.has(pair.query) || !availableFacts.has(pair.fact)) continue;
    unmatchedQueries.delete(pair.query);
    availableFacts.delete(pair.fact);
    matched += 0.75;
  }

  return matched / queryTokens.size;
}

/**
 * Compute decayed confidence at time `now` for a fact without mutating it.
 */
export function computeEffectiveConfidence(
  fact: MemoryFact,
  now: Date,
  accessStretchFactor = 0.35,
): number {
  if (fact.lockedByCorrection) {
    return 1.0;
  }
  const anchorMs = Date.parse(fact.lastAccessedAt || fact.updatedAt || fact.createdAt);
  if (!Number.isFinite(anchorMs)) {
    return clampConfidence(fact.confidence);
  }
  const elapsedDays = Math.max(0, (now.getTime() - anchorMs) / MS_PER_DAY);
  if (elapsedDays === 0 || fact.halfLifeDays <= 0) {
    return clampConfidence(fact.confidence);
  }
  const effectiveHalfLife =
    fact.halfLifeDays * (1 + accessStretchFactor * Math.log(1 + Math.max(0, fact.accessCount)));
  const factor = Math.pow(0.5, elapsedDays / effectiveHalfLife);
  return clampConfidence(fact.confidence * factor);
}

/**
 * Check whether a fact needs owner re-verification at `now`.
 */
export function computeNeedsReverify(
  fact: MemoryFact,
  now: Date,
  reverifyAfterDays = 90,
): boolean {
  if (fact.status !== "active" || !fact.highImpact) return false;
  if (fact.needsReverify) return true;
  const verifiedMs = Date.parse(fact.lastVerifiedAt || fact.createdAt);
  if (!Number.isFinite(verifiedMs)) return false;
  const ageDays = (now.getTime() - verifiedMs) / MS_PER_DAY;
  return ageDays >= reverifyAfterDays;
}

export class MemoryStore {
  private readonly backend?: MemoryPersistenceBackend;
  private readonly clock: () => Date;
  private readonly dedupeSimilarityThreshold: number;
  private readonly reinforcementRate: number;
  private readonly accessStretchFactor: number;
  private readonly defaultArchiveThreshold: number;
  private readonly reverifyAfterDays: number;
  private facts: Map<string, MemoryFact> = new Map();

  constructor(options: MemoryStoreOptions = {}) {
    this.backend = options.backend;
    this.clock = options.now ?? (() => new Date());
    this.dedupeSimilarityThreshold = options.dedupeSimilarityThreshold ?? 0.88;
    this.reinforcementRate = options.reinforcementRate ?? 0.25;
    this.accessStretchFactor = options.accessStretchFactor ?? 0.35;
    this.defaultArchiveThreshold = options.archiveBelowConfidence ?? 0.15;
    this.reverifyAfterDays = options.reverifyAfterDays ?? 90;

    const loaded = this.backend?.load();
    if (loaded) {
      for (const f of loaded.facts) {
        this.facts.set(f.id, cloneFact(f));
      }
    }
  }

  private persist(now: Date): void {
    if (!this.backend) return;
    this.backend.save({
      version: 1,
      savedAt: now.toISOString(),
      facts: Array.from(this.facts.values()).map(cloneFact),
    });
  }

  private withComputedFlags(fact: MemoryFact, now: Date): MemoryFact {
    const copy = cloneFact(fact);
    copy.needsReverify = computeNeedsReverify(copy, now, this.reverifyAfterDays);
    return copy;
  }

  /** Return a defensive copy of a fact by ID (with live `needsReverify` evaluated against the clock). */
  get(id: string, now?: Date): MemoryFact | undefined {
    const f = this.facts.get(id);
    return f ? this.withComputedFlags(f, now ?? this.clock()) : undefined;
  }

  /** Return defensive copies of all stored facts (including superseded/archived if requested). */
  listAll(includeInactive = true, now?: Date): MemoryFact[] {
    const ts = now ?? this.clock();
    const out: MemoryFact[] = [];
    for (const f of this.facts.values()) {
      if (!includeInactive && f.status !== "active") continue;
      out.push(this.withComputedFlags(f, ts));
    }
    return out;
  }

  /**
   * Mark a fact as freshly verified by the owner, clearing `needsReverify` and recording
   * a `reverified` event in its why-trace history.
   */
  markReverified(id: string, options: { provenance?: ProvenanceInput; now?: Date } = {}): MemoryFact | undefined {
    const fact = this.facts.get(id);
    if (!fact || fact.status !== "active") return undefined;
    const now = options.now ?? this.clock();
    const iso = now.toISOString();
    const prov = buildProvenance(options.provenance, fact.subject, now);

    const beforeConf = computeEffectiveConfidence(fact, now, this.accessStretchFactor);
    const afterConf = fact.lockedByCorrection ? 1.0 : Math.max(beforeConf, DEFAULT_SOURCE_CONFIDENCE.owner_explicit);

    fact.confidence = afterConf;
    fact.lastVerifiedAt = iso;
    fact.lastAccessedAt = iso;
    fact.updatedAt = iso;
    fact.needsReverify = false;
    fact.history.push({
      at: iso,
      action: "reverified",
      confidenceBefore: beforeConf,
      confidenceAfter: afterConf,
      source: "owner_explicit",
      provenance: prov,
      note: "Owner re-verified high-impact fact",
    });

    this.persist(now);
    return this.withComputedFlags(fact, now);
  }

  /**
   * Add a fact to the store, deduplicating against active facts in the same subject/category,
   * recording full why-trace provenance, and auto-detecting `highImpact` facts.
   */
  add(input: AddFactInput): AddFactResult {
    const now = input.now ?? this.clock();
    const subject = normalizeKey(input.subject ?? "owner") || "owner";
    const category: MemoryCategory = input.category ?? "fact";
    const source: MemorySource = input.source ?? "conversation_inferred";
    const normKey = normalizeKey(input.key);
    const normValue = normalizeText(input.value);

    if (!normKey) {
      throw new Error("Memory fact key must not be empty");
    }
    if (!normValue) {
      throw new Error("Memory fact value must not be empty");
    }

    if (source === "user_correction") {
      const corrected = this.correct({
        subject,
        category,
        key: input.key,
        newValue: input.value,
        highImpact: input.highImpact,
        provenance: input.provenance,
        tags: input.tags,
        now,
      });
      return { fact: corrected.fact, action: "created" };
    }

    const prov = buildProvenance(input.provenance, subject, now, input.value);
    const activeForSubject = Array.from(this.facts.values()).filter(
      (f) => f.status === "active" && f.subject === subject,
    );

    // 1. User correction precedence guard
    const lockedOnSameKey = activeForSubject.find(
      (f) => f.lockedByCorrection && f.normalizedKey === normKey,
    );
    if (lockedOnSameKey) {
      const sameMeaning =
        lockedOnSameKey.normalizedValue === normValue ||
        (!hasPolarityConflict(lockedOnSameKey.value, input.value) &&
          tokenSimilarity(lockedOnSameKey.value, input.value) >= this.dedupeSimilarityThreshold);

      if (!sameMeaning) {
        return {
          fact: this.withComputedFlags(lockedOnSameKey, now),
          action: "ignored_locked",
        };
      }
      const iso = now.toISOString();
      lockedOnSameKey.tags = uniqueStrings([...lockedOnSameKey.tags, ...(input.tags ?? [])]);
      if (input.highImpact) lockedOnSameKey.highImpact = true;
      lockedOnSameKey.updatedAt = iso;
      lockedOnSameKey.lastAccessedAt = iso;
      lockedOnSameKey.lastVerifiedAt = iso;
      lockedOnSameKey.needsReverify = false;
      lockedOnSameKey.history.push({
        at: iso,
        action: "reinforced",
        confidenceBefore: 1.0,
        confidenceAfter: 1.0,
        source,
        provenance: prov,
        note: "Confirmed locked correction",
      });
      this.persist(now);
      return {
        fact: this.withComputedFlags(lockedOnSameKey, now),
        action: "reinforced",
      };
    }

    // 2. Deduplication check
    const sameKeyThreshold = Math.min(0.72, this.dedupeSimilarityThreshold);
    const duplicate = activeForSubject.find((f) => {
      if (f.category !== category) return false;
      if (f.normalizedValue === normValue) return true;
      if (hasPolarityConflict(f.value, input.value)) return false;
      const sim = tokenSimilarity(f.value, input.value);
      if (f.normalizedKey === normKey && this.dedupeSimilarityThreshold <= 0.9 && sim >= sameKeyThreshold) {
        return true;
      }
      return sim >= this.dedupeSimilarityThreshold;
    });

    const incomingBaseConf = clampConfidence(
      input.confidence ?? DEFAULT_SOURCE_CONFIDENCE[source],
    );

    if (duplicate) {
      const iso = now.toISOString();
      const currentEff = computeEffectiveConfidence(duplicate, now, this.accessStretchFactor);
      const boosted = clampConfidence(
        1 - (1 - Math.max(currentEff, incomingBaseConf)) * (1 - this.reinforcementRate),
      );
      duplicate.confidence = boosted;
      if (SOURCE_AUTHORITY_RANK[source] > SOURCE_AUTHORITY_RANK[duplicate.source]) {
        duplicate.source = source;
        duplicate.value = input.value.trim();
        duplicate.normalizedValue = normValue;
      }
      duplicate.tags = uniqueStrings([...duplicate.tags, ...(input.tags ?? [])]);
      if (input.highImpact ?? detectHighImpact(category, input.key, input.value, duplicate.tags)) {
        duplicate.highImpact = true;
      }
      if (source === "owner_explicit") {
        duplicate.lastVerifiedAt = iso;
        duplicate.needsReverify = false;
      }
      duplicate.updatedAt = iso;
      duplicate.lastAccessedAt = iso;
      duplicate.accessCount += 1;
      duplicate.history.push({
        at: iso,
        action: "reinforced",
        confidenceBefore: currentEff,
        confidenceAfter: boosted,
        source,
        provenance: prov,
        note: `Reinforced from ${currentEff.toFixed(2)} to ${boosted.toFixed(2)}`,
      });
      this.persist(now);
      return {
        fact: this.withComputedFlags(duplicate, now),
        action: "reinforced",
      };
    }

    const iso = now.toISOString();
    const tags = uniqueStrings(input.tags ?? []);
    const highImpact =
      input.highImpact ?? detectHighImpact(category, input.key, input.value, tags);

    const created: MemoryFact = {
      id: `mem_${randomUUID()}`,
      subject,
      category,
      key: input.key.trim(),
      normalizedKey: normKey,
      value: input.value.trim(),
      normalizedValue: normValue,
      confidence: incomingBaseConf,
      source,
      status: "active",
      lockedByCorrection: false,
      halfLifeDays: input.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS[category],
      highImpact,
      lastVerifiedAt: iso,
      needsReverify: false,
      provenance: prov,
      history: [
        {
          at: iso,
          action: "created",
          confidenceAfter: incomingBaseConf,
          source,
          provenance: prov,
          note: `Created via ${source}`,
        },
      ],
      createdAt: iso,
      updatedAt: iso,
      lastAccessedAt: iso,
      accessCount: 0,
      tags,
      supersedesIds: [],
    };

    this.facts.set(created.id, created);
    this.persist(now);
    return {
      fact: this.withComputedFlags(created, now),
      action: "created",
    };
  }

  /**
   * Apply an authoritative user correction:
   * - Marks matching active facts as `superseded` and appends a `superseded_by_correction` event.
   * - Creates a fresh active fact with `source: "user_correction"`, `confidence: 1.0`,
   *   `lockedByCorrection: true`, and full why-trace provenance linking the superseded chain.
   */
  correct(input: CorrectFactInput): CorrectFactResult {
    const now = input.now ?? this.clock();
    const normValue = normalizeText(input.newValue);
    if (!normValue) {
      throw new Error("Correction newValue must not be empty");
    }

    let targetFact: MemoryFact | undefined;
    if (input.targetId) {
      targetFact = this.facts.get(input.targetId);
    }

    const subject = normalizeKey(input.subject ?? targetFact?.subject ?? "owner") || "owner";
    const rawKey = input.key ?? targetFact?.key;
    if (!rawKey) {
      throw new Error("correct() requires either a valid targetId or a key");
    }
    const normKey = normalizeKey(rawKey);
    const category: MemoryCategory = input.category ?? targetFact?.category ?? "preference";

    const toSupersede: MemoryFact[] = [];
    for (const f of this.facts.values()) {
      if (f.status !== "active") continue;
      if (input.targetId && f.id === input.targetId) {
        toSupersede.push(f);
        continue;
      }
      if (f.subject === subject && f.normalizedKey === normKey) {
        toSupersede.push(f);
      }
    }

    const iso = now.toISOString();
    const newId = `mem_${randomUUID()}`;
    const supersededIds = toSupersede.map((f) => f.id);
    const inheritedTags = toSupersede.flatMap((f) => f.tags);
    const inheritedHighImpact = toSupersede.some((f) => f.highImpact);
    const prov = buildProvenance(input.provenance, subject, now, input.newValue);

    for (const oldFact of toSupersede) {
      const oldEff = computeEffectiveConfidence(oldFact, now, this.accessStretchFactor);
      oldFact.status = "superseded";
      oldFact.supersededById = newId;
      oldFact.needsReverify = false;
      oldFact.updatedAt = iso;
      oldFact.history.push({
        at: iso,
        action: "superseded_by_correction",
        confidenceBefore: oldEff,
        confidenceAfter: oldEff,
        source: "user_correction",
        provenance: prov,
        relatedFactIds: [newId],
        note: `Superseded by user correction -> "${input.newValue.trim()}"`,
      });
    }

    const tags = uniqueStrings([...inheritedTags, ...(input.tags ?? [])]);
    const highImpact =
      input.highImpact ??
      (inheritedHighImpact || detectHighImpact(category, rawKey, input.newValue, tags));

    const replacement: MemoryFact = {
      id: newId,
      subject,
      category,
      key: rawKey.trim(),
      normalizedKey: normKey,
      value: input.newValue.trim(),
      normalizedValue: normValue,
      confidence: 1.0,
      source: "user_correction",
      status: "active",
      lockedByCorrection: true,
      halfLifeDays: DEFAULT_HALF_LIFE_DAYS[category],
      highImpact,
      lastVerifiedAt: iso,
      needsReverify: false,
      provenance: prov,
      history: [
        {
          at: iso,
          action: supersededIds.length > 0 ? "corrected_previous" : "created",
          confidenceAfter: 1.0,
          source: "user_correction",
          provenance: prov,
          ...(supersededIds.length > 0 ? { relatedFactIds: supersededIds } : {}),
          note:
            supersededIds.length > 0
              ? `User corrected [${supersededIds.join(", ")}] to "${input.newValue.trim()}"`
              : `User set locked fact "${input.newValue.trim()}"`,
        },
      ],
      createdAt: iso,
      updatedAt: iso,
      lastAccessedAt: iso,
      accessCount: 0,
      tags,
      supersedesIds: supersededIds,
    };

    this.facts.set(replacement.id, replacement);
    this.persist(now);

    return {
      fact: this.withComputedFlags(replacement, now),
      supersededIds,
    };
  }

  /**
   * Return a full human-readable "why-trace" explanation chain for `factId`:
   * walks backwards through `supersedesIds` and forwards through `supersededById`
   * to report what was said, when, by whom, how confidence evolved, and any corrections.
   */
  explain(factId: string, now?: Date): FactExplanation {
    const ts = now ?? this.clock();
    const target = this.facts.get(factId);
    if (!target) {
      return {
        factId,
        found: false,
        chain: [],
        summary: `Fact ${factId} was not found in memory.`,
      };
    }

    // Collect connected lineage (ancestors + target + descendants) in chronological order
    const visited = new Set<string>();
    const ordered: MemoryFact[] = [];

    const visitAncestors = (f: MemoryFact): void => {
      if (visited.has(f.id)) return;
      visited.add(f.id);
      for (const prevId of f.supersedesIds) {
        const prev = this.facts.get(prevId);
        if (prev) visitAncestors(prev);
      }
      ordered.push(f);
    };

    visitAncestors(target);

    // Follow forward `supersededById` links if `factId` was itself replaced later
    let cursor: MemoryFact | undefined = target;
    while (cursor?.supersededById) {
      const next = this.facts.get(cursor.supersededById);
      if (!next || visited.has(next.id)) break;
      visited.add(next.id);
      ordered.push(next);
      cursor = next;
    }

    const chain = ordered.map((f) => ({
      factId: f.id,
      value: f.value,
      status: f.status,
      events: f.history.map((e) => ({
        ...e,
        ...(e.provenance ? { provenance: { ...e.provenance } } : {}),
        ...(e.relatedFactIds ? { relatedFactIds: [...e.relatedFactIds] } : {}),
      })),
    }));

    const liveTarget = this.withComputedFlags(target, ts);
    const currentEff = computeEffectiveConfidence(target, ts, this.accessStretchFactor);

    const lines: string[] = [
      `Why-Trace for ${liveTarget.id} (${liveTarget.subject} / ${liveTarget.category} / ${liveTarget.key}):`,
      `Current value: "${liveTarget.value}" [status=${liveTarget.status}, confidence=${currentEff.toFixed(2)}${liveTarget.lockedByCorrection ? ", locked_by_correction" : ""}${liveTarget.needsReverify ? ", NEEDS_REVERIFY" : ""}]`,
      "Timeline:",
    ];

    for (const node of ordered) {
      for (const ev of node.history) {
        const who = ev.provenance?.speaker ? ` by ${ev.provenance.speaker}` : "";
        const where = ev.provenance?.conversationId ? ` in ${ev.provenance.conversationId}` : "";
        const said = ev.provenance?.excerpt ? ` — said: "${ev.provenance.excerpt}"` : "";
        const confChange =
          ev.confidenceBefore !== undefined
            ? ` (confidence ${ev.confidenceBefore.toFixed(2)} -> ${ev.confidenceAfter.toFixed(2)})`
            : ` (confidence ${ev.confidenceAfter.toFixed(2)})`;
        lines.push(
          `- [${ev.at}] ${node.id} ${ev.action}${who}${where}${confChange}${ev.note ? `: ${ev.note}` : ""}${said}`,
        );
      }
    }

    if (liveTarget.needsReverify) {
      lines.push(
        `Re-verification notice: high-impact fact last verified at ${liveTarget.lastVerifiedAt} exceeds ${this.reverifyAfterDays}-day threshold.`,
      );
    }

    return {
      factId,
      found: true,
      fact: liveTarget,
      chain,
      summary: lines.join("\n"),
    };
  }

  /**
   * Query facts with bilingual normalization, field-weighted lexical relevance, English query
   * stopword filtering, confidence/source tie-breakers, re-verification filtering, and optional touch.
   */
  query(q: MemoryQuery = {}): ScoredMemoryFact[] {
    const now = q.now ?? this.clock();
    const subjectFilter = q.subject ? normalizeKey(q.subject) : undefined;
    const tagFilters = q.tags?.map((t) => normalizeText(t)).filter(Boolean) ?? [];
    const minConfidence = q.minConfidence ?? 0;
    const queryNorm = q.text ? normalizeText(q.text) : "";
    const rawQueryTokens = q.text ? canonicalTokenSet(q.text) : new Set<string>();
    const filteredQueryTokens = new Set([...rawQueryTokens].filter((token) => !ENGLISH_QUERY_STOPWORDS.has(token)));
    const queryTokens = filteredQueryTokens.size > 0 ? filteredQueryTokens : rawQueryTokens;
    const queryKey = queryNorm ? normalizeKey(q.text ?? "") : "";
    if (q.text?.trim() && !queryNorm) return [];

    const results: ScoredMemoryFact[] = [];

    for (const rawFact of this.facts.values()) {
      if (rawFact.status === "archived" && !q.includeArchived) continue;
      if (rawFact.status === "superseded" && !q.includeSuperseded) continue;
      if (subjectFilter && rawFact.subject !== subjectFilter) continue;
      if (q.category && rawFact.category !== q.category) continue;

      const needsReverify = computeNeedsReverify(rawFact, now, this.reverifyAfterDays);
      if (q.onlyNeedsReverify && !needsReverify) continue;

      if (tagFilters.length > 0) {
        const factNormTags = new Set(rawFact.tags.map((t) => normalizeText(t)));
        const allMatched = tagFilters.every((tf) => factNormTags.has(tf));
        if (!allMatched) continue;
      }

      const effectiveConfidence = computeEffectiveConfidence(
        rawFact,
        now,
        this.accessStretchFactor,
      );
      if (effectiveConfidence < minConfidence) continue;

      let relevanceScore = 1.0;
      if (queryNorm) {
        const keyText = rawFact.key.replace(/_/g, " ");
        const keyTokens = canonicalTokenSet(keyText);
        const valueTokens = canonicalTokenSet(rawFact.value);
        const tagTokens = canonicalTokenSet(rawFact.tags.join(" "));
        const allTokens = new Set([...keyTokens, ...valueTokens, ...tagTokens]);
        const keyCoverage = tokenCoverage(queryTokens, keyTokens);
        const valueCoverage = tokenCoverage(queryTokens, valueTokens);
        const tagCoverage = tokenCoverage(queryTokens, tagTokens);
        const allCoverage = tokenCoverage(queryTokens, allTokens);
        const keyPhrase = normalizeText(keyText);
        const exactKeyBonus = rawFact.normalizedKey === queryKey ? 0.2 : 0;
        const keyPhraseBonus = queryNorm.length >= 4 && keyPhrase.includes(queryNorm) ? 0.08 : 0;

        relevanceScore = Math.min(
          1.5,
          keyCoverage * 0.65 + valueCoverage * 0.4 + tagCoverage * 0.15 + allCoverage * 0.2 + exactKeyBonus + keyPhraseBonus,
        );
        if (relevanceScore <= 0) continue;
      }

      // Lexical relevance leads. Confidence and source authority break close ties instead of
      // allowing a generic, high-confidence mention to outrank a specific topic key.
      const authorityTieBreak = (SOURCE_AUTHORITY_RANK[rawFact.source] - 1) * 0.004;
      const confidenceTieBreak = effectiveConfidence * 0.02;
      const statusPenalty = rawFact.status === "active" ? 1.0 : 0.25;
      const combinedScore = Number(
        ((relevanceScore + confidenceTieBreak + authorityTieBreak) * statusPenalty).toFixed(6),
      );

      results.push({
        fact: this.withComputedFlags(rawFact, now),
        effectiveConfidence,
        relevanceScore: Number(relevanceScore.toFixed(6)),
        combinedScore,
      });
    }

    results.sort((a, b) => {
      if (b.combinedScore !== a.combinedScore) return b.combinedScore - a.combinedScore;
      return b.fact.updatedAt.localeCompare(a.fact.updatedAt);
    });

    const sliced = typeof q.limit === "number" && q.limit >= 0 ? results.slice(0, q.limit) : results;

    if (q.touch && sliced.length > 0) {
      const iso = now.toISOString();
      for (const item of sliced) {
        const live = this.facts.get(item.fact.id);
        if (live && live.status === "active") {
          live.accessCount += 1;
          live.lastAccessedAt = iso;
          item.fact.accessCount = live.accessCount;
          item.fact.lastAccessedAt = iso;
        }
      }
      this.persist(now);
    }

    return sliced;
  }

  /**
   * Apply exponential time decay to unlocked active facts, archive stale low-confidence facts,
   * and flag high-impact facts older than `reverifyAfterDays` with `needsReverify = true`.
   */
  decay(options: DecayOptions = {}): DecayReport {
    const now = options.now ?? this.clock();
    const threshold = options.archiveBelowConfidence ?? this.defaultArchiveThreshold;
    const shouldPersist = options.persist ?? true;
    const iso = now.toISOString();

    let evaluatedCount = 0;
    let decayedCount = 0;
    const archivedIds: string[] = [];
    const reverifyFlaggedIds: string[] = [];
    let dirty = false;

    for (const fact of this.facts.values()) {
      if (fact.status !== "active") continue;
      evaluatedCount++;

      // Evaluate high-impact re-verification schedule even on locked facts!
      const shouldReverify = computeNeedsReverify(fact, now, this.reverifyAfterDays);
      if (shouldReverify && !fact.needsReverify) {
        reverifyFlaggedIds.push(fact.id);
        if (shouldPersist) {
          fact.needsReverify = true;
          dirty = true;
        }
      }

      if (fact.lockedByCorrection) continue;

      const prevConf = fact.confidence;
      const nextConf = computeEffectiveConfidence(fact, now, this.accessStretchFactor);
      const didDecay = nextConf < prevConf;
      if (didDecay) {
        decayedCount++;
      }

      if (shouldPersist) {
        fact.confidence = nextConf;
        fact.lastAccessedAt = iso;
        fact.updatedAt = iso;
        if (didDecay) {
          fact.history.push({
            at: iso,
            action: "decayed",
            confidenceBefore: prevConf,
            confidenceAfter: nextConf,
            source: fact.source,
            note: `Decayed from ${prevConf.toFixed(2)} to ${nextConf.toFixed(2)}`,
          });
          dirty = true;
        }
        if (nextConf < threshold) {
          fact.status = "archived";
          fact.needsReverify = false;
          fact.history.push({
            at: iso,
            action: "archived",
            confidenceBefore: nextConf,
            confidenceAfter: nextConf,
            source: fact.source,
            note: `Archived below threshold ${threshold}`,
          });
          archivedIds.push(fact.id);
          dirty = true;
        }
      } else if (nextConf < threshold) {
        archivedIds.push(fact.id);
      }
    }

    if (shouldPersist && dirty) {
      this.persist(now);
    }

    return {
      evaluatedCount,
      decayedCount,
      archivedIds,
      reverifyFlaggedIds,
    };
  }

  /**
   * Consolidate near-duplicate active facts within the same `(subject, category)`,
   * recording `merged_from` and `merged_into` why-trace events.
   */
  merge(options: MergeOptions = {}): MergeReport {
    const now = options.now ?? this.clock();
    const threshold = options.similarityThreshold ?? 0.85;
    const iso = now.toISOString();

    const active = Array.from(this.facts.values()).filter((f) => f.status === "active");
    const visited = new Set<string>();
    let mergedGroups = 0;
    const supersededIds: string[] = [];
    const survivingIds: string[] = [];

    for (let i = 0; i < active.length; i++) {
      const seed = active[i];
      if (!seed || visited.has(seed.id)) continue;

      const cluster: MemoryFact[] = [seed];
      visited.add(seed.id);

      for (let j = i + 1; j < active.length; j++) {
        const candidate = active[j];
        if (!candidate || visited.has(candidate.id)) continue;
        if (candidate.subject !== seed.subject || candidate.category !== seed.category) continue;
        if (hasPolarityConflict(seed.value, candidate.value)) continue;

        const sim = tokenSimilarity(seed.value, candidate.value);
        const sameKeyCompatible =
          seed.normalizedKey === candidate.normalizedKey && sim >= Math.min(0.65, threshold);

        if (seed.normalizedValue === candidate.normalizedValue || sim >= threshold || sameKeyCompatible) {
          cluster.push(candidate);
          visited.add(candidate.id);
        }
      }

      if (cluster.length <= 1) continue;

      cluster.sort((a, b) => {
        if (a.lockedByCorrection !== b.lockedByCorrection) {
          return a.lockedByCorrection ? -1 : 1;
        }
        const rankDiff = SOURCE_AUTHORITY_RANK[b.source] - SOURCE_AUTHORITY_RANK[a.source];
        if (rankDiff !== 0) return rankDiff;
        const confA = computeEffectiveConfidence(a, now, this.accessStretchFactor);
        const confB = computeEffectiveConfidence(b, now, this.accessStretchFactor);
        if (confB !== confA) return confB - confA;
        return b.updatedAt.localeCompare(a.updatedAt);
      });

      const winner = cluster[0]!;
      const losers = cluster.slice(1);

      const winnerBefore = computeEffectiveConfidence(winner, now, this.accessStretchFactor);
      let combinedFailureProb = 1 - winnerBefore;
      for (const loser of losers) {
        const loserConf = computeEffectiveConfidence(loser, now, this.accessStretchFactor);
        combinedFailureProb *= 1 - loserConf * this.reinforcementRate;
      }

      const winnerAfter = winner.lockedByCorrection
        ? 1.0
        : clampConfidence(1 - combinedFailureProb);

      winner.confidence = winnerAfter;
      winner.highImpact = cluster.some((f) => f.highImpact);
      winner.tags = uniqueStrings(cluster.flatMap((f) => f.tags));
      winner.accessCount = cluster.reduce((sum, f) => sum + f.accessCount, 0);
      winner.supersedesIds = uniqueStrings([
        ...winner.supersedesIds,
        ...losers.map((l) => l.id),
      ]);
      winner.updatedAt = iso;
      winner.history.push({
        at: iso,
        action: "merged_from",
        confidenceBefore: winnerBefore,
        confidenceAfter: winnerAfter,
        source: winner.source,
        relatedFactIds: losers.map((l) => l.id),
        note: `Merged near-duplicates [${losers.map((l) => l.id).join(", ")}]`,
      });

      for (const loser of losers) {
        const loserBefore = computeEffectiveConfidence(loser, now, this.accessStretchFactor);
        loser.status = "superseded";
        loser.supersededById = winner.id;
        loser.needsReverify = false;
        loser.updatedAt = iso;
        loser.history.push({
          at: iso,
          action: "merged_into",
          confidenceBefore: loserBefore,
          confidenceAfter: loserBefore,
          source: loser.source,
          relatedFactIds: [winner.id],
          note: `Consolidated into ${winner.id}`,
        });
        supersededIds.push(loser.id);
      }

      mergedGroups++;
      survivingIds.push(winner.id);
    }

    if (mergedGroups > 0) {
      this.persist(now);
    }

    return {
      mergedGroups,
      supersededIds,
      survivingIds,
    };
  }

  /**
   * Learn facts and user corrections from a conversation transcript via a pluggable `MemoryExtractor`.
   * Accepts `LearnOptions` (or a `Date` for backwards compatibility) to attach why-trace provenance
   * (`conversationId`, speaker, and <=200-char owner message excerpt).
   */
  async learnFromConversation(
    turns: readonly ConversationTurn[],
    extractor: MemoryExtractor,
    optionsOrNow?: Date | LearnOptions,
  ): Promise<LearnReport> {
    const opts: LearnOptions =
      optionsOrNow instanceof Date ? { now: optionsOrNow } : optionsOrNow ?? {};
    const ts = opts.now ?? this.clock();
    const candidates = await extractor.extract(turns);

    const lastOwnerTurn = [...turns].reverse().find((t) => t.role === "owner");
    const defaultSpeaker = opts.speaker ?? lastOwnerTurn?.speaker ?? "owner";
    const defaultTimestamp = lastOwnerTurn?.timestamp ?? ts.toISOString();

    const createdIds: string[] = [];
    const reinforcedIds: string[] = [];
    const correctedIds: string[] = [];
    let ignoredLockedCount = 0;

    for (const c of candidates) {
      const provenance: ProvenanceInput = {
        ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
        excerpt: clipExcerpt(c.excerpt ?? lastOwnerTurn?.text),
        timestamp: defaultTimestamp,
        speaker: defaultSpeaker,
      };

      if (c.kind === "correction") {
        const res = this.correct({
          subject: c.subject,
          category: c.category,
          key: c.key,
          newValue: c.value,
          highImpact: c.highImpact,
          provenance,
          tags: c.tags,
          now: ts,
        });
        correctedIds.push(res.fact.id);
      } else {
        const res = this.add({
          subject: c.subject,
          category: c.category,
          key: c.key,
          value: c.value,
          confidence: c.confidence,
          source: "conversation_inferred",
          highImpact: c.highImpact,
          provenance,
          tags: c.tags,
          now: ts,
        });
        if (res.action === "created") createdIds.push(res.fact.id);
        else if (res.action === "reinforced") reinforcedIds.push(res.fact.id);
        else ignoredLockedCount++;
      }
    }

    return {
      extractedCount: candidates.length,
      createdIds,
      reinforcedIds,
      correctedIds,
      ignoredLockedCount,
    };
  }

  /**
   * Render active owner facts into a clean Markdown digest compatible with Open Instinct's
   * prompt builder:
   * - Dedicated `## Preferences` section (so non-owner tier slicing stays safe).
   * - `## Facts` section for non-preference memories.
   * - `## Needs Re-verification (Ask Owner Once)` section listing high-impact facts older than
   *   `reverifyAfterDays` so the assistant can ask the owner once to confirm they still hold.
   */
  renderMarkdownDigest(options: { subject?: string; minConfidence?: number; now?: Date } = {}): string {
    const now = options.now ?? this.clock();
    const scored = this.query({
      subject: options.subject ?? "owner",
      minConfidence: options.minConfidence ?? 0.25,
      now,
    });

    if (scored.length === 0) return "";

    const prefs = scored.filter((s) => s.fact.category === "preference");
    const others = scored.filter((s) => s.fact.category !== "preference");
    const staleHighImpact = scored.filter((s) => s.fact.needsReverify);

    const sections: string[] = ["# Memory"];
    if (prefs.length > 0) {
      sections.push(
        "## Preferences\n" +
          prefs.map((p) => `- ${p.fact.value}`).join("\n"),
      );
    }
    if (others.length > 0) {
      sections.push(
        "## Facts\n" +
          others.map((o) => `- [${o.fact.category}] ${o.fact.value}`).join("\n"),
      );
    }
    if (staleHighImpact.length > 0) {
      sections.push(
        "## Needs Re-verification (Ask Owner Once)\n" +
          staleHighImpact
            .map(
              (s) =>
                `- (${s.fact.id}) [${s.fact.key}] ${s.fact.value} — last verified ${s.fact.lastVerifiedAt.slice(0, 10)}`,
            )
            .join("\n"),
      );
    }
    return sections.join("\n\n") + "\n";
  }
}
