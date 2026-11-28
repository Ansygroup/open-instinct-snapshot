// Copyright (c) the project owner
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync, closeSync, existsSync, ftruncateSync, fsyncSync, fstatSync, mkdirSync, openSync,
  readFileSync, readSync, rmSync, statSync, writeSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export interface JournalEvent<T = unknown> {
  readonly seq: number;
  readonly atMs: number;
  readonly type: string;
  readonly data: T;
  readonly previousHash: string;
  readonly hash: string;
}

export const GENESIS_HASH = "0".repeat(64);
const EVENT_TYPE = /^[a-z][a-z0-9_.-]{0,95}$/;
const HASH = /^[a-f0-9]{64}$/;

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function toStableJson(value: unknown, seen = new Set<object>()): JsonValue | undefined {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Audit data contains a non-finite number");
    return value;
  }
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") throw new TypeError("Audit data must be JSON values");
  if (seen.has(value)) throw new TypeError("Audit data may not be circular");
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError("Audit arrays must be plain arrays");
      return value.map(child => toStableJson(child, seen) ?? null);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError("Audit objects must be plain JSON objects");
    const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new TypeError("Audit data has an unsafe key");
      const child = toStableJson((value as Record<string, unknown>)[key], seen);
      if (child !== undefined) result[key] = child;
    }
    return result;
  } finally {
    seen.delete(value);
  }
}

export function canonicalJson(value: unknown): string {
  const stable = toStableJson(value);
  if (stable === undefined) throw new TypeError("Audit data may not be undefined");
  return JSON.stringify(stable);
}

export function hashJournalEvent(input: Omit<JournalEvent, "hash">): string {
  const material = `${input.previousHash}\n${input.seq}\n${input.atMs}\n${input.type}\n${canonicalJson(input.data)}`;
  return createHash("sha256").update(material).digest("hex");
}

function isJournalEvent(value: unknown): value is JournalEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Number.isSafeInteger(row.seq) && Number(row.seq) > 0 && Number.isSafeInteger(row.atMs) && Number(row.atMs) >= 0 &&
    typeof row.type === "string" && EVENT_TYPE.test(row.type) && typeof row.previousHash === "string" && HASH.test(row.previousHash) &&
    typeof row.hash === "string" && HASH.test(row.hash) && Object.hasOwn(row, "data");
}

/** Single-writer, append-only JSONL journal with a verified SHA-256 previous-hash chain. */
export class FileJournal {
  readonly directory: string;
  readonly filePath: string;
  readonly #lockPath: string;
  readonly #lockToken = `${process.pid}:${randomUUID()}`;
  readonly #events: JournalEvent[] = [];
  #closed = false;

  constructor(directory: string, fileName = "assistant-events.jsonl") {
    this.directory = resolve(directory);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.jsonl$/.test(fileName)) throw new TypeError("Invalid journal filename");
    this.filePath = resolve(this.directory, fileName);
    if (!this.filePath.startsWith(`${this.directory}/`)) throw new TypeError("Journal path escaped its private directory");
    this.#lockPath = `${this.filePath}.lock`;
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    chmodSync(this.directory, 0o700);
    this.#acquireLock();
    try {
      if (!existsSync(this.filePath)) {
        const fd = openSync(this.filePath, "wx", 0o600);
        closeSync(fd);
      }
      chmodSync(this.filePath, 0o600);
      this.#loadAndVerify();
    } catch (error) {
      this.close();
      throw error;
    }
  }

  get events(): readonly JournalEvent[] { return this.#events.map(event => structuredClone(event)); }
  get tipHash(): string { return this.#events.at(-1)?.hash ?? GENESIS_HASH; }
  get closed(): boolean { return this.#closed; }

  append<T>(type: string, data: T, atMs: number): JournalEvent<T> {
    if (this.#closed) throw new Error("Journal is closed");
    if (!EVENT_TYPE.test(type) || !Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid audit event metadata");
    const stableData = toStableJson(data);
    if (stableData === undefined) throw new TypeError("Audit event data is required");
    const body = {
      seq: this.#events.length + 1,
      atMs,
      type,
      data: stableData,
      previousHash: this.tipHash,
    };
    const event: JournalEvent = { ...body, hash: hashJournalEvent(body) };
    const line = Buffer.from(`${JSON.stringify(event)}\n`, "utf8");
    const fd = openSync(this.filePath, "a", 0o600);
    let originalSize: number | undefined;
    try {
      originalSize = fstatSync(fd).size;
      let offset = 0;
      while (offset < line.length) {
        const written = writeSync(fd, line, offset, line.length - offset);
        if (written <= 0) throw new Error("Audit journal append made no progress");
        offset += written;
      }
      fsyncSync(fd);
    } catch (error) {
      if (originalSize !== undefined) {
        try { ftruncateSync(fd, originalSize); fsyncSync(fd); }
        catch { this.#closed = true; }
      }
      throw error;
    } finally {
      closeSync(fd);
    }
    this.#events.push(structuredClone(event));
    return structuredClone(event) as JournalEvent<T>;
  }

  verify(): { readonly valid: boolean; readonly eventCount: number; readonly tipHash: string; readonly reason?: string } {
    try {
      const raw = readFileSync(this.filePath, "utf8");
      if (raw && !raw.endsWith("\n")) throw new Error("Audit journal has an incomplete final event");
      const lines = raw.split("\n").filter(Boolean);
      const diskEvents: JournalEvent[] = lines.map((line, index) => {
        let value: unknown;
        try { value = JSON.parse(line); } catch { throw new Error(`Corrupt audit event at line ${index + 1}`); }
        if (!isJournalEvent(value)) throw new Error(`Invalid audit event at line ${index + 1}`);
        return value;
      });
      this.#verifyEvents(diskEvents);
      if (canonicalJson(diskEvents) !== canonicalJson(this.#events)) throw new Error("Audit journal changed after it was opened");
      return { valid: true, eventCount: diskEvents.length, tipHash: diskEvents.at(-1)?.hash ?? GENESIS_HASH };
    } catch (error) {
      return { valid: false, eventCount: this.#events.length, tipHash: this.tipHash, reason: error instanceof Error ? error.message : "invalid chain" };
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    try {
      const current = existsSync(this.#lockPath) ? readFileSync(this.#lockPath, "utf8") : "";
      if (current === this.#lockToken) rmSync(this.#lockPath, { force: true });
    } finally {
      try {
        const dirFd = openSync(dirname(this.filePath), "r");
        try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
      } catch { /* directory fsync is not supported on every platform */ }
    }
  }

  #loadAndVerify(): void {
    const fd = openSync(this.filePath, "r+");
    let bytes: Buffer;
    try {
      const size = fstatSync(fd).size;
      bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = readSync(fd, bytes, offset, size - offset, offset);
        if (read === 0) break;
        offset += read;
      }
      if (offset !== size) bytes = bytes.subarray(0, offset);
    } finally { closeSync(fd); }
    if (bytes.length && bytes.at(-1) !== 0x0a) {
      const lastNewline = bytes.lastIndexOf(0x0a);
      const safeLength = lastNewline < 0 ? 0 : lastNewline + 1;
      const repairFd = openSync(this.filePath, "r+");
      try { ftruncateSync(repairFd, safeLength); fsyncSync(repairFd); }
      finally { closeSync(repairFd); }
      bytes = bytes.subarray(0, safeLength);
    }
    const text = bytes.toString("utf8");
    const lines = text.split("\n").filter(Boolean);
    const parsed: JournalEvent[] = [];
    for (let index = 0; index < lines.length; index++) {
      let value: unknown;
      try { value = JSON.parse(lines[index]!); }
      catch { throw new Error(`Corrupt audit event at line ${index + 1}`); }
      if (!isJournalEvent(value)) throw new Error(`Invalid audit event at line ${index + 1}`);
      parsed.push(value);
    }
    this.#verifyEvents(parsed);
    this.#events.push(...parsed.map(event => structuredClone(event)));
  }

  #verifyEvents(events: readonly JournalEvent[]): void {
    let previousHash = GENESIS_HASH;
    let expectedSeq = 1;
    for (const event of events) {
      if (!isJournalEvent(event) || event.seq !== expectedSeq) throw new Error(`Invalid audit sequence at event ${expectedSeq}`);
      if (event.previousHash !== previousHash) throw new Error(`Broken audit previous-hash link at event ${event.seq}`);
      const { hash, ...body } = event;
      if (hashJournalEvent(body) !== hash) throw new Error(`Audit hash mismatch at event ${event.seq}`);
      previousHash = hash;
      expectedSeq += 1;
    }
  }

  #acquireLock(): void {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const fd = openSync(this.#lockPath, "wx", 0o600);
        try { writeSync(fd, this.#lockToken); fsyncSync(fd); } finally { closeSync(fd); }
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const stale = this.#isStaleLock();
        if (!stale || attempt > 0) throw new Error("Assistant state is already open by another writer");
        rmSync(this.#lockPath, { force: true });
      }
    }
  }

  #isStaleLock(): boolean {
    try {
      const lock = readFileSync(this.#lockPath, "utf8");
      const pid = Number(lock.split(":", 1)[0]);
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); return false; }
        catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
      }
      return Date.now() - statSync(this.#lockPath).mtimeMs > 5_000;
    } catch { return true; }
  }
}
