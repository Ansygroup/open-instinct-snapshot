// Copyright (c) the project owner

import { arabicPack, normalizeArabicSurface } from "./packs/ar.js";
import { englishPack } from "./packs/en.js";
import { frenchPack, germanPack, hindiPack, portuguesePack, spanishPack } from "./packs/others.js";
import type {
  ApprovalParseOptions,
  ApprovalVerdictResult,
  ArabicDialect,
  DateTimeParseResult,
  LanguageDetectionResult,
  LocaleDialect,
  LocalePack,
  LocaleRenderOptions,
  StyleTonePreset,
  SupportedLocaleId,
} from "./types.js";

export const LOCALE_PACKS: Readonly<Record<SupportedLocaleId, LocalePack>> = {
  en: englishPack,
  ar: arabicPack,
  es: spanishPack,
  fr: frenchPack,
  hi: hindiPack,
  pt: portuguesePack,
  de: germanPack,
};

export function getLocalePack(id: SupportedLocaleId): LocalePack {
  return LOCALE_PACKS[id];
}

export function listLocalePacks(): readonly LocalePack[] {
  return Object.values(LOCALE_PACKS);
}

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const DEVANAGARI_SCRIPT_RE = /[\u0900-\u097F]/;
const LATIN_SCRIPT_RE = /[a-zA-Z]/;
const ARABIZI_TOKEN_RE = /\b(?=[a-z0-9]*[a-z])(?=[a-z0-9]*[235789])[a-z235789]{3,}\b/gi;
const BIDI_MARKS_RE = /[\u200E\u200F\u2066-\u2069]/g;

function stripLatinAccents(s: string): string {
  // Fast skip when pure ASCII (no extended Latin chars >= U+00C0)
  if (!/[\u00C0-\u024F]/.test(s)) return s;
  return s.replace(/[\u00C0-\u024F]/g, (ch) =>
    ch.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
  );
}

export function normalizeUniversalSurface(input: string): string {
  const withoutBidi = input.replace(BIDI_MARKS_RE, "");
  const arNorm = normalizeArabicSurface(withoutBidi);
  return stripLatinAccents(arNorm)
    .replace(/['’]/g, " ")
    .replace(/[،؛؟!"#$%&()*+,./:;<=>?@[\\\]^_`{|}~¡¿-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface CompiledCue {
  packId: SupportedLocaleId;
  dialect?: LocaleDialect;
  pattern: string;
  weight: number;
  paddedNorm: string;
}

const COMPILED_CUES: readonly CompiledCue[] = Object.values(LOCALE_PACKS).flatMap((pack) =>
  pack.cues
    .map((cue) => {
      const cueNorm = normalizeUniversalSurface(cue.pattern);
      return cueNorm
        ? {
            packId: pack.id,
            ...(cue.dialect ? { dialect: cue.dialect } : {}),
            pattern: cue.pattern,
            weight: cue.weight,
            paddedNorm: ` ${cueNorm} `,
          }
        : undefined;
    })
    .filter((x): x is CompiledCue => x !== undefined),
);

interface CompiledApprovalMaps {
  affirmPhrases: Map<string, SupportedLocaleId>;
  denyPhrases: Map<string, SupportedLocaleId>;
  casualPhrases: Map<string, SupportedLocaleId>;
  explicitVerbSet: Set<string>;
  fillerSet: Set<string>;
}

const APPROVAL_MAP_CACHE = new Map<string, CompiledApprovalMaps>();

function getCompiledApprovalMaps(localeHint?: SupportedLocaleId): CompiledApprovalMaps {
  const cacheKey = localeHint ?? "__default__";
  const existing = APPROVAL_MAP_CACHE.get(cacheKey);
  if (existing) return existing;

  const packsToCheck: LocalePack[] = localeHint
    ? [LOCALE_PACKS[localeHint], ...Object.values(LOCALE_PACKS).filter((p) => p.id !== localeHint)]
    : Object.values(LOCALE_PACKS);

  const affirmPhrases = new Map<string, SupportedLocaleId>();
  const denyPhrases = new Map<string, SupportedLocaleId>();
  const casualPhrases = new Map<string, SupportedLocaleId>();
  const explicitVerbSet = new Set<string>();
  const fillerSet = new Set<string>();

  for (const p of packsToCheck) {
    for (const a of p.approvals.affirm) {
      const k = normalizeUniversalSurface(a);
      if (k && !affirmPhrases.has(k)) affirmPhrases.set(k, p.id);
    }
    for (const d of p.approvals.deny) {
      const k = normalizeUniversalSurface(d);
      if (k && !denyPhrases.has(k)) denyPhrases.set(k, p.id);
    }
    for (const c of p.approvals.casualNeverApprove) {
      const k = normalizeUniversalSurface(c);
      if (k && !casualPhrases.has(k)) casualPhrases.set(k, p.id);
    }
    for (const v of p.approvals.explicitVerbs) {
      const k = normalizeUniversalSurface(v);
      if (k) explicitVerbSet.add(k);
    }
    for (const f of p.approvals.politeFillers) {
      const k = normalizeUniversalSurface(f);
      if (k) fillerSet.add(k);
    }
  }

  const compiled: CompiledApprovalMaps = {
    affirmPhrases,
    denyPhrases,
    casualPhrases,
    explicitVerbSet,
    fillerSet,
  };
  APPROVAL_MAP_CACHE.set(cacheKey, compiled);
  return compiled;
}

/**
 * Detect language across all 7 packs (`en, ar, es, fr, hi, pt, de`), returning
 * dialect (`egyptian | gulf | levantine | msa` for `ar`; `devanagari | hinglish` for `hi`),
 * text direction (`ltr | rtl`), confidence `[0, 1]`, matched cues, and `mixed` when heavy code-switching occurs.
 */
export function detectLanguage(text: string): LanguageDetectionResult {
  const hasArabicScript = ARABIC_SCRIPT_RE.test(text);
  const hasDevanagari = DEVANAGARI_SCRIPT_RE.test(text);
  const hasLatin = LATIN_SCRIPT_RE.test(text);

  const norm = normalizeUniversalSurface(text);
  const padded = ` ${norm} `;
  const tokens = norm ? norm.split(" ") : [];

  const scores: Record<SupportedLocaleId, number> = {
    en: 0,
    ar: 0,
    es: 0,
    fr: 0,
    hi: 0,
    pt: 0,
    de: 0,
  };

  const arDialectScores: Record<ArabicDialect, number> = {
    egyptian: 0,
    gulf: 0,
    levantine: 0,
    msa: 0,
  };

  let hiDevanagariScore = 0;
  let hiHinglishScore = 0;
  const matchedCues: string[] = [];

  for (const cue of COMPILED_CUES) {
    if (padded.includes(cue.paddedNorm)) {
      scores[cue.packId] += cue.weight;
      matchedCues.push(`${cue.packId}${cue.dialect ? `:${cue.dialect}` : ""}:${cue.pattern}`);
      if (cue.packId === "ar" && cue.dialect) {
        arDialectScores[cue.dialect as ArabicDialect] += cue.weight;
      }
      if (cue.packId === "hi") {
        if (cue.dialect === "devanagari") hiDevanagariScore += cue.weight;
        else hiHinglishScore += cue.weight;
      }
    }
  }

  // Arabic morphological markers (Egyptian مـ..ـش, future هـ, Levantine عم)
  for (const tok of tokens) {
    if (!ARABIC_SCRIPT_RE.test(tok) || tok.length < 4) continue;
    if (/^م[\u0621-\u064A]{2,}ش$/.test(tok) && tok !== "معلش" && tok !== "مفيش") {
      scores.ar += 2.2;
      arDialectScores.egyptian += 2.2;
      matchedCues.push(`ar:egyptian:morph(مـ..ـش:${tok})`);
    }
    if (/^ه(روح|كلم|سافر|بعت|عمل|شوف|قابلك|حجز)$/.test(tok)) {
      scores.ar += 2.0;
      arDialectScores.egyptian += 2.0;
      matchedCues.push(`ar:egyptian:morph(هـ:${tok})`);
    }
    if (tok === "عم") {
      scores.ar += 2.0;
      arDialectScores.levantine += 2.0;
      matchedCues.push("ar:levantine:عم");
    }
  }

  if ( tokens.includes("عم") ) {
    scores.ar += 2.0;
    arDialectScores.levantine += 2.0;
    if (!matchedCues.includes("ar:levantine:عم")) matchedCues.push("ar:levantine:عم");
  }

  // Arabizi digit-letter detection
  const arabiziRaw = text.match(ARABIZI_TOKEN_RE) ?? [];
  const genuineArabizi = arabiziRaw.filter((tok) => {
    const lower = tok.toLowerCase();
    if (/^(mp3|mp4|v\d+|h264|x86|b2b|b2c|p2p|o2|k7p2|[a-z]\d[a-z]\d)$/i.test(lower)) return false;
    return /[235789]/.test(lower) && /[aeiouy]/.test(lower);
  });
  if (genuineArabizi.length > 0 && scores.ar === 0) {
    scores.ar += 1.5 * genuineArabizi.length;
    arDialectScores.egyptian += 1.5 * genuineArabizi.length;
    for (const ga of genuineArabizi) matchedCues.push(`ar:arabizi:${ga.toLowerCase()}`);
  }

  // Script baseline boosts when cues were sparse
  if (hasArabicScript && scores.ar === 0) {
    scores.ar = 1.8;
    arDialectScores.msa = 1.8;
    matchedCues.push("ar:msa:script-default");
  }
  if (hasDevanagari) {
    scores.hi += 2.5;
    hiDevanagariScore += 2.5;
    if (!matchedCues.some((c) => c.startsWith("hi:"))) matchedCues.push("hi:devanagari:script");
  }

  // Orthographic accent hints for European packs
  if (/[ñ¿¡]/i.test(text)) {
    scores.es += 2.0;
    matchedCues.push("es:orthography");
  }
  if (/[ãõç]/i.test(text)) {
    // ç is shared by fr & pt; ã/õ are strongly pt
    if (/[ãõ]/i.test(text)) {
      scores.pt += 2.2;
      matchedCues.push("pt:orthography");
    } else {
      scores.fr += 0.8;
      scores.pt += 0.8;
    }
  }
  if (/[äöüß]/i.test(text)) {
    scores.de += 2.2;
    matchedCues.push("de:orthography");
  }
  if (/[éèêàùœ]/i.test(text)) {
    scores.fr += 1.0;
  }

  // Fallback to English if Latin script has no non-English cues
  const totalNonEn = scores.ar + scores.es + scores.fr + scores.hi + scores.pt + scores.de;
  if (totalNonEn === 0 && scores.en === 0) {
    scores.en = hasLatin ? 1.5 : 1.0;
    if (hasLatin) matchedCues.push("en:latin-default");
  }

  // Sort locales by score
  const ranked = (Object.entries(scores) as Array<[SupportedLocaleId, number]>).sort(
    (a, b) => b[1] - a[1],
  );
  const top = ranked[0]!;
  const second = ranked[1]!;

  // Determine dialect when top (or primary) is ar or hi
  const pickDialect = (loc: SupportedLocaleId): LocaleDialect | undefined => {
    if (loc === "ar") {
      const arRanked = (Object.entries(arDialectScores) as Array<[ArabicDialect, number]>).sort(
        (a, b) => b[1] - a[1],
      );
      if (arRanked[0]![1] === 0) return "msa";
      return arRanked[0]![0];
    }
    if (loc === "hi") {
      return hiDevanagariScore >= hiHinglishScore && hasDevanagari ? "devanagari" : "hinglish";
    }
    return undefined;
  };

  // Check Arabic inter-dialect clash (e.g. strong Gulf + strong Egyptian)
  let arabicInternalClash = false;
  if (top[0] === "ar") {
    const arRanked = (Object.entries(arDialectScores) as Array<[ArabicDialect, number]>).sort(
      (a, b) => b[1] - a[1],
    );
    if (
      arRanked[0]![1] >= 2.0 &&
      arRanked[1]![1] >= 2.0 &&
      arRanked[0]![0] !== "msa" &&
      arRanked[1]![0] !== "msa" &&
      arRanked[1]![1] / arRanked[0]![1] >= 0.6
    ) {
      arabicInternalClash = true;
    }
  }

  // Code-switching detection:
  // 1) Two distinct languages both scoring strongly (>= 2.0) and within ratio >= 0.35
  // 2) Non-Latin script (Arabic or Devanagari) mixed into a strong English sentence (scores.en >= 2.5)
  const isCrossLanguageMix =
    (top[1] >= 2.0 && second[1] >= 1.8 && second[1] / top[1] >= 0.35 && (top[0] === "en" || second[0] === "en" || hasArabicScript || hasDevanagari)) ||
    (top[1] >= 2.0 && second[1] >= 2.0 && second[1] / top[1] >= 0.55) ||
    (scores.en >= 2.5 && (hasArabicScript || hasDevanagari));

  const isCodeSwitched =
    isCrossLanguageMix ||
    (hasArabicScript && hasLatin) ||
    (hasDevanagari && hasLatin);

  if (isCrossLanguageMix || arabicInternalClash) {
    const primary = top[0] === "en" && second[1] >= 2.0 ? second[0] : top[0];
    const conf = Math.min(0.93, 0.64 + (top[1] + second[1]) * 0.03);
    const dialect = arabicInternalClash ? undefined : pickDialect(primary);
    return {
      language: "mixed",
      primaryLocale: primary,
      ...(dialect ? { dialect } : {}),
      direction: LOCALE_PACKS[primary].direction,
      confidence: Number(conf.toFixed(3)),
      matchedCues,
      isCodeSwitched: true,
      scores,
    };
  }

  const primary = top[0];
  const dialect = pickDialect(primary);
  const margin = top[1] - second[1];
  const conf = Math.min(0.99, 0.58 + Math.min(0.4, top[1] * 0.06 + margin * 0.05));

  return {
    language: primary,
    primaryLocale: primary,
    ...(dialect ? { dialect } : {}),
    direction: LOCALE_PACKS[primary].direction,
    confidence: Number(conf.toFixed(3)),
    matchedCues,
    isCodeSwitched,
    scores,
  };
}

/**
 * Parse natural date-time phrases by delegating to `localeHint` (if provided) or
 * auto-detected locale, falling back to `en` when needed. Never silently guesses on ambiguity.
 */
export function parseDateTime(
  text: string,
  now: Date = new Date(),
  tz = "UTC",
  localeHint?: SupportedLocaleId,
): DateTimeParseResult {
  if (!text.trim()) {
    return { matched: false, ambiguous: false, timeZone: tz, candidates: [] };
  }

  const detected = detectLanguage(text);
  const order: SupportedLocaleId[] = [];
  if (localeHint) order.push(localeHint);
  if (!order.includes(detected.primaryLocale)) order.push(detected.primaryLocale);
  if (!order.includes("en")) order.push("en");

  for (const loc of order) {
    const res = LOCALE_PACKS[loc].parseDateTime(text, now, tz);
    if (res.matched) return res;
  }

  return { matched: false, ambiguous: false, timeZone: tz, candidates: [] };
}

/**
 * Strict, token-bound multilingual approval parser across all locale packs.
 *
 * Guarantees:
 * - Casual words in EVERY pack ("ok", "sure", "sounds good", "vale", "dale", "d'accord",
 *   "ماشي", "تمام", "thik hai", "alles klar", "beleza") NEVER approve by default
 *   (and NEVER approve money or calls even if `allowCasualWithTokenOnLowStakes` is set).
 * - Requires the exact 4-char token unless `allowBareStrict: true` is explicitly passed.
 */
export function parseApprovalVerdict(
  text: string,
  expectedToken: string,
  localeHintOrOptions?: SupportedLocaleId | ApprovalParseOptions,
): ApprovalVerdictResult {
  const opts: ApprovalParseOptions =
    typeof localeHintOrOptions === "string"
      ? { localeHint: localeHintOrOptions }
      : localeHintOrOptions ?? {};

  const cleanInput = text.replace(BIDI_MARKS_RE, "").trim();
  const normExpected = expectedToken.trim().toUpperCase();
  if (!cleanInput || !normExpected) {
    return { matched: false, usedToken: false, isExplicitVerb: false, reason: "no_verdict", remainder: "" };
  }

  const highStakes = Boolean(opts.involvesMoney || opts.involvesCall);

  const tokenCandidates: string[] =
    cleanInput.toUpperCase().match(/(?:^|(?<=[\s،؛؟.,!:;(\["']))[A-Z0-9]{4}(?=$|[\s،؛؟.,!:;)\]"'])/g) ?? [];
  const hasExpectedToken = tokenCandidates.includes(normExpected);

  const mixedCodeCandidates = tokenCandidates.filter((c) => /[A-Z]/.test(c) && /\d/.test(c));
  if (!hasExpectedToken && mixedCodeCandidates.length > 0) {
    return {
      matched: false,
      usedToken: false,
      isExplicitVerb: false,
      reason: "token_mismatch",
      remainder: cleanInput,
    };
  }

  let withoutToken = cleanInput;
  if (hasExpectedToken) {
    const tokenRe = new RegExp(`(^|[\\s،؛؟.,!:;(\["'])${normExpected}(?=$|[\\s،؛؟.,!:;)\\]"'])`, "i");
    withoutToken = cleanInput.replace(tokenRe, "$1").trim();
  }

  // Support trailing verdict ("K7P2 yes please") as well as leading verdict ("yes K7P2, and call mom")
  const rawWords = withoutToken.split(/\s+/).filter(Boolean);
  const normWords = rawWords.map((w) => normalizeUniversalSurface(w)).filter(Boolean);

  if (normWords.length === 0) {
    return { matched: false, usedToken: hasExpectedToken, isExplicitVerb: false, reason: "no_verdict", remainder: "" };
  }

  const {
    affirmPhrases,
    denyPhrases,
    casualPhrases,
    explicitVerbSet,
    fillerSet,
  } = getCompiledApprovalMaps(opts.localeHint);

  const isExplicitVerb = normWords.some((w) => explicitVerbSet.has(w));

  // Match longest prefix (up to 3 words) in normWords
  const matchPrefix = (map: Map<string, SupportedLocaleId>, startIdx = 0): { len: number; locale: SupportedLocaleId } | undefined => {
    for (const len of [3, 2, 1]) {
      if (startIdx + len > normWords.length) continue;
      const candidate = normWords.slice(startIdx, startIdx + len).join(" ");
      const loc = map.get(candidate);
      if (loc) return { len, locale: loc };
    }
    return undefined;
  };

  let strictVerdict: boolean | undefined;
  let casualVerdict: boolean | undefined;
  let detectedLocale: SupportedLocaleId | undefined;
  let consumed = 0;

  const affirmHit = matchPrefix(affirmPhrases, 0);
  const denyHit = matchPrefix(denyPhrases, 0);
  const casualHit = matchPrefix(casualPhrases, 0);

  if (affirmHit && (!casualHit || affirmHit.len >= casualHit.len)) {
    strictVerdict = true;
    detectedLocale = affirmHit.locale;
    consumed = affirmHit.len;
  } else if (denyHit && (!casualHit || denyHit.len >= casualHit.len)) {
    strictVerdict = false;
    detectedLocale = denyHit.locale;
    consumed = denyHit.len;
  } else if (casualHit) {
    // Check if casual opener is immediately followed by a strict verdict (e.g. "طيب ارفض K7P2" or "ok reject K7P2")
    const afterCasualDeny = matchPrefix(denyPhrases, casualHit.len);
    const afterCasualAffirm = matchPrefix(affirmPhrases, casualHit.len);
    if (afterCasualDeny) {
      strictVerdict = false;
      detectedLocale = afterCasualDeny.locale;
      consumed = casualHit.len + afterCasualDeny.len;
    } else if (afterCasualAffirm) {
      strictVerdict = true;
      detectedLocale = afterCasualAffirm.locale;
      consumed = casualHit.len + afterCasualAffirm.len;
    } else {
      casualVerdict = true;
      detectedLocale = casualHit.locale;
      consumed = casualHit.len;
    }
  } else if (normWords[0] === "cancel" || normWords[0] === "stop" || normWords[0] === "كنسل" || normWords[0] === "وقف") {
    casualVerdict = false;
    detectedLocale = opts.localeHint ?? "en";
    consumed = 1;
  }

  while (consumed < normWords.length && fillerSet.has(normWords[consumed]!)) {
    consumed++;
  }
  // Strip optional leading "and" / "و" from remainder when separated
  const remainderWords = rawWords.slice(consumed);
  const remainder = remainderWords
    .join(" ")
    .replace(/^[،؛؟.,!:;\-\s]+/, "")
    .replace(/^(?:and|then)\b\s*/i, "")
    .trim();

  if (hasExpectedToken) {
    if (strictVerdict !== undefined) {
      return {
        matched: true,
        approved: strictVerdict,
        usedToken: true,
        isExplicitVerb,
        ...(detectedLocale ? { detectedLocale } : {}),
        reason: strictVerdict ? "approved_with_token" : "denied_with_token",
        remainder,
      };
    }

    if (casualVerdict !== undefined) {
      if (casualVerdict === true) {
        if (highStakes) {
          return {
            matched: false,
            usedToken: true,
            isExplicitVerb: false,
            ...(detectedLocale ? { detectedLocale } : {}),
            rejectedCasual: true,
            reason: "casual_word_blocked_for_high_stakes",
            remainder,
          };
        }
        if (!opts.allowCasualWithTokenOnLowStakes) {
          return {
            matched: false,
            usedToken: true,
            isExplicitVerb: false,
            ...(detectedLocale ? { detectedLocale } : {}),
            rejectedCasual: true,
            reason: "casual_word_blocked",
            remainder,
          };
        }
      }
      return {
        matched: true,
        approved: casualVerdict,
        usedToken: true,
        isExplicitVerb: false,
        ...(detectedLocale ? { detectedLocale } : {}),
        reason: casualVerdict ? "approved_with_token" : "denied_with_token",
        remainder,
      };
    }

    return {
      matched: false,
      usedToken: true,
      isExplicitVerb: false,
      reason: "no_verdict",
      remainder: withoutToken,
    };
  }

  // No token provided
  if (casualVerdict !== undefined) {
    return {
      matched: false,
      usedToken: false,
      isExplicitVerb: false,
      ...(detectedLocale ? { detectedLocale } : {}),
      rejectedCasual: true,
      reason: highStakes ? "casual_word_blocked_for_high_stakes" : "casual_word_requires_token",
      remainder: cleanInput,
    };
  }

  if (strictVerdict !== undefined) {
    if (!opts.allowBareStrict || remainder.length > 0) {
      return {
        matched: false,
        usedToken: false,
        isExplicitVerb,
        ...(detectedLocale ? { detectedLocale } : {}),
        reason: "token_required",
        remainder: cleanInput,
      };
    }
    return {
      matched: true,
      approved: strictVerdict,
      usedToken: false,
      isExplicitVerb,
      ...(detectedLocale ? { detectedLocale } : {}),
      reason: strictVerdict ? "approved_bare_strict" : "denied_bare_strict",
      remainder: "",
    };
  }

  return {
    matched: false,
    usedToken: false,
    isExplicitVerb: false,
    reason: "no_verdict",
    remainder: cleanInput,
  };
}

/** Resolve generated-content direction. Arabic is deliberately LTR unless explicitly opted in. */
export function resolveLocaleDirection(
  locale: SupportedLocaleId = "en",
  options: LocaleRenderOptions = {},
): "ltr" | "rtl" {
  return locale === "ar" && options.rtlArabicSupport === true ? "rtl" : "ltr";
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Render a minimal, escaped HTML document with the same locale direction as generated briefs. */
export function renderLocaleHtmlDocument(
  locale: SupportedLocaleId = "en",
  content = "",
  options: LocaleRenderOptions = {},
): string {
  const direction = resolveLocaleDirection(locale, options);
  return [
    "<!doctype html>",
    `<html lang=\"${locale}\" dir=\"${direction}\">`,
    "<body>",
    `<main>${escapeHtmlText(content)}</main>`,
    "</body>",
    "</html>",
  ].join("\n");
}

/**
 * Render a locale pack's reply-style preset for prompt/brief assembly. Direction remains LTR by
 * default, including for Arabic; set `rtlArabicSupport` to true to include `dir=\"rtl\"` guidance.
 */
export function renderLocaleStyleGuide(
  locale: SupportedLocaleId = "en",
  tone: StyleTonePreset = "warm",
  options: LocaleRenderOptions = {},
): string {
  const pack = LOCALE_PACKS[locale];
  const preset = pack.stylePresets[tone];
  const direction = resolveLocaleDirection(locale, options);
  return [
    `## Reply Style (${pack.nameEn} — ${preset.titleLocal} / ${preset.titleEn})`,
    `Text direction: ${direction}; use dir=\"${direction}\" on generated HTML.`,
    `Default max sentences for quick replies: ${preset.maxSentencesDefault}.`,
    "Guidelines:",
    ...preset.guidelines.map((g) => `- ${g}`),
    "Avoid:",
    ...preset.antiPatterns.map((a) => `- ${a}`),
  ].join("\n");
}
