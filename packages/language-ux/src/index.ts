// Copyright (c) the project owner

export type {
  ApprovalLexicon,
  ApprovalParseOptions,
  ApprovalVerdictResult,
  ArabicDialect,
  BidiRuleConfig,
  DateTimeCandidate,
  DateTimeParseResult,
  HindiDialect,
  LanguageCue,
  LanguageDetectionResult,
  LocaleDialect,
  LocalePack,
  LocaleRenderOptions,
  NumberDigitSystem,
  ReplyStylePreset,
  StyleTonePreset,
  SupportedLocaleId,
  TextDirection,
} from "./types.js";

export {
  formatSafeNumber,
  isolateBidi,
  LRI,
  normalizeLocaleDigits,
  parseSafeNumber,
  PDI,
  stripBidiIsolates,
} from "./bidi.js";

export {
  detectLanguage,
  getLocalePack,
  listLocalePacks,
  LOCALE_PACKS,
  normalizeUniversalSurface,
  parseApprovalVerdict,
  parseDateTime,
  renderLocaleHtmlDocument,
  renderLocaleStyleGuide,
  resolveLocaleDirection,
} from "./engine.js";

export {
  ARABIC_DIALECT_CUES,
  ARABIC_STYLE_PRESETS,
  arabicPack,
  normalizeArabicSurface,
  parseArabicDateTime,
  type ArabicDialectCue,
} from "./packs/ar.js";

export { englishPack, parseEnglishDateTime } from "./packs/en.js";
export {
  frenchPack,
  germanPack,
  hindiPack,
  portuguesePack,
  spanishPack,
} from "./packs/others.js";

export {
  detectDialect,
  DIALECT_CUE_LEXICON,
  EGYPTIAN_STYLE_PRESETS,
  normalizeDialectSurface,
  parseArabicCompatApprovalVerdict,
  renderStyleGuidePrompt,
  type ApprovalParseContext,
  type ArabicDateTimeResult,
  type DetectedDialect,
  type DialectCue,
  type DialectDetectionResult,
  type EgyptianReplyStylePreset,
} from "./arabic-compat.js";
