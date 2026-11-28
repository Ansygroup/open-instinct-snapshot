// Copyright (c) the project owner

import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { MemoryFact, MemoryPersistenceBackend, MemorySnapshot } from "./types.js";

function hydrateFact(f: MemoryFact): MemoryFact {
  const fallbackTs = f.createdAt || new Date(0).toISOString();
  return {
    ...f,
    highImpact: Boolean(f.highImpact),
    lastVerifiedAt: typeof f.lastVerifiedAt === "string" ? f.lastVerifiedAt : fallbackTs,
    needsReverify: Boolean(f.needsReverify),
    provenance: f.provenance
      ? { ...f.provenance }
      : { timestamp: fallbackTs, speaker: "owner" },
    history: Array.isArray(f.history)
      ? f.history.map((h) => ({
          ...h,
          ...(h.provenance ? { provenance: { ...h.provenance } } : {}),
          ...(h.relatedFactIds ? { relatedFactIds: [...h.relatedFactIds] } : {}),
        }))
      : [],
    tags: Array.isArray(f.tags) ? [...f.tags] : [],
    supersedesIds: Array.isArray(f.supersedesIds) ? [...f.supersedesIds] : [],
  };
}

/**
 * Atomic JSON-file persistence backend for MemoryStore.
 * Writes to a uniquely named sibling temp file, fsyncs it, then renames over `<filePath>`.
 */
export class JsonFileMemoryBackend implements MemoryPersistenceBackend {
  public readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  load(): MemorySnapshot | undefined {
    if (!existsSync(this.filePath)) {
      return undefined;
    }
    const raw = readFileSync(this.filePath, "utf8").trim();
    if (!raw) {
      return undefined;
    }
    let parsed: Partial<MemorySnapshot>;
    try {
      parsed = JSON.parse(raw) as Partial<MemorySnapshot>;
    } catch {
      throw new Error(`Memory file "${this.filePath}" is not valid JSON. Preserve a copy before restoring or repairing it.`);
    }
    if (parsed.version !== 1 || !Array.isArray(parsed.facts)) {
      throw new Error(`Memory file "${this.filePath}" does not match snapshot version 1 (expected a facts array). Preserve a copy before restoring or repairing it.`);
    }
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date(0).toISOString(),
      facts: parsed.facts.map((f) => hydrateFact(f)),
    };
  }

  save(snapshot: MemorySnapshot): void {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${randomUUID()}`;
    const payload = JSON.stringify(snapshot, null, 2) + "\n";
    const fd = openSync(tmpPath, "wx", 0o600);
    try {
      try {
        writeSync(fd, payload, 0, "utf8");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      // A failed write/rename must not replace the last good snapshot or leave a
      // partial sibling that could be mistaken for current state during recovery.
      try {
        unlinkSync(tmpPath);
      } catch {
        // The temp may already have been moved or removed.
      }
      throw error;
    }
  }
}

/**
 * In-memory persistence backend useful for isolated tests.
 */
export class InMemoryBackend implements MemoryPersistenceBackend {
  private snapshot: MemorySnapshot | undefined;

  load(): MemorySnapshot | undefined {
    if (!this.snapshot) return undefined;
    return JSON.parse(JSON.stringify(this.snapshot)) as MemorySnapshot;
  }

  save(snapshot: MemorySnapshot): void {
    this.snapshot = JSON.parse(JSON.stringify(snapshot)) as MemorySnapshot;
  }
}
