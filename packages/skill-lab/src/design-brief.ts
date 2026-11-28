// Copyright (c) the project owner

export type RtlArabicSupport = "not_applicable" | "optional" | "required";

export interface DesignBrief {
  readonly audience: string;
  readonly tone: string;
  readonly layoutRules: readonly string[];
  readonly accessibilityNotes: readonly string[];
  readonly rtlArabicSupport?: RtlArabicSupport;
}

export interface NormalizedDesignBrief extends DesignBrief {
  readonly rtlArabicSupport: RtlArabicSupport;
}

export type DesignBriefIssueCode = "invalid_object" | "unknown_field" | "missing" | "empty" | "invalid" | "contradiction" | "rtl_arabic_note";

export interface DesignBriefIssue {
  readonly code: DesignBriefIssueCode;
  readonly path: string;
  readonly message: string;
}

export interface DesignBriefValidationResult {
  readonly valid: boolean;
  readonly issues: readonly DesignBriefIssue[];
  readonly brief?: NormalizedDesignBrief;
}

const ALLOWED_FIELDS = new Set(["audience", "tone", "layoutRules", "accessibilityNotes", "rtlArabicSupport"]);
const RTL_ARABIC_RE = /\b(?:rtl|right[\s-]*to[\s-]*left|arabic|bidi|bidirectional)\b|عربي|العربية|اتجاه/iu;
const MAX_RULES = 32;
const MAX_RULE_LENGTH = 500;

function object(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  return value as Record<string, unknown>;
}

function normalizePhrase(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function readTextField(record: Record<string, unknown>, field: "audience" | "tone", issues: DesignBriefIssue[]): string | undefined {
  const value = record[field];
  if (value === undefined) {
    issues.push(Object.freeze({ code: "missing", path: field, message: `${field} is required` }));
    return undefined;
  }
  if (typeof value !== "string" || value.length > 240 || /\0/.test(value)) {
    issues.push(Object.freeze({ code: "invalid", path: field, message: `${field} must be plain text of at most 240 characters` }));
    return undefined;
  }
  const cleaned = value.trim();
  if (!cleaned) {
    issues.push(Object.freeze({ code: "empty", path: field, message: `${field} cannot be empty` }));
    return undefined;
  }
  return cleaned;
}

function readRuleList(record: Record<string, unknown>, field: "layoutRules" | "accessibilityNotes", issues: DesignBriefIssue[]): string[] | undefined {
  const value = record[field];
  if (value === undefined) {
    issues.push(Object.freeze({ code: "missing", path: field, message: `${field} is required` }));
    return undefined;
  }
  if (!Array.isArray(value) || value.length > MAX_RULES) {
    issues.push(Object.freeze({ code: "invalid", path: field, message: `${field} must be an array of at most ${MAX_RULES} text items` }));
    return undefined;
  }
  if (!value.length) {
    issues.push(Object.freeze({ code: "empty", path: field, message: `${field} must contain at least one item` }));
    return [];
  }
  const output: string[] = [];
  value.forEach((item, index) => {
    const path = `${field}[${index}]`;
    if (typeof item !== "string" || item.length > MAX_RULE_LENGTH || /\0/.test(item)) {
      issues.push(Object.freeze({ code: "invalid", path, message: "Rule must be plain text of at most 500 characters" }));
      return;
    }
    const cleaned = item.trim();
    if (!cleaned) {
      issues.push(Object.freeze({ code: "empty", path, message: "Rule cannot be empty" }));
      return;
    }
    output.push(cleaned);
  });
  return output;
}

function parseKeyedRule(rule: string): { readonly key: string; readonly value: string } | undefined {
  const match = /^\s*([\p{L}][\p{L}\p{N} _.-]{0,39})\s*[:=]\s*(.{1,200})\s*$/u.exec(rule);
  if (!match?.[1] || !match[2]) return undefined;
  return { key: normalizePhrase(match[1]), value: normalizePhrase(match[2]) };
}

function parsePolarity(rule: string): { readonly key: string; readonly polarity: "positive" | "negative" } | undefined {
  const text = normalizePhrase(rule);
  const negative = /^(?:(?:must|should|do) not|never) (use|include|support|provide|enable|allow|require|display|show) (.+)$/.exec(text);
  if (negative?.[1] && negative[2]) return { key: `action:${negative[1]}:${normalizePhrase(negative[2])}`, polarity: "negative" };
  const positive = /^(?:(?:must|should|always|do) )?(use|include|support|provide|enable|allow|require|display|show) (.+)$/.exec(text);
  if (positive?.[1] && positive[2]) return { key: `action:${positive[1]}:${normalizePhrase(positive[2])}`, polarity: "positive" };
  const avoided = /^(?:avoid|exclude|prohibit|disable|disallow) (.+)$/.exec(text);
  if (avoided?.[1]) return { key: `action:use:${normalizePhrase(avoided[1])}`, polarity: "negative" };
  return undefined;
}

function columnCount(rule: string): { readonly count: number; readonly scope: string } | undefined {
  const text = normalizePhrase(rule);
  const scope = /\bmobile\b|\bphone\b/.test(text) ? "mobile"
    : /\btablet\b/.test(text) ? "tablet"
      : /\bdesktop\b/.test(text) ? "desktop" : "global";
  const matches = [...text.matchAll(/\b(single|one|1|double|two|2|three|3|four|4|five|5|multi|\d{1,2}) column(?:s)?\b/g)];
  if (matches.length !== 1 || !matches[0]?.[1]) return undefined;
  const token = matches[0][1];
  const count = token === "single" || token === "one" ? 1
    : token === "double" || token === "two" || token === "multi" ? 2
      : token === "three" ? 3 : token === "four" ? 4 : token === "five" ? 5 : Number(token);
  return Number.isSafeInteger(count) && count > 0 ? { count, scope } : undefined;
}

function findContradictions(rules: readonly string[], field: string, issues: DesignBriefIssue[]): void {
  const keyed = new Map<string, { value: string; index: number }>();
  const actions = new Map<string, { polarity: "positive" | "negative"; index: number }>();
  const columns = new Map<string, { count: number; index: number }>();
  for (let index = 0; index < rules.length; index++) {
    const rule = rules[index]!;
    const keyedRule = parseKeyedRule(rule);
    if (keyedRule) {
      const prior = keyed.get(keyedRule.key);
      if (prior && prior.value !== keyedRule.value) {
        issues.push(Object.freeze({ code: "contradiction", path: `${field}[${index}]`, message: `Conflicting values for '${keyedRule.key}' in ${field}` }));
      } else if (!prior) keyed.set(keyedRule.key, { value: keyedRule.value, index });
    }
    const action = parsePolarity(rule);
    if (action) {
      const prior = actions.get(action.key);
      if (prior && prior.polarity !== action.polarity) {
        issues.push(Object.freeze({ code: "contradiction", path: `${field}[${index}]`, message: `Opposing instructions for '${action.key}' in ${field}` }));
      } else if (!prior) actions.set(action.key, { polarity: action.polarity, index });
    }
    if (field === "layoutRules") {
      const columnsRule = columnCount(rule);
      if (columnsRule) {
        const prior = columns.get(columnsRule.scope);
        if (prior && prior.count !== columnsRule.count) {
          issues.push(Object.freeze({ code: "contradiction", path: `${field}[${index}]`, message: `Conflicting ${columnsRule.scope} column counts in ${field}` }));
        } else if (!prior) columns.set(columnsRule.scope, { count: columnsRule.count, index });
      }
    }
  }
}

/** Validate a local design brief; contradictions are checked with deterministic keyed and polarity rules. */
export function validateDesignBrief(input: unknown): DesignBriefValidationResult {
  const record = object(input);
  if (!record) {
    const issue = Object.freeze({ code: "invalid_object" as const, path: "$", message: "Design brief must be a plain object" });
    return Object.freeze({ valid: false, issues: Object.freeze([issue]) });
  }
  const issues: DesignBriefIssue[] = [];
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== "string" || !ALLOWED_FIELDS.has(key)) {
      issues.push(Object.freeze({ code: "unknown_field", path: String(key), message: `Unknown design brief field '${String(key)}'` }));
    }
  }
  const audience = readTextField(record, "audience", issues);
  const tone = readTextField(record, "tone", issues);
  const layoutRules = readRuleList(record, "layoutRules", issues);
  const accessibilityNotes = readRuleList(record, "accessibilityNotes", issues);
  let rtlArabicSupport: RtlArabicSupport = "not_applicable";
  if (record.rtlArabicSupport !== undefined) {
    if (record.rtlArabicSupport !== "not_applicable" && record.rtlArabicSupport !== "optional" && record.rtlArabicSupport !== "required") {
      issues.push(Object.freeze({ code: "invalid", path: "rtlArabicSupport", message: "rtlArabicSupport must be not_applicable, optional, or required" }));
    } else rtlArabicSupport = record.rtlArabicSupport;
  }
  if (layoutRules) findContradictions(layoutRules, "layoutRules", issues);
  if (accessibilityNotes) findContradictions(accessibilityNotes, "accessibilityNotes", issues);
  if ((rtlArabicSupport === "required" || rtlArabicSupport === "optional") && accessibilityNotes &&
      !accessibilityNotes.some(note => RTL_ARABIC_RE.test(note))) {
    issues.push(Object.freeze({ code: "rtl_arabic_note", path: "accessibilityNotes", message: "RTL/Arabic support must be documented in accessibilityNotes when enabled or optional" }));
  }
  if (issues.length) return Object.freeze({ valid: false, issues: Object.freeze(issues) });
  const brief: NormalizedDesignBrief = Object.freeze({
    audience: audience!, tone: tone!, layoutRules: Object.freeze(layoutRules!), accessibilityNotes: Object.freeze(accessibilityNotes!), rtlArabicSupport,
  });
  return Object.freeze({ valid: true, issues: Object.freeze([]), brief });
}
