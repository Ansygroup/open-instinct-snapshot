// Copyright (c) the project owner

export type SupportedLocaleId = "en" | "ar" | "es" | "fr" | "hi" | "pt" | "de";
export type TextDirection = "ltr" | "rtl";

/** Arabic RTL rendering is opt-in; absent this flag, generated content remains LTR. */
export interface LocaleRenderOptions {
  readonly rtlArabicSupport?: boolean;
}
export type ArabicDialect = "egyptian" | "gulf" | "levantine" | "msa";
export type HindiDialect = "devanagari" | "hinglish";
export type LocaleDialect = ArabicDialect | HindiDialect;

export type StyleTonePreset = "concise" | "warm" | "formal";

export interface ReplyStylePreset {
  id: StyleTonePreset;
  titleLocal: string;
  titleEn: string;
  targetRegister: string;
  maxSentencesDefault: number;
  guidelines: readonly string[];
  sampleGreetings: readonly string[];
  sampleConfirmations: readonly string[];
  sampleClarifications: readonly string[];
  antiPatterns: readonly string[];
}

export interface NumberDigitSystem {
  name: string;
  /** Zero code point when contiguous 0..9 (e.g. 0x0660 for Arabic-Indic, 0x0966 for Devanagari). */
  zeroCodePoint?: number;
  decimalSeparator: "." | ",";
  thousandsSeparator: "," | "." | " ";
}

export interface ApprovalLexicon {
  /** Strict single-word or multi-word affirmatives allowed for high-stakes approvals with token. */
  affirm: readonly string[];
  /** Strict single-word or multi-word negatives allowed to deny an approval. */
  deny: readonly string[];
  /** Explicit verbs that unambiguously refer to settling an approval (e.g. "approve", "apruebo"). */
  explicitVerbs: readonly string[];
  /**
   * Explicit list of casual/conversational words & phrases ("ok", "sure", "sounds good", "vale",
   * "dale", "d'accord", "ماشي", "تمام", "thik hai", "alles klar", "beleza") that MUST NEVER
   * approve money, phone calls, or strict approvals.
   */
  casualNeverApprove: readonly string[];
  /** Optional polite trailing fillers ("please", "por favor", "s'il vous plait", "لو سمحت"). */
  politeFillers: readonly string[];
}

export interface BidiRuleConfig {
  isolatePhones: boolean;
  isolateUrls: boolean;
  isolateEmails: boolean;
  isolateHandles: boolean;
  isolateCodes: boolean;
}

export interface DateTimeCandidate {
  /** ISO-8601 UTC instant corresponding to the local wall-clock time in `timeZone`. */
  isoUtc: string;
  /** Formatted local wall-clock timestamp `YYYY-MM-DDTHH:mm:ss` in `timeZone`. */
  localIso: string;
  /** Human-readable explanation of what this candidate represents. */
  label: string;
}

export interface DateTimeParseResult {
  matched: boolean;
  ambiguous: boolean;
  localeUsed?: SupportedLocaleId;
  reason?: string;
  timeZone: string;
  /** Populated ONLY when `matched === true` and `ambiguous === false`. */
  resolved?: DateTimeCandidate;
  /** Contains 1 item when unambiguous, 2+ items when ambiguous, or 0 when unmatched. */
  candidates: DateTimeCandidate[];
}

export interface LanguageCue {
  pattern: string;
  weight: number;
  dialect?: LocaleDialect;
  romanized?: boolean;
}

export interface LocalePack {
  id: SupportedLocaleId;
  nameEn: string;
  direction: TextDirection;
  supportedDialects?: readonly LocaleDialect[];
  cues: readonly LanguageCue[];
  digitSystems: readonly NumberDigitSystem[];
  approvals: ApprovalLexicon;
  stylePresets: Readonly<Record<StyleTonePreset, ReplyStylePreset>>;
  bidi: BidiRuleConfig;
  parseDateTime(text: string, now: Date, tz: string): DateTimeParseResult;
}

export interface LanguageDetectionResult {
  language: SupportedLocaleId | "mixed";
  primaryLocale: SupportedLocaleId;
  dialect?: LocaleDialect;
  direction: TextDirection;
  confidence: number;
  matchedCues: string[];
  isCodeSwitched: boolean;
  scores: Record<SupportedLocaleId, number>;
}

export interface ApprovalParseOptions {
  localeHint?: SupportedLocaleId;
  /** True when `purchase`, `travel.book`, or `amountUsd > 0` is involved. */
  involvesMoney?: boolean;
  /** True when `phone.call` capability is involved. */
  involvesCall?: boolean;
  /**
   * Legacy compatibility mode: when false (default in strict `language-ux` mode), casual words
   * ("ok", "sure", "vale", "تمام") NEVER approve even low-stakes token replies.
   * Set true ONLY when emulating legacy low-stakes non-money/non-call token replies.
   */
  allowCasualWithTokenOnLowStakes?: boolean;
  /** Allow a bare strict verdict without repeating the token when single pending & in context. Default: false. */
  allowBareStrict?: boolean;
}

export interface ApprovalVerdictResult {
  matched: boolean;
  approved?: boolean;
  usedToken: boolean;
  isExplicitVerb: boolean;
  detectedLocale?: SupportedLocaleId;
  rejectedCasual?: boolean;
  reason?:
    | "approved_with_token"
    | "denied_with_token"
    | "approved_bare_strict"
    | "denied_bare_strict"
    | "casual_word_blocked"
    | "casual_word_blocked_for_high_stakes"
    | "casual_word_requires_token"
    | "token_mismatch"
    | "token_required"
    | "no_verdict";
  remainder: string;
}
