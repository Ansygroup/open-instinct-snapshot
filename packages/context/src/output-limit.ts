// Copyright (c) the project owner
// Modified for open-instinct. Original byte-budget shaping; no Headroom code is copied.

import { wrapUntrusted } from "@open-instinct/core";

export const DEFAULT_CONTEXT_OUTPUT_MAX_BYTES = 32 * 1024;
export const MIN_CONTEXT_OUTPUT_MAX_BYTES = 512;
export const MAX_CONTEXT_OUTPUT_MAX_BYTES = 256 * 1024;
const MAX_SHRINK_DEPTH = 12;
const MAX_SHRINK_CHILDREN = 500;
const TRUNCATION_SUFFIX = " …[truncated]";
const SOURCE_LABEL = "Context.dev web answer";

export interface ContextAnswerForOutputLimit {
  partial?: boolean;
  json_content: Record<string, unknown>;
  sources: string[];
}

export interface LimitedContextOutput {
  /** Complete, wrapped text returned to the model; outputBytes counts this wrapper too. */
  text: string;
  originalBytes: number;
  outputBytes: number;
  maxBytes: number;
  truncated: boolean;
  keptSources: number;
  omittedSources: number;
  omittedFields: number;
  nestedContentTruncated: boolean;
}

export function assertContextOutputMaxBytes(maxBytes: number): number {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < MIN_CONTEXT_OUTPUT_MAX_BYTES || maxBytes > MAX_CONTEXT_OUTPUT_MAX_BYTES) {
    throw new RangeError(`maxBytes must be an integer from ${MIN_CONTEXT_OUTPUT_MAX_BYTES} to ${MAX_CONTEXT_OUTPUT_MAX_BYTES}`);
  }
  return maxBytes;
}

function outputText(value: Record<string, unknown>, label: string): string {
  const json = JSON.stringify(value, null, 2);
  if (typeof json !== "string") throw new TypeError("Context answer cannot be serialized as JSON");
  return wrapUntrusted(json, label);
}

function outputBytes(value: Record<string, unknown>, label: string): number {
  return Buffer.byteLength(outputText(value, label), "utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function withField(record: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  return Object.fromEntries([...Object.entries(record), [key, value]]);
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Return the largest code-point-safe prefix that fits in the fully wrapped result.
 * The callback measures the complete envelope, not just the candidate leaf string.
 */
function shortenString(value: string, fits: (candidate: string) => boolean): string | undefined {
  // No more than the global byte ceiling can survive a successful candidate.
  // Bound the temporary code-point array even when the provider returned a huge string.
  let boundedPrefix = value.slice(0, MAX_CONTEXT_OUTPUT_MAX_BYTES);
  if (boundedPrefix.length > 0) {
    const lastCodeUnit = boundedPrefix.charCodeAt(boundedPrefix.length - 1);
    if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) boundedPrefix = boundedPrefix.slice(0, -1);
  }
  const points = Array.from(boundedPrefix);
  let low = 0;
  let high = points.length;
  let best: string | undefined;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = `${points.slice(0, middle).join("")}${TRUNCATION_SUFFIX}`;
    if (fits(candidate)) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (best !== undefined) return best;
  return fits("…") ? "…" : undefined;
}

/**
 * Keep complete values when possible; otherwise retain a deterministic prefix of
 * object keys/array items and shrink strings only at Unicode code-point boundaries.
 */
function shrinkValue(value: unknown, fits: (candidate: unknown) => boolean, depth = 0): unknown | undefined {
  if (fits(value)) return value;
  if (depth >= MAX_SHRINK_DEPTH) return undefined;

  if (typeof value === "string") return shortenString(value, fits);

  if (Array.isArray(value)) {
    const result: unknown[] = [];
    for (const item of value.slice(0, MAX_SHRINK_CHILDREN)) {
      if (fits([...result, item])) {
        result.push(item);
        continue;
      }
      const partial = shrinkValue(item, (candidate) => fits([...result, candidate]), depth + 1);
      if (partial !== undefined) result.push(partial);
    }
    return result.length > 0 ? result : undefined;
  }

  if (isRecord(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value).slice(0, MAX_SHRINK_CHILDREN)) {
      if (fits(withField(result, key, item))) {
        result[key] = item;
        continue;
      }
      const partial = shrinkValue(item, (candidate) => fits(withField(result, key, candidate)), depth + 1);
      if (partial !== undefined) result[key] = partial;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }

  return undefined;
}

function makeLimitedPayload(
  answer: ContextAnswerForOutputLimit,
  maxBytes: number,
  originalBytes: number,
  jsonContent: Record<string, unknown>,
  sources: string[],
): Record<string, unknown> {
  return {
    partial: true,
    json_content: jsonContent,
    sources,
    truncation: {
      reason: "tool_output_byte_limit",
      max_bytes: maxBytes,
      original_bytes: originalBytes,
      omitted_sources: Math.max(0, answer.sources.length - sources.length),
      omitted_fields: Math.max(0, Object.keys(answer.json_content).length - Object.keys(jsonContent).length),
      nested_content_truncated: true,
    },
  };
}

/**
 * Bound a Context.dev-style tool result in UTF-8 bytes, including the untrusted-data
 * wrapper. Source URLs are considered before answer fields and are never partially
 * cut: an URL is either preserved whole or counted as omitted. The local algorithm
 * is original Open Instinct code; Headroom is credited only as an output-shaping
 * design reference.
 */
export function limitContextAnswer(
  answer: ContextAnswerForOutputLimit,
  options: { maxBytes?: number; sourceLabel?: string } = {},
): LimitedContextOutput {
  const maxBytes = assertContextOutputMaxBytes(options.maxBytes ?? DEFAULT_CONTEXT_OUTPUT_MAX_BYTES);
  const label = options.sourceLabel ?? SOURCE_LABEL;
  if (!isRecord(answer.json_content) || !Array.isArray(answer.sources) || !answer.sources.every((source) => typeof source === "string")) {
    throw new TypeError("Context answer must contain object json_content and string source URLs");
  }

  const original: Record<string, unknown> = {
    ...(answer.partial === true ? { partial: true } : {}),
    json_content: answer.json_content,
    sources: answer.sources,
  };
  const originalText = outputText(original, label);
  const originalByteCount = Buffer.byteLength(originalText, "utf8");
  if (originalByteCount <= maxBytes) {
    return {
      text: originalText,
      originalBytes: originalByteCount,
      outputBytes: originalByteCount,
      maxBytes,
      truncated: false,
      keptSources: answer.sources.length,
      omittedSources: 0,
      omittedFields: 0,
      nestedContentTruncated: false,
    };
  }

  let jsonContent: Record<string, unknown> = {};
  let sources: string[] = [];
  let payload = makeLimitedPayload(answer, maxBytes, originalByteCount, jsonContent, sources);
  const fitsPayload = (candidate: Record<string, unknown>) => outputBytes(candidate, label) <= maxBytes;
  if (!fitsPayload(payload)) throw new RangeError("maxBytes is too small for the bounded output envelope");

  // Keep complete URLs first; an oversized URL is omitted as a whole, never sliced.
  for (const source of answer.sources.slice(0, MAX_SHRINK_CHILDREN)) {
    const next = [...sources, source];
    const candidate = makeLimitedPayload(answer, maxBytes, originalByteCount, jsonContent, next);
    if (fitsPayload(candidate)) {
      sources = next;
      payload = candidate;
    }
  }

  let nestedContentTruncated = false;
  for (const [key, value] of Object.entries(answer.json_content).slice(0, MAX_SHRINK_CHILDREN)) {
    const candidateValue = shrinkValue(value, (nextValue) => {
      const nextContent = withField(jsonContent, key, nextValue) as Record<string, unknown>;
      return fitsPayload(makeLimitedPayload(answer, maxBytes, originalByteCount, nextContent, sources));
    });
    if (candidateValue === undefined) continue;
    if (!sameJson(value, candidateValue)) nestedContentTruncated = true;
    jsonContent = withField(jsonContent, key, candidateValue) as Record<string, unknown>;
    payload = makeLimitedPayload(answer, maxBytes, originalByteCount, jsonContent, sources);
  }

  // Keep the indicator truthful after all bounded fields have been considered.
  const finalPayload = {
    ...payload,
    truncation: {
      ...(payload.truncation as Record<string, unknown>),
      nested_content_truncated: nestedContentTruncated,
    },
  };
  const text = outputText(finalPayload, label);
  const finalBytes = Buffer.byteLength(text, "utf8");
  if (finalBytes > maxBytes) throw new Error("Output limiter exceeded its configured byte budget");

  return {
    text,
    originalBytes: originalByteCount,
    outputBytes: finalBytes,
    maxBytes,
    truncated: true,
    keptSources: sources.length,
    omittedSources: answer.sources.length - sources.length,
    omittedFields: Object.keys(answer.json_content).length - Object.keys(jsonContent).length,
    nestedContentTruncated,
  };
}
