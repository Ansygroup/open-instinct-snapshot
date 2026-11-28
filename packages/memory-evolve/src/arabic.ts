// Copyright (c) the project owner

/**
 * Arabic-first and bilingual text normalization utilities for memory indexing,
 * deduplication, and querying.
 *
 * Handles:
 * - Arabic tashkeel / diacritics & Quranic annotation marks (U+0610..U+061A, U+064B..U+065F, U+0670, U+06D6..U+06ED)
 * - Tatweel / kashida (ـ U+0640)
 * - Alef variants (أ إ آ ٱ -> ا)
 * - Yaa & Alef Maqsura variants (ى ئ ی ے -> ي)
 * - Waw with hamza (ؤ -> و) and Teh Marbuta (ة -> ه, optional, enabled for fuzzy matching)
 * - Arabic-Indic digits (٠-٩ U+0660..U+0669) and Extended/Eastern Arabic-Indic digits (۰-۹ U+06F0..U+06F9) -> ASCII 0-9
 * - Arabic punctuation (، ؛ ؟ ٪) and whitespace collapsing
 */

const ARABIC_DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL_RE = /\u0640+/g;
const ALEF_VARIANTS_RE = /[أإآٱ]/g;
const YAA_VARIANTS_RE = /[ىئيیے]/g;
const WAW_HAMZA_RE = /ؤ/g;
const TEH_MARBUTA_RE = /ة/g;
const ARABIC_INDIC_DIGITS_RE = /[\u0660-\u0669]/g;
const EASTERN_ARABIC_DIGITS_RE = /[\u06F0-\u06F9]/g;
const PUNCTUATION_RE = /[،؛؟٪!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~«»""'']/g;

export interface NormalizeOptions {
  /** Normalize Teh Marbuta (ة -> ه) for recall-friendly matching. Default: true. */
  normalizeTehMarbuta?: boolean;
  /** Strip punctuation to spaces. Default: true. */
  stripPunctuation?: boolean;
  /** Lowercase Latin text. Default: true. */
  lowercase?: boolean;
}

/**
 * Convert Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits into ASCII 0-9.
 */
export function normalizeDigits(input: string): string {
  return input
    .replace(ARABIC_INDIC_DIGITS_RE, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(EASTERN_ARABIC_DIGITS_RE, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * Strip Arabic diacritics (tashkeel) and tatweel while keeping base letters intact.
 */
export function stripArabicDiacritics(input: string): string {
  return input.replace(ARABIC_DIACRITICS_RE, "").replace(TATWEEL_RE, "");
}

/**
 * Canonicalize Arabic and Latin text for deduplication and search.
 */
export function normalizeText(input: string, options: NormalizeOptions = {}): string {
  const {
    normalizeTehMarbuta = true,
    stripPunctuation = true,
    lowercase = true,
  } = options;

  let out = input.normalize("NFKC");
  out = normalizeDigits(out);
  out = stripArabicDiacritics(out);
  out = out.replace(ALEF_VARIANTS_RE, "ا");
  out = out.replace(YAA_VARIANTS_RE, "ي");
  out = out.replace(WAW_HAMZA_RE, "و");
  if (normalizeTehMarbuta) {
    out = out.replace(TEH_MARBUTA_RE, "ه");
  }
  if (lowercase) {
    out = out.toLowerCase();
  }
  if (stripPunctuation) {
    out = out.replace(PUNCTUATION_RE, " ");
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Normalize a structured topic key (e.g. "Favorite Seat" or "المقعد المفضل") into a stable key.
 */
export function normalizeKey(key: string): string {
  return normalizeText(key, {
    normalizeTehMarbuta: true,
    stripPunctuation: true,
    lowercase: true,
  }).replace(/\s+/g, "_");
}

/**
 * Tokenize normalized text into unique or ordered word tokens (supports Arabic + Latin + digits).
 */
export function tokenize(input: string): string[] {
  const norm = normalizeText(input);
  if (!norm) return [];
  return norm.split(" ").filter((t) => t.length > 0);
}

/**
 * Compute Jaccard token similarity in [0, 1] between two strings after normalization.
 * Alsostrips optional Arabic definite article prefix "ال" on tokens >= 4 chars so
 * "قهوة" and "القهوة" match cleanly.
 */
export function stemArabicArticle(token: string): string {
  if (token.startsWith("ال") && token.length >= 4) {
    return token.slice(2);
  }
  if (token.startsWith("وال") && token.length >= 5) {
    return token.slice(3);
  }
  if (token.startsWith("بال") && token.length >= 5) {
    return token.slice(3);
  }
  return token;
}

export function canonicalTokenSet(input: string): Set<string> {
  const rawTokens = tokenize(input);
  const set = new Set<string>();
  for (const tok of rawTokens) {
    set.add(stemArabicArticle(tok));
  }
  return set;
}

export function tokenSimilarity(a: string, b: string): number {
  const normA = normalizeText(a);
  const normB = normalizeText(b);
  if (!normA && !normB) return 1;
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const setA = canonicalTokenSet(a);
  const setB = canonicalTokenSet(b);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

const NEGATION_TOKENS = new Set([
  "no",
  "not",
  "never",
  "dont",
  "dislikes",
  "hates",
  "without",
  "لا",
  "لم",
  "لن",
  "ليس",
  "مش",
  "مبحبش",
  "مابيحبش",
  "بدون",
  "بلاش",
  "ممنوع",
]);

/**
 * Detect whether two statements have opposing negation polarity so we avoid
 * accidentally merging "likes sugar" with "no sugar" as duplicates.
 */
export function hasPolarityConflict(a: string, b: string): boolean {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  const negA = tokensA.some((t) => NEGATION_TOKENS.has(t));
  const negB = tokensB.some((t) => NEGATION_TOKENS.has(t));
  return negA !== negB;
}
