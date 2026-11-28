// Copyright (c) the project owner

import { createHash } from "node:crypto";

export const MAX_APPROVAL_ARGUMENT_BYTES = 64 * 1024;
const MAX_APPROVAL_DEPTH = 20;
const MAX_APPROVAL_NODES = 5_000;
const MAX_APPROVAL_STRING_CHARS = 16_384;
const MAX_APPROVAL_KEY_CHARS = 256;

interface CanonicalBudget {
  nodes: number;
  bytes: number;
}

function countBytes(value: string, budget: CanonicalBudget): string {
  budget.bytes += Buffer.byteLength(value, "utf8");
  if (budget.bytes > MAX_APPROVAL_ARGUMENT_BYTES) {
    throw new RangeError(`Approval arguments exceed ${MAX_APPROVAL_ARGUMENT_BYTES} bytes`);
  }
  return value;
}

function canonical(value: unknown, ancestors: Set<object>, depth: number, budget: CanonicalBudget): string {
  budget.nodes += 1;
  if (budget.nodes > MAX_APPROVAL_NODES) throw new RangeError("Approval arguments contain too many values");
  if (depth > MAX_APPROVAL_DEPTH) throw new RangeError("Approval arguments are nested too deeply");

  if (value === null) return countBytes("null", budget);
  if (typeof value === "string") {
    if (value.length > MAX_APPROVAL_STRING_CHARS) throw new RangeError("Approval argument string is too long");
    return countBytes(JSON.stringify(value), budget);
  }
  if (typeof value === "boolean") return countBytes(value ? "true" : "false", budget);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Approval arguments must contain only finite numbers");
    return countBytes(Object.is(value, -0) ? "-0" : String(value), budget);
  }
  if (typeof value !== "object") throw new TypeError("Approval arguments must be bounded JSON values");

  const objectValue = value as object;
  if (ancestors.has(objectValue)) throw new TypeError("Approval arguments must not contain cycles");
  ancestors.add(objectValue);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError("Approval argument arrays must be plain arrays");
      if (value.length > MAX_APPROVAL_NODES) throw new RangeError("Approval argument array is too long");
      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.length !== value.length + 1 || !ownKeys.includes("length")) {
        throw new TypeError("Approval argument arrays must not have extra properties or symbols");
      }
      countBytes("[", budget);
      const items: string[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) throw new TypeError("Approval argument arrays must not contain holes");
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
          throw new TypeError("Approval argument arrays must contain enumerable data values");
        }
        if (index > 0) countBytes(",", budget);
        items.push(canonical(descriptor.value, ancestors, depth + 1, budget));
      }
      countBytes("]", budget);
      return `[${items.join(",")}]`;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Approval argument objects must be plain objects");
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.some((key) => typeof key !== "string")) throw new TypeError("Approval argument objects must not contain symbol keys");
    if (ownKeys.length > MAX_APPROVAL_NODES) throw new RangeError("Approval argument object has too many fields");
    const keys = (ownKeys as string[]).sort();
    countBytes("{", budget);
    const entries: string[] = [];
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!;
      if (key.length > MAX_APPROVAL_KEY_CHARS) throw new RangeError("Approval argument field name is too long");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
        throw new TypeError("Approval argument objects must contain enumerable data values");
      }
      if (index > 0) countBytes(",", budget);
      const encodedKey = countBytes(JSON.stringify(key), budget);
      countBytes(":", budget);
      entries.push(`${encodedKey}:${canonical(descriptor.value, ancestors, depth + 1, budget)}`);
    }
    countBytes("}", budget);
    return `{${entries.join(",")}}`;
  } finally {
    ancestors.delete(objectValue);
  }
}

/**
 * Compute a stable, one-way request fingerprint for an approval. Object key order is ignored,
 * non-JSON/prototype/accessor values fail closed, and the retained approval record need not
 * store the original potentially sensitive argument values.
 */
export function approvalRequestDigest(args: unknown): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new TypeError("Approval arguments must be a plain object");
  }
  const budget: CanonicalBudget = { nodes: 0, bytes: 0 };
  const serialized = canonical(args, new Set(), 0, budget);
  return `sha256:${createHash("sha256").update(serialized, "utf8").digest("hex")}`;
}
