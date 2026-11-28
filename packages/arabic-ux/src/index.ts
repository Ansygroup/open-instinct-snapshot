// Copyright (c) the project owner

/**
 * Thin backward-compatible re-export of the Arabic ("ar") locale pack from `@open-instinct/language-ux`.
 */

export {
  detectDialect,
  DIALECT_CUE_LEXICON,
  EGYPTIAN_STYLE_PRESETS,
  isolateBidi,
  LRI,
  normalizeDialectSurface,
  parseArabicCompatApprovalVerdict as parseApprovalVerdict,
  parseArabicDateTime,
  PDI,
  renderStyleGuidePrompt,
  stripBidiIsolates,
  type ApprovalParseContext,
  type ApprovalVerdictResult,
  type ArabicDateTimeResult,
  type DateTimeCandidate,
  type DetectedDialect,
  type DialectCue,
  type DialectDetectionResult,
  type EgyptianReplyStylePreset as ReplyStylePreset,
  type StyleTonePreset,
} from "@open-instinct/language-ux";
