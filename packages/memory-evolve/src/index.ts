// Copyright (c) the project owner

export {
  canonicalTokenSet,
  hasPolarityConflict,
  normalizeDigits,
  normalizeKey,
  normalizeText,
  stemArabicArticle,
  stripArabicDiacritics,
  tokenize,
  tokenSimilarity,
  type NormalizeOptions,
} from "./arabic.js";

export {
  FakeMemoryExtractor,
  type FakeExtractorRule,
} from "./extractor.js";

export {
  InMemoryBackend,
  JsonFileMemoryBackend,
} from "./persistence.js";

export {
  exportPlainMemoryFile,
  loadPlainMemoryFile,
  parsePlainMemory,
  recallPlainMemory,
  recallPlainMemoryFile,
  serializePlainMemory,
  type PlainMemoryExportResult,
  type PlainMemoryRecallOptions,
} from "./plain-file.js";

export {
  clipExcerpt,
  computeEffectiveConfidence,
  computeNeedsReverify,
  DEFAULT_HALF_LIFE_DAYS,
  DEFAULT_SOURCE_CONFIDENCE,
  detectHighImpact,
  MAX_EXCERPT_CHARS,
  MemoryStore,
  SOURCE_AUTHORITY_RANK,
  type MemoryStoreOptions,
} from "./store.js";

export type {
  AddFactInput,
  AddFactResult,
  ConversationTurn,
  CorrectFactInput,
  CorrectFactResult,
  DecayOptions,
  DecayReport,
  ExtractedCandidate,
  FactExplanation,
  FactHistoryAction,
  FactHistoryEvent,
  FactProvenance,
  LearnOptions,
  LearnReport,
  MemoryCategory,
  MemoryExtractor,
  MemoryFact,
  MemoryPersistenceBackend,
  MemoryQuery,
  MemorySnapshot,
  MemorySource,
  MemoryStatus,
  MergeOptions,
  MergeReport,
  ProvenanceInput,
  ScoredMemoryFact,
} from "./types.js";
