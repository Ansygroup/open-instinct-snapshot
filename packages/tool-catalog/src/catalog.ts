// Copyright (c) the project owner
import { createHash } from "node:crypto";

export type CatalogRiskLevel = "low" | "medium" | "high" | "critical";
export type CatalogApprovalRequirement = "none" | "high_risk" | "always";
export type CatalogTrustTier = "owner" | "staff" | "partner" | "family" | "friend" | "contact" | "stranger";
export type CatalogJsonValue = null | boolean | number | string | readonly CatalogJsonValue[] | { readonly [key: string]: CatalogJsonValue };

/** Metadata only: executable callbacks and provider credentials are deliberately not representable. */
export interface ToolManifestInput {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly riskLevel: CatalogRiskLevel;
  readonly requiredTier: CatalogTrustTier;
  readonly approvalRequirement: CatalogApprovalRequirement;
  readonly readOnly: boolean;
  readonly capabilities: readonly string[];
  readonly tags?: readonly string[];
  readonly source?: "builtin" | "workspace" | "external";
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface RegisteredToolManifest extends ToolManifestInput {
  readonly tags: readonly string[];
  readonly source: "builtin" | "workspace" | "external";
  readonly digest: string;
}

export interface CatalogSearchOptions {
  readonly category?: string;
  readonly riskLevel?: CatalogRiskLevel;
  readonly capability?: string;
  readonly readOnly?: boolean;
  readonly limit?: number;
  /** Continue after a key previously returned by the same query/filters. */
  readonly cursor?: string;
}

export interface CatalogSnapshot {
  readonly format: "oi-tool-catalog-v1";
  readonly revision: number;
  readonly digest: string;
  readonly tools: readonly RegisteredToolManifest[];
}

const ID = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
const VERSION = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const TOKEN = /^[a-z][a-z0-9._:-]{0,63}$/;
const FIELD_SET = new Set(["id", "version", "title", "description", "category", "riskLevel", "requiredTier", "approvalRequirement", "readOnly", "capabilities", "tags", "source", "inputSchema"]);
const RISKS = new Set<CatalogRiskLevel>(["low", "medium", "high", "critical"]);
const APPROVALS = new Set<CatalogApprovalRequirement>(["none", "high_risk", "always"]);
const TIERS = new Set<CatalogTrustTier>(["owner", "staff", "partner", "family", "friend", "contact", "stranger"]);

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, pattern?: RegExp, max = 2_000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || (pattern && !pattern.test(value))) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function uniqueTokens(value: unknown, label: string, min = 0, max = 32): readonly string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new TypeError(`Invalid ${label}`);
  const result = value.map(item => text(item, label, TOKEN, 64));
  if (new Set(result).size !== result.length) throw new TypeError(`Duplicate ${label}`);
  return result;
}
function cloneJson(value: unknown, label: string, depth = 0): CatalogJsonValue {
  if (depth > 16) throw new TypeError(`Too deeply nested ${label}`);
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    if (typeof value === "string" && value.length > 4_096) throw new TypeError(`Oversized ${label}`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`Non-finite ${label}`);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 256) throw new TypeError(`Oversized ${label}`);
    return value.map(child => cloneJson(child, label, depth + 1));
  }
  const source = record(value, label);
  const keys = Object.keys(source);
  if (keys.length > 256) throw new TypeError(`Oversized ${label}`);
  const result: Record<string, CatalogJsonValue> = Object.create(null) as Record<string, CatalogJsonValue>;
  for (const key of keys.sort()) {
    if (!key || key.length > 128 || key === "__proto__" || key === "prototype" || key === "constructor") throw new TypeError(`Unsafe key in ${label}`);
    result[key] = cloneJson(source[key], label, depth + 1);
  }
  return result;
}
function canonical(value: CatalogJsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Readonly<Record<string, CatalogJsonValue>>;
  return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key]!)}`).join(",")}}`;
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
function compareVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return b[i]! - a[i]!;
  return 0;
}
function keyOf(tool: Pick<ToolManifestInput, "id" | "version">): string { return `${tool.id}@${tool.version}`; }
function validate(input: ToolManifestInput): RegisteredToolManifest {
  const row = record(input, "tool manifest");
  for (const key of Object.keys(row)) if (!FIELD_SET.has(key)) throw new TypeError(`Unknown field '${key}' in tool manifest`);
  const id = text(row.id, "tool id", ID, 100);
  const version = text(row.version, "tool version", VERSION, 40);
  const title = text(row.title, "tool title", undefined, 120);
  const description = text(row.description, "tool description", undefined, 2_000);
  const category = text(row.category, "tool category", TOKEN, 64);
  if (!RISKS.has(row.riskLevel as CatalogRiskLevel)) throw new TypeError("Invalid tool riskLevel");
  if (!TIERS.has(row.requiredTier as CatalogTrustTier)) throw new TypeError("Invalid tool requiredTier");
  if (!APPROVALS.has(row.approvalRequirement as CatalogApprovalRequirement)) throw new TypeError("Invalid tool approvalRequirement");
  if (typeof row.readOnly !== "boolean") throw new TypeError("Invalid tool readOnly");
  const capabilities = uniqueTokens(row.capabilities, "capability", 1);
  const tags = uniqueTokens(row.tags ?? [], "tag");
  const sourceValue = row.source ?? "workspace";
  if (sourceValue !== "builtin" && sourceValue !== "workspace" && sourceValue !== "external") throw new TypeError("Invalid tool source");
  const source = sourceValue as RegisteredToolManifest["source"];
  const schema = cloneJson(row.inputSchema, "input schema");
  if (!schema || Array.isArray(schema) || typeof schema !== "object") throw new TypeError("Tool inputSchema must describe a JSON object");
  const objectSchema = schema as Readonly<Record<string, CatalogJsonValue>>;
  if (objectSchema.type !== "object") throw new TypeError("Tool inputSchema must describe a JSON object");
  const properties = objectSchema.properties;
  if (properties !== undefined && (!properties || typeof properties !== "object" || Array.isArray(properties))) throw new TypeError("inputSchema.properties must be an object");
  const propertyMap = (properties ?? {}) as Readonly<Record<string, CatalogJsonValue>>;
  const required = objectSchema.required;
  if (required !== undefined && (!Array.isArray(required) || required.some(item => typeof item !== "string" || !Object.hasOwn(propertyMap, item)))) throw new TypeError("inputSchema.required must reference declared properties");
  const body = { id, version, title, description, category, riskLevel: row.riskLevel as CatalogRiskLevel,
    requiredTier: row.requiredTier as CatalogTrustTier, approvalRequirement: row.approvalRequirement as CatalogApprovalRequirement,
    readOnly: row.readOnly, capabilities, tags, source, inputSchema: objectSchema };
  const digest = `sha256:${createHash("sha256").update(canonical(body as unknown as CatalogJsonValue)).digest("hex")}`;
  return deepFreeze({ ...body, digest });
}

/** Local metadata registry. It does not load code, contact services, or grant execution permission. */
export class ToolCatalog {
  private readonly tools = new Map<string, RegisteredToolManifest>();
  private currentRevision = 0;

  get revision(): number { return this.currentRevision; }

  register(input: ToolManifestInput): RegisteredToolManifest {
    return this.registerMany([input])[0]!;
  }

  /** Validate the whole batch before mutating, so any error leaves the catalog unchanged. */
  registerMany(inputs: readonly ToolManifestInput[]): readonly RegisteredToolManifest[] {
    if (!Array.isArray(inputs) || inputs.length > 1_000) throw new RangeError("Catalog batch must contain at most 1000 manifests");
    const prepared = inputs.map(validate);
    if (this.tools.size + prepared.length > 1_000) throw new RangeError("Tool catalog may contain at most 1000 manifests");
    const seen = new Set<string>();
    for (const tool of prepared) {
      const key = keyOf(tool);
      if (this.tools.has(key) || seen.has(key)) throw new Error(`Tool manifest '${key}' is already registered`);
      seen.add(key);
    }
    for (const tool of prepared) this.tools.set(keyOf(tool), tool);
    if (prepared.length) this.currentRevision++;
    return prepared;
  }

  get(id: string, version: string): RegisteredToolManifest | undefined { return this.tools.get(keyOf({ id, version })); }

  latest(id: string): RegisteredToolManifest | undefined {
    return this.list().filter(tool => tool.id === id).sort((a, b) => compareVersions(a.version, b.version))[0];
  }

  list(options: CatalogSearchOptions = {}): readonly RegisteredToolManifest[] {
    const limit = options.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError("Catalog limit must be 1–100");
    const category = options.category?.toLowerCase();
    const filtered = [...this.tools.values()].filter(tool =>
      (category === undefined || tool.category === category) &&
      (options.riskLevel === undefined || tool.riskLevel === options.riskLevel) &&
      (options.capability === undefined || tool.capabilities.includes(options.capability)) &&
      (options.readOnly === undefined || tool.readOnly === options.readOnly));
    filtered.sort((a, b) => a.id.localeCompare(b.id) || compareVersions(a.version, b.version));
    const start = options.cursor === undefined ? 0 : filtered.findIndex(tool => keyOf(tool) === options.cursor) + 1;
    if (options.cursor !== undefined && start === 0) throw new Error("Catalog cursor does not match the current filters");
    return Object.freeze(filtered.slice(start, start + limit));
  }

  search(query = "", options: CatalogSearchOptions = {}): readonly RegisteredToolManifest[] {
    if (typeof query !== "string" || query.length > 200) throw new TypeError("Search query must be a string of at most 200 characters");
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (terms.length > 8) throw new RangeError("Search query may contain at most 8 terms");
    const limit = options.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError("Catalog limit must be 1–100");
    const category = options.category?.toLowerCase();
    const filtered = [...this.tools.values()].filter(tool => {
      if (category !== undefined && tool.category !== category) return false;
      if (options.riskLevel !== undefined && tool.riskLevel !== options.riskLevel) return false;
      if (options.capability !== undefined && !tool.capabilities.includes(options.capability)) return false;
      if (options.readOnly !== undefined && tool.readOnly !== options.readOnly) return false;
      const corpus = [tool.id, tool.title, tool.description, tool.category, ...tool.tags, ...tool.capabilities].join(" ").toLowerCase();
      return terms.every(term => corpus.includes(term));
    });
    filtered.sort((a, b) => a.id.localeCompare(b.id) || compareVersions(a.version, b.version));
    const start = options.cursor === undefined ? 0 : filtered.findIndex(tool => keyOf(tool) === options.cursor) + 1;
    if (options.cursor !== undefined && start === 0) throw new Error("Catalog cursor does not match the current search");
    return Object.freeze(filtered.slice(start, start + limit));
  }

  snapshot(): CatalogSnapshot {
    const tools = [...this.tools.values()].sort((a, b) => a.id.localeCompare(b.id) || compareVersions(a.version, b.version));
    const digestBody = tools.map(tool => ({ id: tool.id, version: tool.version, digest: tool.digest }));
    const digest = `sha256:${createHash("sha256").update(JSON.stringify(digestBody)).digest("hex")}`;
    return deepFreeze({ format: "oi-tool-catalog-v1" as const, revision: this.currentRevision, digest, tools });
  }
}
