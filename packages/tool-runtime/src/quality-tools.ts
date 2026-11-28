// Copyright (c) the project owner
import type { ToolSpec, AccessibilityNodeRef, BrowserPort } from "./types.js";

export interface LocalDocumentation {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly content: string;
}
export interface DocsLookupHit {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly excerpt: string;
  readonly score: number;
}
export interface DocsLookupPort {
  search(query: string, limit: number): Promise<readonly DocsLookupHit[]> | readonly DocsLookupHit[];
}

const DOC_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const DOC_PATH = /^[A-Za-z0-9._/-]+\.mdx?$/;
const ROLES = new Set<AccessibilityNodeRef["role"]>(["button", "textbox", "link", "heading", "text", "checkbox"]);
const TOKEN = /[\p{L}\p{N}]+/gu;
type SafeBrowserNode = Pick<AccessibilityNodeRef, "ref" | "role" | "name"> & Partial<Pick<AccessibilityNodeRef, "value" | "disabled">>;
interface SafeBrowserSnapshot { url: string; title: string; version: number; totalElements: number; elements: readonly SafeBrowserNode[] }

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function assertOnlyFields(value: Record<string, unknown>, allowed: readonly string[], label: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError(`Unknown ${label} field '${key}'`);
}
function stringArg(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function boundedLimit(value: unknown, fallback: number, max: number): number {
  const limit = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > max) throw new RangeError(`Invalid limit (1–${max})`);
  return Number(limit);
}
function termsOf(text: string): string[] {
  return [...new Set(text.toLocaleLowerCase().match(TOKEN) ?? [])];
}
async function accessibleSnapshot(browser: BrowserPort): Promise<SafeBrowserSnapshot> {
  const raw = object(await browser.snapshot(), "accessibility snapshot");
  const url = stringArg(raw.url, "snapshot URL", 2_000, true);
  const title = stringArg(raw.title, "snapshot title", 500, true);
  if (!Number.isSafeInteger(raw.version) || Number(raw.version) < 0) throw new TypeError("Invalid accessibility snapshot version");
  if (!Array.isArray(raw.elements) || raw.elements.length > 10_000) throw new RangeError("Invalid or oversized accessibility snapshot");
  const elements = raw.elements.map((input, index) => {
    const node = object(input, `accessibility node ${index + 1}`);
    const ref = stringArg(node.ref, "element ref", 32);
    const role = node.role;
    const name = stringArg(node.name, "accessible name", 1_000, true);
    if (!/^@e\d{1,8}$/.test(ref) || !ROLES.has(role as InspectRole)) throw new TypeError("Invalid accessibility node ref or role");
    const value = node.value === undefined ? undefined : stringArg(node.value, "accessible value", 2_000, true);
    if (node.disabled !== undefined && typeof node.disabled !== "boolean") throw new TypeError("Invalid disabled state");
    return Object.freeze({ ref, role: role as InspectRole, name, ...(value !== undefined ? { value } : {}), ...(node.disabled !== undefined ? { disabled: node.disabled as boolean } : {}) });
  });
  return { url, title, version: Number(raw.version), totalElements: elements.length, elements: Object.freeze(elements) };
}
function excerptAt(content: string, term: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  if (flat.length <= 280) return flat;
  const at = flat.toLocaleLowerCase().indexOf(term);
  const start = Math.max(0, Math.min(flat.length - 280, at < 0 ? 0 : at - 80));
  return `${start ? "…" : ""}${flat.slice(start, start + 280)}${start + 280 < flat.length ? "…" : ""}`;
}

/** Immutable local index; it never performs filesystem or network I/O. */
export class InMemoryDocsIndex implements DocsLookupPort {
  private readonly documents: readonly LocalDocumentation[];

  constructor(documents: readonly LocalDocumentation[]) {
    if (!Array.isArray(documents) || documents.length > 500) throw new RangeError("Docs index accepts at most 500 local documents");
    const ids = new Set<string>();
    this.documents = Object.freeze(documents.map(input => {
      const row = object(input, "local documentation");
      assertOnlyFields(row, ["id", "path", "title", "content"], "document");
      const id = stringArg(row.id, "document ID", 64);
      const path = stringArg(row.path, "document path", 240);
      const title = stringArg(row.title, "document title", 160);
      const content = stringArg(row.content, "document content", 128_000, true);
      if (!DOC_ID.test(id) || ids.has(id)) throw new TypeError(`Invalid or duplicate local document ID '${id}'`);
      if (!DOC_PATH.test(path) || path.startsWith("/") || path.split("/").some(part => part === "." || part === "..")) throw new TypeError(`Invalid local document path '${path}'`);
      ids.add(id);
      return Object.freeze({ id, path, title, content });
    }));
  }

  search(query: string, limit: number): readonly DocsLookupHit[] {
    const terms = termsOf(query);
    if (!terms.length) return [];
    const hits = this.documents.flatMap(document => {
      const title = document.title.toLocaleLowerCase();
      const path = document.path.toLocaleLowerCase();
      const content = document.content.toLocaleLowerCase();
      if (!terms.every(term => title.includes(term) || path.includes(term) || content.includes(term))) return [];
      const score = terms.reduce((total, term) => total + (title.includes(term) ? 4 : 0) + (path.includes(term) ? 2 : 0) + (content.includes(term) ? 1 : 0), 0);
      return [{ id: document.id, path: document.path, title: document.title, excerpt: excerptAt(document.content, terms[0]!), score }];
    });
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return Object.freeze(hits.slice(0, limit).map(hit => Object.freeze(hit)));
  }
}

export interface DocsLookupArgs { readonly query: string; readonly limit?: number }
export interface DocsLookupOutput { readonly query: string; readonly results: readonly DocsLookupHit[] }
export function createDocsLookupTool(index: DocsLookupPort): ToolSpec<DocsLookupArgs, DocsLookupOutput> {
  return Object.freeze({ name: "docs.lookup", description: "Search a bounded local documentation index without network access.", riskLevel: "low", requiredTier: "owner",
    budgetCostUsd: 0, approvalRequirement: "none", execute: async (raw: DocsLookupArgs) => {
      const args = object(raw, "docs lookup arguments");
      assertOnlyFields(args, ["query", "limit"], "docs lookup");
      const query = stringArg(args.query, "query", 200);
      const terms = termsOf(query);
      if (!terms.length || terms.length > 8) throw new TypeError("Invalid query: use 1–8 search terms");
      const limit = boundedLimit(args.limit, 5, 10);
      const rows = await index.search(query, limit);
      if (!Array.isArray(rows)) throw new TypeError("Docs lookup port returned an invalid result list");
      const results = rows.slice(0, limit).map(input => {
        const hit = object(input, "docs lookup result");
        assertOnlyFields(hit, ["id", "path", "title", "excerpt", "score"], "docs result");
        const id = stringArg(hit.id, "document ID", 64);
        const path = stringArg(hit.path, "document path", 240);
        const title = stringArg(hit.title, "document title", 160);
        const excerpt = stringArg(hit.excerpt, "document excerpt", 280, true);
        if (!DOC_ID.test(id) || !DOC_PATH.test(path) || path.startsWith("/") || path.split("/").some(part => part === "." || part === "..")) throw new TypeError("Docs lookup port returned a non-local path");
        if (typeof hit.score !== "number" || !Number.isFinite(hit.score) || hit.score < 0) throw new TypeError("Docs lookup port returned an invalid score");
        return Object.freeze({ id, path, title, excerpt, score: hit.score });
      });
      return Object.freeze({ query, results: Object.freeze(results) });
    } });
}

export type InspectRole = AccessibilityNodeRef["role"];
export interface BrowserInspectArgs { readonly query?: string; readonly role?: InspectRole; readonly limit?: number }
export interface BrowserInspectOutput { readonly url: string; readonly title: string; readonly version: number; readonly totalElements: number; readonly elements: readonly SafeBrowserNode[] }
export function createBrowserInspectTool(browser: BrowserPort): ToolSpec<BrowserInspectArgs, BrowserInspectOutput> {
  return Object.freeze({ name: "browser.inspect", description: "Read a bounded accessibility snapshot from the injected browser port.", riskLevel: "low", requiredTier: "owner",
    budgetCostUsd: 0, approvalRequirement: "none", execute: async (raw: BrowserInspectArgs) => {
      const args = object(raw, "browser inspect arguments");
      assertOnlyFields(args, ["query", "role", "limit"], "browser inspect");
      const query = args.query === undefined ? "" : stringArg(args.query, "query", 160, true).toLocaleLowerCase();
      const role = args.role;
      if (role !== undefined && !ROLES.has(role as InspectRole)) throw new TypeError("Invalid accessibility role");
      const limit = boundedLimit(args.limit, 50, 100);
      const snapshot = await accessibleSnapshot(browser);
      const elements = snapshot.elements.filter(element =>
        (!role || element.role === role) && (!query || `${element.name} ${element.value ?? ""}`.toLocaleLowerCase().includes(query)))
        .slice(0, limit).map(element => Object.freeze({ ...element, name: element.name.slice(0, 300), ...(element.value !== undefined ? { value: element.value.slice(0, 1_000) } : {}) }));
      return Object.freeze({ url: snapshot.url.slice(0, 2_000), title: snapshot.title.slice(0, 300), version: snapshot.version,
        totalElements: snapshot.totalElements, elements: Object.freeze(elements) });
    } });
}

export interface UiAssertion {
  readonly name: string;
  readonly role?: InspectRole;
  readonly match?: "exact" | "contains";
  readonly expected?: "present" | "absent";
  readonly value?: string;
  readonly enabled?: boolean;
}
export interface UiAssertArgs { readonly assertions: readonly UiAssertion[] }
export interface UiAssertionResult { readonly name: string; readonly passed: boolean; readonly expected: "present" | "absent"; readonly found?: Pick<AccessibilityNodeRef, "ref" | "role" | "name" | "value" | "disabled"> }
export interface UiAssertOutput { readonly ok: boolean; readonly snapshotVersion: number; readonly passed: number; readonly failed: number; readonly results: readonly UiAssertionResult[] }
export function createUiAssertTool(browser: BrowserPort): ToolSpec<UiAssertArgs, UiAssertOutput> {
  return Object.freeze({ name: "ui.assert", description: "Evaluate read-only assertions against a browser accessibility snapshot.", riskLevel: "low", requiredTier: "owner",
    budgetCostUsd: 0, approvalRequirement: "none", execute: async (raw: UiAssertArgs) => {
      const args = object(raw, "UI assertion arguments");
      assertOnlyFields(args, ["assertions"], "UI assertion");
      if (!Array.isArray(args.assertions) || args.assertions.length < 1 || args.assertions.length > 20) throw new RangeError("UI assertions must contain 1–20 checks");
      const checks = args.assertions.map((input, index) => {
        const check = object(input, `UI assertion ${index + 1}`);
        assertOnlyFields(check, ["name", "role", "match", "expected", "value", "enabled"], "UI assertion");
        const name = stringArg(check.name, "assertion name", 160);
        const role = check.role;
        if (role !== undefined && !ROLES.has(role as InspectRole)) throw new TypeError("Invalid assertion role");
        const match = check.match ?? "exact";
        if (match !== "exact" && match !== "contains") throw new TypeError("Invalid assertion match");
        const expected = check.expected ?? "present";
        if (expected !== "present" && expected !== "absent") throw new TypeError("Invalid assertion expectation");
        const value = check.value === undefined ? undefined : stringArg(check.value, "assertion value", 300, true);
        if (check.enabled !== undefined && typeof check.enabled !== "boolean") throw new TypeError("Invalid enabled expectation");
        return { name, role: role as InspectRole | undefined, match: match as "exact" | "contains", expected: expected as "present" | "absent", value, enabled: check.enabled as boolean | undefined };
      });
      const snapshot = await accessibleSnapshot(browser);
      const results = checks.map(check => {
        const candidates = snapshot.elements.filter(element =>
          (!check.role || element.role === check.role) &&
          (check.match === "exact" ? element.name.toLocaleLowerCase() === check.name.toLocaleLowerCase() : element.name.toLocaleLowerCase().includes(check.name.toLocaleLowerCase())));
        const passed = check.expected === "absent" ? candidates.length === 0 : candidates.some(element =>
          (check.value === undefined || element.value === check.value) &&
          (check.enabled === undefined || element.disabled === !check.enabled));
        const found = candidates[0];
        return Object.freeze({ name: check.name, passed, expected: check.expected,
          ...(found ? { found: Object.freeze({ ref: found.ref, role: found.role, name: found.name.slice(0, 300), ...(found.value !== undefined ? { value: found.value.slice(0, 1_000) } : {}), ...(found.disabled !== undefined ? { disabled: found.disabled } : {}) }) } : {}) });
      });
      const passed = results.filter(result => result.passed).length;
      return Object.freeze({ ok: passed === results.length, snapshotVersion: snapshot.version, passed, failed: results.length - passed, results: Object.freeze(results) });
    } });
}
