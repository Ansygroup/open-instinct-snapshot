// Copyright (c) the project owner

import { createHash } from "node:crypto";
import type { OrchestraEvent } from "@open-instinct/agent-orchestra";

export interface ArtifactRef {
  readonly __artifactRef: `sha256:${string}`;
  readonly byteLength: number;
  readonly contentType: "text/plain" | "application/json";
  readonly preview: string;
}

export interface StoredArtifact {
  readonly ref: `sha256:${string}`;
  readonly byteLength: number;
  readonly contentType: "text/plain" | "application/json";
  readonly data: string;
}

export function isArtifactRef(value: unknown): value is ArtifactRef {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.__artifactRef === "string" &&
    candidate.__artifactRef.startsWith("sha256:") &&
    typeof candidate.byteLength === "number" &&
    typeof candidate.preview === "string"
  );
}

/**
 * Content-addressed blob store keeping large tool outputs, HTML dumps, and documents
 * outside of `OrchestraEvent` payloads while preserving deterministic replay.
 */
export class ContentHashArtifactStore {
  private readonly blobs = new Map<`sha256:${string}`, StoredArtifact>();

  constructor(private readonly backing?: { persistBlob(blob: StoredArtifact): void; readBlob(ref: string): string | undefined }) {}

  public get size(): number {
    return this.blobs.size;
  }

  public get totalBytes(): number {
    let sum = 0;
    for (const blob of this.blobs.values()) {
      sum += blob.byteLength;
    }
    return sum;
  }

  public putText(text: string, previewChars = 96): ArtifactRef {
    const buf = Buffer.from(text, "utf8");
    const digest = createHash("sha256").update(buf).digest("hex");
    const ref: `sha256:${string}` = `sha256:${digest}`;
    if (!this.blobs.has(ref)) {
      const blob: StoredArtifact = {
        ref,
        byteLength: buf.byteLength,
        contentType: "text/plain",
        data: text,
      };
      this.backing?.persistBlob(blob);
      this.blobs.set(ref, blob);
    }
    const preview = text.length > previewChars ? `${text.slice(0, previewChars)}...` : text;
    return {
      __artifactRef: ref,
      byteLength: buf.byteLength,
      contentType: "text/plain",
      preview,
    };
  }

  public putJson(value: unknown, previewChars = 96): ArtifactRef {
    const serialized = JSON.stringify(value);
    const buf = Buffer.from(serialized, "utf8");
    const digest = createHash("sha256").update(buf).digest("hex");
    const ref: `sha256:${string}` = `sha256:${digest}`;
    if (!this.blobs.has(ref)) {
      const blob: StoredArtifact = {
        ref,
        byteLength: buf.byteLength,
        contentType: "application/json",
        data: serialized,
      };
      this.backing?.persistBlob(blob);
      this.blobs.set(ref, blob);
    }
    const preview =
      serialized.length > previewChars ? `${serialized.slice(0, previewChars)}...` : serialized;
    return {
      __artifactRef: ref,
      byteLength: buf.byteLength,
      contentType: "application/json",
      preview,
    };
  }

  public get(ref: `sha256:${string}`): StoredArtifact | undefined {
    return this.blobs.get(ref);
  }

  public resolveValue(value: unknown): unknown {
    if (isArtifactRef(value)) {
      const data = this.blobs.get(value.__artifactRef)?.data ?? this.backing?.readBlob(value.__artifactRef);
      if (data === undefined) return value;
      return value.contentType === "application/json" ? JSON.parse(data) : data;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.resolveValue(item));
    }
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = this.resolveValue(v);
      }
      return out;
    }
    return value;
  }
}

export interface ExternalizeOptions {
  /** Strings or nested payload fields strictly exceeding this UTF-8 byte threshold are externalized (default 512). */
  maxInlineBytes?: number;
  previewChars?: number;
}

function externalizeFieldValue(
  value: unknown,
  store: ContentHashArtifactStore,
  maxInlineBytes: number,
  previewChars: number,
): unknown {
  if (typeof value === "string") {
    const bytes = Buffer.byteLength(value, "utf8");
    if (bytes > maxInlineBytes) {
      return store.putText(value, previewChars);
    }
    return value;
  }
  if (Array.isArray(value)) {
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, "utf8") > maxInlineBytes) {
      return store.putJson(value, previewChars);
    }
    return value;
  }
  if (value && typeof value === "object" && !isArtifactRef(value)) {
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, "utf8") > maxInlineBytes) {
      return store.putJson(value, previewChars);
    }
    return value;
  }
  return value;
}

/**
 * Replaces oversized payload fields (`outputPreview`, `value`, `finalOutput`, `summary`, etc.)
 * on `OrchestraEvent` entries with compact `ArtifactRef` pointers backed by `store`.
 */
export function externalizeEventArtifacts(
  events: readonly OrchestraEvent[],
  store: ContentHashArtifactStore,
  options: ExternalizeOptions = {},
): OrchestraEvent[] {
  const maxInlineBytes = options.maxInlineBytes ?? 512;
  const previewChars = options.previewChars ?? 96;

  return events.map((event) => {
    const shallowPayload: Record<string, unknown> = {};
    let changed = false;
    for (const [k, v] of Object.entries(event.payload as unknown as Record<string, unknown>)) {
      // Preserve structural identifiers and metrics inline
      if (
        k === "workerId" ||
        k === "role" ||
        k === "toolName" ||
        k === "status" ||
        k === "tokensUsed" ||
        k === "toolCallsUsed" ||
        k === "wallTimeMs" ||
        k === "key" ||
        k === "version"
      ) {
        shallowPayload[k] = v;
        continue;
      }
      const next = externalizeFieldValue(v, store, maxInlineBytes, previewChars);
      if (next !== v) changed = true;
      shallowPayload[k] = next;
    }
    if (!changed) return event;
    return {
      ...event,
      payload: shallowPayload as unknown as OrchestraEvent["payload"],
    } as OrchestraEvent;
  });
}

/**
 * Restores externalized `ArtifactRef` pointers inside `OrchestraEvent[]` for deep inspection or checkers.
 */
export function hydrateEventArtifacts(
  events: readonly OrchestraEvent[],
  store: ContentHashArtifactStore,
): OrchestraEvent[] {
  return events.map((event) => ({
    ...event,
    payload: store.resolveValue(event.payload) as OrchestraEvent["payload"],
  })) as OrchestraEvent[];
}
