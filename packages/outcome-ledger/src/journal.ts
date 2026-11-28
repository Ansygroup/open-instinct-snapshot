// Copyright (c) the project owner
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import type { WakeEffectRecord } from "./wake-effects.js";
import type { OutcomeTaskRecord } from "./ledger.js";
import type { OwnerPolicyAuditEntry } from "@open-instinct/owner-policy";

export type OutcomeAudit = OwnerPolicyAuditEntry | { kind: string; atMs: number; actor: string; details: Record<string, unknown> };
export type JournalRow = { kind: "task"; task: OutcomeTaskRecord } | { kind: "audit"; entry: OutcomeAudit } | { kind: "effect"; effect: WakeEffectRecord };
export interface JournalFileWrites { readonly writeFileSync: typeof writeFileSync; readonly fsyncSync: typeof fsyncSync }
export interface OutcomeJournal { replay(): Iterable<JournalRow>; append(rows: readonly JournalRow[]): void }
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const segment = /^\d{12}\.jsonl$/;
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

/** A single-writer log of immutable JSONL transaction segments. Commit is atomic publication of a fully synced file. */
export class JsonlOutcomeJournal implements OutcomeJournal {
  #seq: number;
  #poisoned = false;
  #leaseHeld = false;
  readonly #blobs: string;
  readonly #writes: JournalFileWrites;
  readonly #lock: string;
  constructor(readonly directory: string, options: { fs?: Partial<JournalFileWrites> } = {}) {
    this.#writes = { writeFileSync, fsyncSync, ...options.fs };
    this.#lock = join(directory, ".journal-writer");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.#blobs = join(directory, "blobs");
    mkdirSync(this.#blobs, { mode: 0o700, recursive: true });
    this.#seq = this.#validatedFiles().length;
  }
  #files(names = readdirSync(this.directory)) { return names.filter(name => segment.test(name)).sort(); }
  #name(seq: number) { return `${String(seq).padStart(12, "0")}.jsonl`; }
  #validatedFiles(names?: string[]) {
    const files = this.#files(names);
    for (const [i, name] of files.entries()) if (name !== this.#name(i + 1)) throw new Error("Journal sequence gap");
    return files;
  }
  /** Hold the existing journal writer lock across a single-writer service lifetime. */
  acquireWriterLease(): () => void {
    if (this.#leaseHeld) throw new Error("Journal writer lease is already held by this instance");
    try { mkdirSync(this.#lock, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Journal writer lock is held"); throw error; }
    this.#leaseHeld = true;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#leaseHeld = false;
      rmdirSync(this.#lock);
    };
  }
  #locked<T>(operation: () => T): T {
    if (this.#leaseHeld) return operation();
    try { mkdirSync(this.#lock, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Journal writer lock is held"); throw error; }
    try { return operation(); } finally { rmdirSync(this.#lock); }
  }
  #readSnapshot(name: string, segmentCount: number): { through: number; rows: JournalRow[] } {
    const through = Number(name.slice(9, 21));
    const decoded = this.#decode(readFileSync(join(this.directory, name), "utf8"));
    const snapshot = JSON.parse(decoded) as { through: number; rows: unknown[] };
    if (!Number.isSafeInteger(through) || through < 1 || snapshot.through !== through || through > segmentCount || !Array.isArray(snapshot.rows)) {
      throw new Error("Invalid journal snapshot boundary");
    }
    return { through, rows: snapshot.rows.map(row => this.#validate(row)) };
  }
  *replay(options: { full?: boolean } = {}): Iterable<JournalRow> {
    const names = readdirSync(this.directory);
    const files = this.#validatedFiles(names);
    const checkpoints = names.filter(name => /^snapshot-\d{12}\.json$/.test(name)).sort();
    let after = 0;
    if (options.full) {
      // Full verification also checks snapshots that normal replay can skip in favor of a newer checkpoint.
      for (const checkpoint of checkpoints) this.#readSnapshot(checkpoint, files.length);
    } else {
      const checkpoint = checkpoints.at(-1);
      if (checkpoint) {
        const snapshot = this.#readSnapshot(checkpoint, files.length);
        after = snapshot.through;
        yield* snapshot.rows;
      }
    }
    // Segment names are validated above; normalize the common prefix once.
    const dir = join(this.directory, ".");
    const segmentPath = dir.endsWith(sep) ? dir : dir + sep;
    for (let i = after; i < files.length; i++) {
      const text = readFileSync(segmentPath + files[i]!, "utf8");
      if (!text.endsWith("\n")) throw new Error("Incomplete committed journal segment");
      const lineEnd = text.indexOf("\n");
      const envelope = JSON.parse(text.slice(0, lineEnd));
      const body = text.slice(lineEnd + 1, -1);
      if (envelope?.format === "oi-segment-v2" || envelope?.format === "oi-segment-v3") {
        const v3 = envelope.format === "oi-segment-v3";
        if (v3 && envelope.sequence !== i + 1) throw new Error("Journal segment out of order or duplicated");
        if (typeof envelope.digest !== "string" || hash(v3 ? `${i + 1}\n${body}` : body) !== envelope.digest) throw new Error("Journal segment digest mismatch");
        for (const line of body.split("\n")) yield this.#validate(JSON.parse(line));
      } else {
        yield this.#validate(envelope);
        if (body) for (const line of body.split("\n")) yield this.#validate(JSON.parse(line));
      }
    }
  }
  #validate(raw: unknown): JournalRow {
    const row = raw as JournalRow;
    if (!row || (row.kind === "task" ? typeof row.task?.taskId !== "string" || !Array.isArray(row.task.followUps)
        : row.kind === "audit" ? !row.entry || typeof row.entry.actor !== "string"
        : row.kind !== "effect" || typeof row.effect?.key !== "string")) throw new Error("Invalid journal record");
    return row;
  }
  #decode(text: string): string {
    const envelope = JSON.parse(text);
    if (envelope?.format !== "oi-snapshot-v1" || typeof envelope.payload !== "string" || hash(envelope.payload) !== envelope.digest) {
      throw new Error("Journal snapshot digest mismatch");
    }
    return envelope.payload;
  }
  /** Single-writer checkpoint; tasks and effects are compacted, audit order is retained. Old segments are not deleted. */
  writeSnapshot(): number { return this.#locked(() => this.#writeSnapshot()); }
  #writeSnapshot(): number {
    if (this.#poisoned || this.#seq !== this.#files().length) throw new Error("Reopen journal before snapshot");
    if (!this.#seq) return 0;
    const name = `snapshot-${String(this.#seq).padStart(12, "0")}.json`;
    try { this.#decode(readFileSync(join(this.directory, name), "utf8")); return this.#seq; }
    catch (error) { if (!missing(error)) throw error; }
    const tasks = new Map<string, JournalRow>(), effects = new Map<string, JournalRow>();
    const audit: JournalRow[] = [];
    for (const row of this.replay()) {
      if (row.kind === "task") tasks.set(row.task.taskId, row);
      else if (row.kind === "effect") effects.set(row.effect.key, row);
      else audit.push(row);
    }
    const payload = JSON.stringify({ through: this.#seq, rows: [...tasks.values(), ...effects.values(), ...audit] });
    this.#publish(this.directory, name, JSON.stringify({ format: "oi-snapshot-v1", digest: hash(payload), payload }));
    return this.#seq;
  }
  append(rows: readonly JournalRow[]): void {
    if (!rows.length) return;
    if (this.#poisoned) throw new Error("Reopen journal after an uncertain write");
    this.#locked(() => {
      const sequence = this.#seq + 1;
      const name = this.#name(sequence);
      if (existsSync(join(this.directory, name))) throw new Error("Stale journal writer; reopen before appending");
      const body = rows.map(row => JSON.stringify(row)).join("\n");
      const header = JSON.stringify({ format: "oi-segment-v3", sequence, digest: hash(`${sequence}\n${body}`) });
      try { this.#publish(this.directory, name, `${header}\n${body}\n`); }
      catch (error) { this.#poisoned = true; throw error; }
      this.#seq = sequence;
    });
  }
  #publish(dir: string, name: string, text: string): void {
    const tmp = join(dir, `.pending-${randomUUID()}`);
    const fd = openSync(tmp, "wx", 0o600);
    try {
      try { this.#writes.writeFileSync(fd, text, "utf8"); this.#writes.fsyncSync(fd); } finally { closeSync(fd); }
      linkSync(tmp, join(dir, name)); // never clobber an existing committed segment
      const directory = openSync(dir, "r");
      try { this.#writes.fsyncSync(directory); } finally { closeSync(directory); }
    } finally { unlinkSync(tmp); }
  }
  /** Backing storage for eval-harness ContentHashArtifactStore; its ref and data formats are unchanged. */
  persistBlob(blob: { ref: string; data: string }): void {
    if (blob.ref !== `sha256:${hash(blob.data)}`) throw new Error("Blob digest mismatch");
    const name = blob.ref.slice(7);
    this.#locked(() => {
      if (this.readBlob(blob.ref) === undefined) this.#publish(this.#blobs, name, blob.data);
    });
  }
  readBlob(ref: string): string | undefined {
    if (!/^sha256:[0-9a-f]{64}$/.test(ref)) throw new Error("Invalid blob reference");
    try {
      const data = readFileSync(join(this.#blobs, ref.slice(7)), "utf8");
      if (`sha256:${hash(data)}` !== ref) throw new Error("Blob digest mismatch");
      return data;
    } catch (error) { if (missing(error)) return undefined; throw error; }
  }
}
