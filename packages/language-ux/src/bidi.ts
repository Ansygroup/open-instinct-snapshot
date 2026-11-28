// Copyright (c) the project owner

import type { SupportedLocaleId } from "./types.js";

/**
 * Unicode Bidirectional (BiDi) isolation and safe numeral helpers for RTL and global locales.
 */

export const LRI = "\u2066";
export const PDI = "\u2069";

const ARABIC_INDIC_DIGITS_RE = /[\u0660-\u0669]/g;
const EASTERN_ARABIC_DIGITS_RE = /[\u06F0-\u06F9]/g;
const DEVANAGARI_DIGITS_RE = /[\u0966-\u096F]/g;

/**
 * Convert Arabic-Indic (٠-٩), Eastern Arabic (۰-۹), and Devanagari (०-९) digits to ASCII 0-9.
 */
export function normalizeLocaleDigits(input: string): string {
  return input
    .replace(ARABIC_INDIC_DIGITS_RE, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(EASTERN_ARABIC_DIGITS_RE, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(DEVANAGARI_DIGITS_RE, (c) => String(c.charCodeAt(0) - 0x0966));
}

const COMMA_DECIMAL_LOCALES = new Set(["es", "fr", "pt", "de"]);

/**
 * Parse a localized number string safely across ASCII, Arabic-Indic, Eastern Arabic, and Devanagari digits,
 * handling both dot-decimal (`1,250.75`) and European comma-decimal (`1.250,75`, `1 250,50`) conventions.
 */
export function parseSafeNumber(input: string, localeHint?: SupportedLocaleId): number | undefined {
  const ascii = normalizeLocaleDigits(input).trim();
  if (!ascii) return undefined;

  const cleaned = ascii.replace(/[\s_\u00A0\u202F]/g, "");
  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  let normalized = cleaned;
  if (hasDot && hasComma) {
    // Whichever separator appears LAST is the decimal separator (e.g. "1.250,75" vs "1,250.75")
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (localeHint && COMMA_DECIMAL_LOCALES.has(localeHint)) {
      normalized = cleaned.replace(",", ".");
    } else if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
      normalized = cleaned.replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (hasDot && localeHint && COMMA_DECIMAL_LOCALES.has(localeHint) && /^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, "");
  }

  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return undefined;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : undefined;
}

export interface SafeNumberFormatOptions {
  locale?: string;
  rtl?: boolean;
  currency?: string;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

const RTL_LOCALES = new Set<string>(["ar"]);

/**
 * Format a numeric value safely for display; wraps numbers in `LRI..PDI` automatically
 * for RTL locales (`ar` or `rtl: true`) so minus signs, decimals, and currency symbols
 * never jump across RTL runs.
 */
export function formatSafeNumber(
  value: number,
  localeOrOptions?: SupportedLocaleId | SafeNumberFormatOptions,
  maybeOptions?: SafeNumberFormatOptions,
): string {
  const opts: SafeNumberFormatOptions =
    typeof localeOrOptions === "string"
      ? {
          ...maybeOptions,
          locale: maybeOptions?.locale ?? "en-US",
          rtl: maybeOptions?.rtl ?? RTL_LOCALES.has(localeOrOptions),
        }
      : localeOrOptions ?? {};

  const locale = opts.locale ?? "en-US";
  const fmt = new Intl.NumberFormat(locale, {
    ...(opts.currency ? { style: "currency", currency: opts.currency } : {}),
    ...(opts.minimumFractionDigits !== undefined ? { minimumFractionDigits: opts.minimumFractionDigits } : {}),
    maximumFractionDigits: opts.maximumFractionDigits ?? 2,
  });
  const formatted = fmt.format(value);
  return opts.rtl ? `${LRI}${formatted}${PDI}` : formatted;
}

const LTR_ISLAND_RE = new RegExp(
  [
    "(\\u2066[^\\u2069]*\\u2069)",
    "(https?:\\/\\/[^\\s\\u2066\\u2069]+)",
    "([a-zA-Z0-9._%+\\-]+@[a-zA-Z0-9.\\-]+\\.[a-zA-Z]{2,})",
    "(\\+\\d[\\d\\s()\\-]{6,}\\d|\\b0(?:1[0125]\\d{8}|5\\d{8})\\b)",
    "((?:^|(?<=[\\s،؛؟(\\[«\"']))@[a-zA-Z0-9_][a-zA-Z0-9_.\\-]{1,62})",
    "(\\b(?:(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\\d)[A-Z0-9]{3,12}|[A-Z0-9]{4}-[A-Z0-9]{4})\\b)",
  ].join("|"),
  "g",
);

const TRAILING_PUNCT_RE = /[.,;:!?،؛؟)\]»"']+$/;

/**
 * Wrap phone numbers, URLs, emails, `@handles`, and verification/approval codes
 * in Unicode LRI (`\u2066`) ... PDI (`\u2069`) isolates so they render cleanly inside RTL text.
 */
export function isolateBidi(text: string): string {
  if (!text) return text;
  return text.replace(LTR_ISLAND_RE, (fullMatch, alreadyIsolated: string | undefined) => {
    if (alreadyIsolated) return alreadyIsolated;
    const trailingMatch = TRAILING_PUNCT_RE.exec(fullMatch);
    if (trailingMatch && !fullMatch.endsWith(")")) {
      const punct = trailingMatch[0];
      const core = fullMatch.slice(0, fullMatch.length - punct.length);
      return `${LRI}${core}${PDI}${punct}`;
    }
    return `${LRI}${fullMatch}${PDI}`;
  });
}

export function stripBidiIsolates(text: string): string {
  return text.replace(/[\u2066\u2067\u2068\u2069]/g, "");
}
