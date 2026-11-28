// Copyright (c) the project owner
// Modified for open-instinct.
// Adapted from `shared/redact.ts` and the generic field-name rules in `server/redact.ts`
// at https://github.com/milind-soni/OpenMausBot, Apache-2.0, commit
// 95f3c9f1628ce72b8b83373af7bfa46400f1c187. The `shared/redact.ts` source snapshot and license
// are in `third_party/secret-redaction/`; only the generic field-name rule was adapted from
// `server/redact.ts`, and its product-specific field names were intentionally excluded.

/** Keep repeated redaction byte-for-byte stable. */
const REDACTION_MARKER = /^«redacted \d+ chars»$/;
export const HELD_SECRET_MASK = "••••••";
const REDACTED_VALUE = "«redacted»";

export const mask = (value: string): string =>
  REDACTION_MARKER.test(value) ? value : `«redacted ${value.length} chars»`;

// High precision on purpose: generic long-hex/base64 heuristics rewrite ordinary code and prose.
const KEY_PREFIXES: RegExp[] = [
  /\bom[dg]_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g,
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bxai-[A-Za-z0-9_-]{20,}/g,
  /\bgsk_[A-Za-z0-9]{40,}/g,
  /\bcsk-[A-Za-z0-9]{32,}/g,
  /\bLLM\|\d{6,}\|[A-Za-z0-9_-]{16,}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bpypi-AgE[A-Za-z0-9_-]{82,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bgl(?:pat|dt|rtr?)-[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]+)*/g,
  /\bxox[abposr]-[A-Za-z0-9-]{20,}/g,
  /\bxapp-\d-[A-Za-z0-9-]{20,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bntn_[A-Za-z0-9]{46}(?![A-Za-z0-9_-])/g,
  /\bpplx-[A-Za-z0-9]{48}(?![A-Za-z0-9_-])/g,
  /\bwhsec_[A-Za-z0-9_-]{20,}/g,
  /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g,
  /\bbak_[A-Za-z0-9_-]{20,}/g,
];
const KEY_PREFIX_TESTS = KEY_PREFIXES.map((re) => new RegExp(re.source));
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const JWT_RUN = /[A-Za-z0-9_-]*/y;
const WORD = /[A-Za-z0-9_]/;
const runEnd = (text: string, from: number): number => {
  JWT_RUN.lastIndex = from;
  JWT_RUN.test(text);
  return JWT_RUN.lastIndex;
};

/** Each JWT in text as [start, end), found with a linear scan. */
function* jwtSpans(text: string): Generator<[number, number]> {
  for (let from = 0; ; ) {
    const at = text.indexOf("eyJ", from);
    if (at < 0) return;
    if (at > 0 && WORD.test(text[at - 1]!)) {
      from = at + 1;
      continue;
    }
    const first = runEnd(text, at);
    if (first - at - 3 < 8 || text[first] !== ".") {
      from = Math.max(first, at + 1);
      continue;
    }
    const second = runEnd(text, first + 1);
    if (second - first - 1 < 8 || text[second] !== ".") {
      from = first;
      continue;
    }
    let third = runEnd(text, second + 1);
    while (third > second + 1 && text[third - 1] === "-") third -= 1;
    if (third - second - 1 < 8) {
      from = first;
      continue;
    }
    yield [at, third];
    from = third;
  }
}

function maskJwts(text: string): string {
  let out = "";
  let last = 0;
  for (const [start, end] of jwtSpans(text)) {
    out += `${text.slice(last, start)}${mask(text.slice(start, end))}`;
    last = end;
  }
  return last === 0 ? text : out + text.slice(last);
}

const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/g;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/g;
function maskPemBlocks(text: string): string {
  let out = "";
  let last = 0;
  for (PEM_BEGIN.lastIndex = 0; ; ) {
    const begin = PEM_BEGIN.exec(text);
    if (!begin) break;
    PEM_END.lastIndex = PEM_BEGIN.lastIndex;
    const end = PEM_END.exec(text);
    if (!end) break;
    out += `${text.slice(last, begin.index)}${begin[0]}\n${mask(text.slice(PEM_BEGIN.lastIndex, end.index).trim())}\n${end[0]}`;
    last = PEM_END.lastIndex;
    PEM_BEGIN.lastIndex = last;
  }
  return last === 0 ? text : out + text.slice(last);
}

/** True only for recognized provider-key, JWT, or private-key-block shapes. */
export function holdsCredential(text: string): boolean {
  return PRIVATE_KEY_BLOCK.test(text) || KEY_PREFIX_TESTS.some((re) => re.test(text)) || !jwtSpans(text).next().done;
}

const BEARER = /(\bBearer\s+)([A-Za-z0-9._~+/=-]{12,})/g;
const BASIC_AUTH = /(\bAuthorization["']?\s*[:=]\s*["']?Basic\s+)([A-Za-z0-9+/]{4,}={0,2})(?![A-Za-z0-9._~+/=-])/gi;
const KEY_VALUE = /(?<![A-Za-z0-9])((?:api[_-]?key|apikey|secret|token|password|passwd|authorization|auth[_-]?token|access[_-]?key|private[_-]?key)s?)(["']?\s*[=:]\s*)(["']?)([A-Za-z0-9._~+/=-]+)\3/gi;
const KEY_SUFFIX_ASSIGNMENT = /(?<=[A-Za-z0-9_-])([_-]key)s?(=)(["']?)([A-Za-z0-9._~+/=-]+)\3/gi;
const SECRET_FLAG = /(--(?:token|password|passwd|api-key|apikey|secret|access-key|auth-token)(?:=|\s+))(["']?)(?!-)([A-Za-z0-9._~+/=-]+)\2/gi;
const URL_USERINFO = /([a-z][a-z0-9+.-]{0,31}:\/\/[^\s/:@'\"]+:)([^\s/@'\"«»]+)(@)/gi;

/** Recognized credential-shaped text redaction, adapted from the vendored source. */
export function redactSecretsInText(text: string): string {
  if (!text || text.length < 7) return text;
  let out = maskPemBlocks(text);
  for (const re of KEY_PREFIXES) out = out.replace(re, (match) => mask(match));
  out = maskJwts(out);
  out = out.replace(BEARER, (_match, lead: string, token: string) => `${lead}${mask(token)}`);
  out = out.replace(BASIC_AUTH, (_match, lead: string, credentials: string) => `${lead}${mask(credentials)}`);
  out = out.replace(KEY_VALUE, (_match, key: string, separator: string, quote: string, value: string) => `${key}${separator}${quote}${mask(value)}${quote}`);
  out = out.replace(KEY_SUFFIX_ASSIGNMENT, (_match, key: string, separator: string, quote: string, value: string) => `${key}${separator}${quote}${mask(value)}${quote}`);
  out = out.replace(SECRET_FLAG, (_match, flag: string, quote: string, value: string) => `${flag}${quote}${mask(value)}${quote}`);
  out = out.replace(URL_USERINFO, (_match, lead: string, secret: string, at: string) => `${lead}${mask(secret)}${at}`);
  return out;
}

const SECRET_KEY_PARTS = ["token", "secret", "password", "passwd", "apikey", "api_key", "authorization", "auth_token", "access_key", "private_key", "credential"];

/** Generic field-name policy; project-specific source names are intentionally not carried forward. */
export function isSensitiveFieldName(name: string): boolean {
  const lower = name.toLowerCase();
  return SECRET_KEY_PARTS.some((part) => lower.includes(part)) || /(^|[_.-])keys?$/.test(lower);
}

const MAX_DEPTH = 12;
const MAX_OBJECT_FIELDS = 256;
const MAX_ARRAY_ITEMS = 512;
const MAX_STRING_CHARS = 16_384;
const MAX_REGISTERED_VALUES = 128;
const MAX_REGISTERED_VALUE_CHARS = 4_096;
const MAX_REGISTERED_TOTAL_CHARS = 32_768;
export const DEFAULT_SENSITIVE_VALUE_TTL_MS = 60 * 60 * 1_000;
const MAX_SENSITIVE_VALUE_TTL_MS = 24 * 60 * 60 * 1_000;

export interface RegisterSensitiveValueOptions {
  /** Values expire after one hour by default; the maximum registration lifetime is 24 hours. */
  readonly ttlMs?: number;
}

export interface ToolAuditRedactorOptions {
  /** Injectable clock for deterministic tests. */
  readonly nowMs?: () => number;
}

/**
 * Bounded, process-local redaction for audit snapshots. Registered values are never returned or persisted by this class.
 * This is not a secret vault, a zeroization guarantee, or a sanitizer for values outside the audit boundary.
 */
export class ToolAuditRedactor {
  private readonly nowMs: () => number;
  private readonly held = new Map<number, { value: string; expiresAtMs: number }>();
  private nextId = 1;
  private heldChars = 0;

  constructor(options: ToolAuditRedactorOptions = {}) {
    this.nowMs = options.nowMs ?? Date.now;
  }

  /** Register an opaque value for audit scrubbing and receive only a release function. */
  registerSensitiveValue(value: string, options: RegisterSensitiveValueOptions = {}): () => void {
    if (typeof value !== "string" || value.length < 1 || value.length > MAX_REGISTERED_VALUE_CHARS) {
      throw new TypeError("Sensitive value must contain 1–4096 characters");
    }
    this.sweepExpired();
    const ttlMs = options.ttlMs ?? DEFAULT_SENSITIVE_VALUE_TTL_MS;
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > MAX_SENSITIVE_VALUE_TTL_MS) {
      throw new RangeError("Sensitive value TTL must be an integer from 1 to 86400000 milliseconds");
    }
    if (this.held.size >= MAX_REGISTERED_VALUES || this.heldChars + value.length > MAX_REGISTERED_TOTAL_CHARS) {
      throw new RangeError("Sensitive value registry is full");
    }
    const now = this.nowMs();
    const expiresAtMs = now + ttlMs;
    if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAtMs)) throw new RangeError("Sensitive value clock is out of range");
    const id = this.nextId++;
    this.held.set(id, { value, expiresAtMs });
    this.heldChars += value.length;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.release(id);
    };
  }

  redactText(text: string): string {
    if (text.length > MAX_STRING_CHARS) return "[text omitted: size limit]";
    const held = this.scrubHeldValues(text);
    const redacted = redactSecretsInText(held);
    return redacted.length > MAX_STRING_CHARS ? `${redacted.slice(0, MAX_STRING_CHARS)}…[truncated]` : redacted;
  }

  /** Return a detached, bounded copy with secret-like fields and credential-shaped strings masked. */
  redactValue(value: unknown): unknown {
    return this.visit(value, 0, new WeakSet<object>());
  }

  private visit(value: unknown, depth: number, ancestors: WeakSet<object>): unknown {
    if (typeof value === "string") return this.redactText(value);
    if (value === null || typeof value === "undefined" || typeof value === "boolean" || typeof value === "number" || typeof value === "bigint") return value;
    if (typeof value === "symbol" || typeof value === "function") return `[${typeof value} omitted]`;
    if (depth >= MAX_DEPTH) return "[depth limit]";

    const objectValue = value as object;
    if (ancestors.has(objectValue)) return "[circular]";
    ancestors.add(objectValue);
    try {
      if (Array.isArray(objectValue)) {
        const length = Math.min(objectValue.length, MAX_ARRAY_ITEMS);
        const out: unknown[] = [];
        for (let index = 0; index < length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(objectValue, String(index));
          if (!descriptor) out.push(undefined);
          else if (!("value" in descriptor)) out.push("[accessor omitted]");
          else out.push(this.visit(descriptor.value, depth + 1, ancestors));
        }
        if (objectValue.length > MAX_ARRAY_ITEMS) out.push(`[${objectValue.length - MAX_ARRAY_ITEMS} items omitted]`);
        return out;
      }

      const prototype = Object.getPrototypeOf(objectValue);
      if (prototype !== Object.prototype && prototype !== null) return "[non-plain object]";
      const keys: string[] = [];
      for (const key in objectValue) {
        if (!Object.prototype.hasOwnProperty.call(objectValue, key)) continue;
        keys.push(key);
        if (keys.length > MAX_OBJECT_FIELDS) break;
      }
      const nameDescriptor = Object.getOwnPropertyDescriptor(objectValue, "name");
      const namedValueIsSensitive = Boolean(nameDescriptor && "value" in nameDescriptor && typeof nameDescriptor.value === "string" && isSensitiveFieldName(nameDescriptor.value));
      const out = Object.create(null) as Record<string, unknown>;
      for (const key of keys.slice(0, MAX_OBJECT_FIELDS)) {
        const descriptor = Object.getOwnPropertyDescriptor(objectValue, key);
        if (!descriptor || !descriptor.enumerable) continue;
        const safeKey = this.redactText(key);
        if (isSensitiveFieldName(key)) {
          out[safeKey] = "value" in descriptor ? this.maskSensitiveValue(descriptor.value) : REDACTED_VALUE;
        } else if (key === "value" && namedValueIsSensitive) {
          out[safeKey] = "value" in descriptor ? this.maskSensitiveValue(descriptor.value) : REDACTED_VALUE;
        } else if (!("value" in descriptor)) {
          out[safeKey] = "[accessor omitted]";
        } else {
          out[safeKey] = this.visit(descriptor.value, depth + 1, ancestors);
        }
      }
      if (keys.length > MAX_OBJECT_FIELDS) out["[truncated]"] = "additional fields omitted";
      return out;
    } catch {
      return "[unreadable object]";
    } finally {
      ancestors.delete(objectValue);
    }
  }

  private maskSensitiveValue(value: unknown): unknown {
    if (typeof value === "string") return mask(value);
    if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return mask(String(value));
    if (value === null || typeof value === "undefined") return value;
    return REDACTED_VALUE;
  }

  private scrubHeldValues(text: string): string {
    this.sweepExpired();
    if (!text || this.held.size === 0) return text;
    const values = [...this.held.values()].map((entry) => entry.value).sort((a, b) => b.length - a.length);
    let out = text;
    for (const value of values) if (out.includes(value)) out = out.split(value).join(HELD_SECRET_MASK);
    return out;
  }

  private sweepExpired(): void {
    const now = this.nowMs();
    for (const [id, entry] of this.held) if (entry.expiresAtMs <= now) this.release(id);
  }

  private release(id: number): void {
    const entry = this.held.get(id);
    if (!entry) return;
    this.held.delete(id);
    this.heldChars -= entry.value.length;
  }
}
