// Copyright (c) the project owner

import { detectLanguage, parseApprovalVerdict as parseStrictMultilingualApproval } from "./engine.js";
import {
  ARABIC_DIALECT_CUES,
  ARABIC_STYLE_PRESETS,
  normalizeArabicSurface,
  parseArabicDateTime,
  type ArabicDialectCue,
} from "./packs/ar.js";
import type {
  ApprovalParseOptions,
  ApprovalVerdictResult,
  DateTimeCandidate,
  DateTimeParseResult,
  ReplyStylePreset,
  StyleTonePreset,
} from "./types.js";

export type DetectedDialect = "egyptian" | "gulf" | "levantine" | "msa" | "mixed" | "english";

export type DialectCue = ArabicDialectCue;
export const DIALECT_CUE_LEXICON: readonly DialectCue[] = ARABIC_DIALECT_CUES;

export interface DialectDetectionResult {
  dialect: DetectedDialect;
  confidence: number;
  matchedCues: string[];
  scores: {
    egyptian: number;
    gulf: number;
    levantine: number;
    msa: number;
    english: number;
  };
  scriptMix: {
    hasArabicScript: boolean;
    hasLatinScript: boolean;
    hasArabizi: boolean;
    isCodeSwitched: boolean;
  };
}

export type ArabicDateTimeResult = DateTimeParseResult;

export interface ApprovalParseContext {
  involvesMoney?: boolean;
  involvesCall?: boolean;
  allowBareStrict?: boolean;
  allowCasualWithTokenOnLowStakes?: boolean;
}

export interface EgyptianReplyStylePreset extends ReplyStylePreset {
  titleAr: string;
}

export const EGYPTIAN_STYLE_PRESETS: Readonly<Record<StyleTonePreset, EgyptianReplyStylePreset>> = {
  concise: { ...ARABIC_STYLE_PRESETS.concise, titleAr: ARABIC_STYLE_PRESETS.concise.titleLocal },
  warm: { ...ARABIC_STYLE_PRESETS.warm, titleAr: ARABIC_STYLE_PRESETS.warm.titleLocal },
  formal: { ...ARABIC_STYLE_PRESETS.formal, titleAr: ARABIC_STYLE_PRESETS.formal.titleLocal },
};

export function normalizeDialectSurface(input: string): string {
  return normalizeArabicSurface(input);
}

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const LATIN_SCRIPT_RE = /[a-zA-Z]/;
const ARABIZI_TOKEN_RE = /\b(?=[a-z0-9]*[a-z])(?=[a-z0-9]*[235789])[a-z235789]{3,}\b/gi;

/**
 * Arabic/English dialect detector built on `@open-instinct/language-ux`.
 * Preserves full `@open-instinct/arabic-ux` compatibility (`detectDialect`).
 */
export function detectDialect(text: string): DialectDetectionResult {
  const hasArabicScript = ARABIC_SCRIPT_RE.test(text);
  const hasLatinScript = LATIN_SCRIPT_RE.test(text);
  const arabiziMatches = (text.match(ARABIZI_TOKEN_RE) ?? []).filter((tok) => {
    const lower = tok.toLowerCase();
    if (/^(mp3|mp4|v\d+|h264|x86|b2b|b2c|p2p|o2|k7p2|[a-z]\d[a-z]\d)$/i.test(lower)) return false;
    return /[235789]/.test(lower) && /[aeiouy]/.test(lower);
  });

  const universal = detectLanguage(text);

  // Compute detailed per-dialect Arabic scores for consumers inspecting `scores`
  const norm = normalizeArabicSurface(text);
  const padded = ` ${norm} `;
  const dialectScores = { egyptian: 0, gulf: 0, levantine: 0, msa: 0, english: universal.scores.en };
  let hasArabiziCue = arabiziMatches.length > 0;

  for (const cue of ARABIC_DIALECT_CUES) {
    const cueNorm = normalizeArabicSurface(cue.pattern);
    if (cueNorm && padded.includes(` ${cueNorm} `)) {
      dialectScores[cue.dialect] += cue.weight;
      if (cue.arabizi) hasArabiziCue = true;
    }
  }

  let mappedDialect: DetectedDialect;
  if (universal.language === "mixed") {
    mappedDialect = "mixed";
  } else if (universal.language === "ar") {
    mappedDialect = (universal.dialect as "egyptian" | "gulf" | "levantine" | "msa") ?? "msa";
  } else {
    mappedDialect = "english";
  }

  return {
    dialect: mappedDialect,
    confidence: universal.confidence,
    matchedCues: universal.matchedCues,
    scores: dialectScores,
    scriptMix: {
      hasArabicScript,
      hasLatinScript,
      hasArabizi: hasArabiziCue,
      isCodeSwitched: universal.isCodeSwitched || (hasArabicScript && hasLatinScript),
    },
  };
}

/**
 * Backward-compatible wrapper for `@open-instinct/arabic-ux` `parseApprovalVerdict`,
 * where low-stakes non-money/non-call token replies allowed casual acknowledgments unless disabled.
 */
export function parseArabicCompatApprovalVerdict(
  text: string,
  expectedToken: string,
  ctx: ApprovalParseContext = {},
): ApprovalVerdictResult {
  const opts: ApprovalParseOptions = {
    localeHint: "ar",
    involvesMoney: ctx.involvesMoney,
    involvesCall: ctx.involvesCall,
    allowBareStrict: ctx.allowBareStrict,
    allowCasualWithTokenOnLowStakes: ctx.allowCasualWithTokenOnLowStakes ?? true,
  };
  return parseStrictMultilingualApproval(text, expectedToken, opts);
}

export function renderStyleGuidePrompt(tone: StyleTonePreset = "warm"): string {
  const preset = EGYPTIAN_STYLE_PRESETS[tone];
  return [
    `## أسلوب الرد بالعربية (${preset.titleAr} — ${preset.titleEn})`,
    `الحد الأقصى المعتاد للجمل في الرد السريع: ${preset.maxSentencesDefault}.`,
    "القواعد:",
    ...preset.guidelines.map((g) => `- ${g}`),
    "تجنب:",
    ...preset.antiPatterns.map((a) => `- ${a}`),
  ].join("\n");
}

export { parseArabicDateTime, type DateTimeCandidate, type ApprovalVerdictResult };
