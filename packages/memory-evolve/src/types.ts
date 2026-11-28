// Copyright (c) the project owner

export type MemoryCategory =
  | "preference"
  | "profile"
  | "relationship"
  | "routine"
  | "constraint"
  | "fact";

export type MemorySource =
  | "user_correction"
  | "owner_explicit"
  | "tool_observation"
  | "conversation_inferred";

export type MemoryStatus = "active" | "superseded" | "archived";

/**
 * Provenance citation ("why-trace" source) recording exactly where an observation
 * or correction came from. Message excerpt is capped to 200 characters.
 */
export interface FactProvenance {
  conversationId?: string;
  /** Up to 200 characters of the original utterance or tool output. */
  excerpt?: string;
  timestamp: string;
  /** Speaker identifier, e.g. "owner", "contact:sam", "tool:calendar", "extractor". */
  speaker: string;
}

export type FactHistoryAction =
  | "created"
  | "reinforced"
  | "decayed"
  | "archived"
  | "merged_into"
  | "merged_from"
  | "superseded_by_correction"
  | "corrected_previous"
  | "reverified";

/**
 * Single audit/provenance step in a fact's lifecycle, powering `explain(factId)`.
 */
export interface FactHistoryEvent {
  at: string;
  action: FactHistoryAction;
  confidenceBefore?: number;
  confidenceAfter: number;
  source: MemorySource;
  provenance?: FactProvenance;
  relatedFactIds?: string[];
  note?: string;
}

export interface FactExplanation {
  factId: string;
  found: boolean;
  fact?: MemoryFact;
  /** Chronological chain across superseded predecessors up through this fact (and any successor). */
  chain: Array<{
    factId: string;
    value: string;
    status: MemoryStatus;
    events: FactHistoryEvent[];
  }>;
  /** Human-readable multi-line narrative explaining what was said, when, confidence changes, and corrections. */
  summary: string;
}

export interface MemoryFact {
  id: string;
  /** Entity the fact is about, e.g. "owner" or "contact:sam". */
  subject: string;
  category: MemoryCategory;
  /** Raw topic key, e.g. "seat_preference" or "مشروب الصباح". */
  key: string;
  /** Canonical normalized key for deterministic slot matching. */
  normalizedKey: string;
  /** Human-readable fact text preserved in its original script/casing. */
  value: string;
  /** Normalized form of value for bilingual search and deduplication. */
  normalizedValue: string;
  /** Current stored confidence in [0, 1]. */
  confidence: number;
  source: MemorySource;
  status: MemoryStatus;
  /** True when set via explicit user correction; prevents weaker inferences or decay from overriding. */
  lockedByCorrection: boolean;
  /** Half-life in days used for time decay when not locked. */
  halfLifeDays: number;
  /** True for high-impact facts: addresses, allergies, accounts, money/spend limits. */
  highImpact: boolean;
  /** ISO timestamp when the owner last confirmed/verified this fact. */
  lastVerifiedAt: string;
  /** Computed or persisted flag indicating a high-impact fact is older than the re-verify threshold. */
  needsReverify: boolean;
  /** Initial creation provenance ("why-trace" root). */
  provenance: FactProvenance;
  /** Chronological provenance & confidence change log. */
  history: FactHistoryEvent[];
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
  accessCount: number;
  tags: string[];
  /** IDs of earlier facts that this fact superseded or merged. */
  supersedesIds: string[];
  /** Optional ID of the newer fact that replaced this one. */
  supersededById?: string;
}

export interface ProvenanceInput {
  conversationId?: string;
  excerpt?: string;
  timestamp?: string;
  speaker?: string;
}

export interface AddFactInput {
  subject?: string;
  category?: MemoryCategory;
  key: string;
  value: string;
  confidence?: number;
  source?: MemorySource;
  halfLifeDays?: number;
  highImpact?: boolean;
  provenance?: ProvenanceInput;
  tags?: string[];
  now?: Date;
}

export interface AddFactResult {
  fact: MemoryFact;
  action: "created" | "reinforced" | "ignored_locked";
}

export interface CorrectFactInput {
  /** Match by existing fact ID or by topic key (alongside subject/category). */
  targetId?: string;
  subject?: string;
  category?: MemoryCategory;
  key?: string;
  newValue: string;
  highImpact?: boolean;
  provenance?: ProvenanceInput;
  tags?: string[];
  now?: Date;
}

export interface CorrectFactResult {
  fact: MemoryFact;
  supersededIds: string[];
}

export interface MemoryQuery {
  text?: string;
  subject?: string;
  category?: MemoryCategory;
  tags?: string[];
  includeArchived?: boolean;
  includeSuperseded?: boolean;
  onlyNeedsReverify?: boolean;
  minConfidence?: number;
  limit?: number;
  /** Update accessCount and lastAccessedAt on returned results. Default: false. */
  touch?: boolean;
  now?: Date;
}

export interface ScoredMemoryFact {
  fact: MemoryFact;
  effectiveConfidence: number;
  relevanceScore: number;
  combinedScore: number;
}

export interface DecayOptions {
  now?: Date;
  /** Facts whose decayed confidence drops strictly below this threshold become "archived". */
  archiveBelowConfidence?: number;
  /** Mutate stored confidence & status on disk/in-memory. Default: true. */
  persist?: boolean;
}

export interface DecayReport {
  evaluatedCount: number;
  decayedCount: number;
  archivedIds: string[];
  reverifyFlaggedIds: string[];
}

export interface MergeOptions {
  /** Similarity threshold in [0, 1] within same subject & category. Default: 0.85. */
  similarityThreshold?: number;
  now?: Date;
}

export interface MergeReport {
  mergedGroups: number;
  supersededIds: string[];
  survivingIds: string[];
}

export interface MemorySnapshot {
  version: 1;
  savedAt: string;
  facts: MemoryFact[];
}

export interface MemoryPersistenceBackend {
  load(): MemorySnapshot | undefined;
  save(snapshot: MemorySnapshot): void;
}

export interface ConversationTurn {
  role: "owner" | "assistant";
  text: string;
  timestamp?: string;
  speaker?: string;
}

export interface ExtractedCandidate {
  kind: "fact" | "correction";
  subject?: string;
  category?: MemoryCategory;
  key: string;
  value: string;
  confidence?: number;
  highImpact?: boolean;
  excerpt?: string;
  tags?: string[];
}

export interface MemoryExtractor {
  extract(turns: readonly ConversationTurn[]): Promise<ExtractedCandidate[]> | ExtractedCandidate[];
}

export interface LearnOptions {
  conversationId?: string;
  speaker?: string;
  now?: Date;
}

export interface LearnReport {
  extractedCount: number;
  createdIds: string[];
  reinforcedIds: string[];
  correctedIds: string[];
  ignoredLockedCount: number;
}
