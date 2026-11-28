// Copyright (c) the project owner
// Modified for open-instinct.
// Adapted from OpenSEO's MCP keyword row projection / 1–5 seed contract in
// `src/server/mcp/tools/research-keywords.ts` and grouped, severity-sorted, sampled, paged issue output in
// `src/server/mcp/tools/site-audit-tools.ts` (MIT, commit 6f68494e92a695db17f4b22da25e84b9bf1e582c).
// Those original handlers depend on authenticated projects, persistence, billing, paid providers, and live crawling;
// only bounded local fixture contracts are implemented here. The source files and LICENSE are retained under
// `third_party/open-seo/`. No network, crawler, external MCP server, account, or paid API is used.

import type { ToolSpec } from "./types.js";

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const;
const ISSUE_SAMPLE_SIZE = 5;
const URL_HOST_ALLOWLIST = /(?:^|\.)test$/i;
const IDENTIFIER = /^[a-z][a-z0-9._-]{0,63}$/i;
const INTENTS = new Set<KeywordIntent>(["informational", "navigational", "commercial", "transactional", "unknown"]);

export type KeywordIntent = "informational" | "navigational" | "commercial" | "transactional" | "unknown";
export type AuditSeverity = "critical" | "warning" | "info";

export interface SeoKeywordFixtureRow {
  readonly seed: string;
  readonly keyword: string;
  readonly monthlySearches: number | null;
  readonly difficulty: number | null;
  readonly intent: KeywordIntent;
  readonly evidenceNote?: string;
}
export interface SiteAuditFixturePage {
  readonly id: string;
  readonly url: string;
  readonly statusCode: number;
  readonly title: string;
  readonly wordCount: number;
  readonly indexable: boolean;
}
export interface SiteAuditFixtureIssue {
  readonly id: string;
  readonly issueType: string;
  readonly severity: AuditSeverity;
  readonly title: string;
  readonly url: string;
  readonly evidence: string;
  readonly howToFix: string;
}
export interface SiteAuditFixture {
  readonly id: string;
  readonly siteLabel: string;
  readonly pages: readonly SiteAuditFixturePage[];
  readonly issues: readonly SiteAuditFixtureIssue[];
}
export interface SeoFixtureBundle {
  readonly keywords?: readonly SeoKeywordFixtureRow[];
  readonly sites?: readonly SiteAuditFixture[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function onlyFields(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  if (Object.keys(value).length > 32) throw new RangeError(`Too many ${label} fields`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError(`Unknown ${label} field '${key}'`);
}
function text(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function integer(value: unknown, label: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new RangeError(`Invalid ${label}`);
  return Number(value);
}
function nullableMetric(value: unknown, label: string, max: number): number | null {
  if (value === null) return null;
  return integer(value, label, 0, max);
}
function fixtureUrl(value: unknown, label: string): string {
  const url = text(value, label, 2_000);
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new TypeError(`Invalid ${label}`); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !URL_HOST_ALLOWLIST.test(parsed.hostname)) {
    throw new TypeError(`${label} must use an HTTPS .test fixture host`);
  }
  return parsed.toString();
}

function normalizeKeywordRow(input: unknown, index: number): SeoKeywordFixtureRow {
  const row = object(input, `keyword fixture ${index + 1}`);
  onlyFields(row, ["seed", "keyword", "monthlySearches", "difficulty", "intent", "evidenceNote"], "keyword fixture");
  const seed = text(row.seed, "keyword fixture seed", 120);
  const keyword = text(row.keyword, "fixture keyword", 180);
  const monthlySearches = nullableMetric(row.monthlySearches, "monthly search estimate", 10_000_000);
  const difficulty = nullableMetric(row.difficulty, "difficulty", 100);
  const intent = row.intent;
  if (typeof intent !== "string" || !INTENTS.has(intent as KeywordIntent)) throw new TypeError("Invalid fixture keyword intent");
  const evidenceNote = row.evidenceNote === undefined ? undefined : text(row.evidenceNote, "fixture evidence note", 300, true);
  return Object.freeze({ seed, keyword, monthlySearches, difficulty, intent: intent as KeywordIntent, ...(evidenceNote !== undefined ? { evidenceNote } : {}) });
}

function normalizeSite(input: unknown, index: number): SiteAuditFixture {
  const site = object(input, `site audit fixture ${index + 1}`);
  onlyFields(site, ["id", "siteLabel", "pages", "issues"], "site audit fixture");
  const id = text(site.id, "site fixture ID", 64);
  if (!IDENTIFIER.test(id)) throw new TypeError(`Invalid site fixture ID '${id}'`);
  const siteLabel = text(site.siteLabel, "site fixture label", 120);
  if (!Array.isArray(site.pages) || site.pages.length > 1_000) throw new RangeError("A site fixture accepts at most 1000 pages");
  if (!Array.isArray(site.issues) || site.issues.length > 5_000) throw new RangeError("A site fixture accepts at most 5000 issue rows");
  const pageIds = new Set<string>();
  const pageUrls = new Set<string>();
  const pages = site.pages.map((inputPage, pageIndex) => {
    const page = object(inputPage, `site fixture page ${pageIndex + 1}`);
    onlyFields(page, ["id", "url", "statusCode", "title", "wordCount", "indexable"], "site fixture page");
    const pageId = text(page.id, "fixture page ID", 64);
    if (!IDENTIFIER.test(pageId) || pageIds.has(pageId)) throw new TypeError(`Invalid or duplicate fixture page ID '${pageId}'`);
    const url = fixtureUrl(page.url, "fixture page URL");
    if (pageUrls.has(url)) throw new TypeError(`Duplicate fixture page URL '${url}'`);
    if (typeof page.indexable !== "boolean") throw new TypeError("Fixture indexable state must be boolean");
    pageIds.add(pageId);
    pageUrls.add(url);
    return Object.freeze({
      id: pageId,
      url,
      statusCode: integer(page.statusCode, "fixture status code", 100, 599),
      title: text(page.title, "fixture page title", 300, true),
      wordCount: integer(page.wordCount, "fixture word count", 0, 10_000_000),
      indexable: page.indexable,
    });
  });
  const issueIds = new Set<string>();
  const issues = site.issues.map((inputIssue, issueIndex) => {
    const issue = object(inputIssue, `site fixture issue ${issueIndex + 1}`);
    onlyFields(issue, ["id", "issueType", "severity", "title", "url", "evidence", "howToFix"], "site fixture issue");
    const issueId = text(issue.id, "fixture issue ID", 64);
    if (!IDENTIFIER.test(issueId) || issueIds.has(issueId)) throw new TypeError(`Invalid or duplicate fixture issue ID '${issueId}'`);
    const issueType = text(issue.issueType, "fixture issue type", 64);
    if (!IDENTIFIER.test(issueType)) throw new TypeError(`Invalid fixture issue type '${issueType}'`);
    const severity = issue.severity;
    if (severity !== "critical" && severity !== "warning" && severity !== "info") throw new TypeError("Invalid fixture issue severity");
    const url = fixtureUrl(issue.url, "fixture issue URL");
    if (!pageUrls.has(url)) throw new TypeError(`Fixture issue URL '${url}' is not in the fixture's page list`);
    issueIds.add(issueId);
    return Object.freeze({
      id: issueId,
      issueType,
      severity,
      title: text(issue.title, "fixture issue title", 200),
      url,
      evidence: text(issue.evidence, "fixture issue evidence", 500, true),
      howToFix: text(issue.howToFix, "fixture issue remediation", 500, true),
    });
  });
  return Object.freeze({ id, siteLabel, pages: Object.freeze(pages), issues: Object.freeze(issues) });
}

/** Immutable synthetic SEO datasets; no filesystem, network, crawler, or provider calls are made. */
export class InMemorySeoFixtures {
  private readonly keywordRows: readonly SeoKeywordFixtureRow[];
  private readonly siteFixtures: ReadonlyMap<string, SiteAuditFixture>;

  constructor(bundle: SeoFixtureBundle) {
    const value = object(bundle, "SEO fixture bundle");
    onlyFields(value, ["keywords", "sites"], "SEO fixture bundle");
    if (value.keywords !== undefined && (!Array.isArray(value.keywords) || value.keywords.length > 2_000)) throw new RangeError("Keyword fixtures accept at most 2000 rows");
    if (value.sites !== undefined && (!Array.isArray(value.sites) || value.sites.length > 20)) throw new RangeError("SEO fixtures accept at most 20 sites");
    const keywordRows = (value.keywords ?? []).map(normalizeKeywordRow);
    const seenKeywords = new Set<string>();
    for (const row of keywordRows) {
      const key = `${row.seed.toLowerCase()}\u0000${row.keyword.toLowerCase()}`;
      if (seenKeywords.has(key)) throw new TypeError(`Duplicate fixture keyword '${row.keyword}' for seed '${row.seed}'`);
      seenKeywords.add(key);
    }
    const siteFixtures = new Map<string, SiteAuditFixture>();
    for (const [index, inputSite] of (value.sites ?? []).entries()) {
      const site = normalizeSite(inputSite, index);
      if (siteFixtures.has(site.id)) throw new TypeError(`Duplicate site fixture '${site.id}'`);
      siteFixtures.set(site.id, site);
    }
    this.keywordRows = Object.freeze(keywordRows);
    this.siteFixtures = siteFixtures;
  }

  keywordsFor(seed: string): readonly SeoKeywordFixtureRow[] {
    const normalized = seed.trim().toLowerCase();
    return this.keywordRows.filter((row) => row.seed.toLowerCase() === normalized);
  }

  site(id: string): SiteAuditFixture | undefined {
    return this.siteFixtures.get(id);
  }
}

export interface FixtureKeywordResearchArgs {
  readonly seeds: readonly string[];
  readonly limit?: number;
}
export interface FixtureKeywordResult {
  readonly keyword: string;
  readonly monthlySearches: number | null;
  readonly difficulty: number | null;
  readonly intent: KeywordIntent;
  readonly evidenceNote?: string;
}
export interface FixtureKeywordResearchOutput {
  readonly provenance: "synthetic-fixture";
  readonly results: readonly { readonly seed: string; readonly total: number; readonly rows: readonly FixtureKeywordResult[] }[];
}

/** Read-only keyword research ToolSpec backed only by caller-supplied synthetic rows. */
export function createFixtureKeywordResearchTool(fixtures: InMemorySeoFixtures): ToolSpec<FixtureKeywordResearchArgs, FixtureKeywordResearchOutput> {
  return Object.freeze({
    name: "fixture.seo.keyword_research",
    description: "Search synthetic local keyword fixtures. Metrics are made up for tests and are not live search data.",
    riskLevel: "low",
    requiredTier: "owner",
    budgetCostUsd: 0,
    approvalRequirement: "none",
    execute: async (raw: FixtureKeywordResearchArgs) => {
      const args = object(raw, "fixture keyword-research arguments");
      onlyFields(args, ["seeds", "limit"], "fixture keyword-research");
      if (!Array.isArray(args.seeds) || args.seeds.length < 1 || args.seeds.length > 5) throw new RangeError("Provide 1–5 fixture seeds");
      const seeds = args.seeds.map((seed, index) => text(seed, `seed ${index + 1}`, 120));
      if (new Set(seeds.map((seed) => seed.toLowerCase())).size !== seeds.length) throw new TypeError("Fixture seeds must be unique");
      const limit = args.limit === undefined ? 10 : integer(args.limit, "keyword row limit", 1, 50);
      const results = seeds.map((seed) => {
        const all = fixtures.keywordsFor(seed);
        const rows = all.slice(0, limit).map((row) => Object.freeze({
          keyword: row.keyword,
          monthlySearches: row.monthlySearches,
          difficulty: row.difficulty,
          intent: row.intent,
          ...(row.evidenceNote !== undefined ? { evidenceNote: row.evidenceNote } : {}),
        }));
        return Object.freeze({ seed, total: all.length, rows: Object.freeze(rows) });
      });
      return Object.freeze({ provenance: "synthetic-fixture", results: Object.freeze(results) });
    },
  });
}

export interface FixtureSiteAuditArgs {
  readonly fixtureId: string;
  readonly page?: number;
  readonly limit?: number;
}
export interface FixtureAuditSummary {
  readonly issueType: string;
  readonly severity: AuditSeverity;
  readonly count: number;
  readonly title: string;
  readonly howToFix: string;
  readonly sampleUrls: readonly string[];
}
export interface FixtureSiteAuditOutput {
  readonly provenance: "synthetic-fixture";
  readonly auditId: string;
  readonly siteLabel: string;
  readonly status: "completed";
  readonly pagesCrawled: number;
  readonly totalIssues: number;
  readonly summary: readonly FixtureAuditSummary[];
  readonly issues: readonly SiteAuditFixtureIssue[];
  readonly page: number;
  readonly limit: number;
}

/** Read-only, paged site-audit ToolSpec over an immutable fixture; it never fetches or crawls URLs. */
export function createFixtureSiteAuditTool(fixtures: InMemorySeoFixtures): ToolSpec<FixtureSiteAuditArgs, FixtureSiteAuditOutput> {
  return Object.freeze({
    name: "fixture.seo.site_audit",
    description: "Read a bounded synthetic site-audit fixture. It does not contact or crawl the named site.",
    riskLevel: "low",
    requiredTier: "owner",
    budgetCostUsd: 0,
    approvalRequirement: "none",
    execute: async (raw: FixtureSiteAuditArgs) => {
      const args = object(raw, "fixture site-audit arguments");
      onlyFields(args, ["fixtureId", "page", "limit"], "fixture site-audit");
      const fixtureId = text(args.fixtureId, "site fixture ID", 64);
      const site = fixtures.site(fixtureId);
      if (!site) throw new RangeError(`Unknown site fixture '${fixtureId}'`);
      const page = args.page === undefined ? 1 : integer(args.page, "issue page", 1, 1_000_000);
      const limit = args.limit === undefined ? 20 : integer(args.limit, "issue page size", 1, 50);

      const grouped = new Map<string, SiteAuditFixtureIssue[]>();
      for (const issue of site.issues) {
        const key = issue.issueType;
        const bucket = grouped.get(key) ?? [];
        bucket.push(issue);
        grouped.set(key, bucket);
      }
      const summary = [...grouped.entries()].map(([issueType, rows]) => {
        const first = rows[0]!;
        return Object.freeze({
          issueType,
          severity: first.severity,
          count: rows.length,
          title: first.title,
          howToFix: first.howToFix,
          sampleUrls: Object.freeze([...new Set(rows.map((row) => row.url))].slice(0, ISSUE_SAMPLE_SIZE)),
        });
      }).sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count || a.issueType.localeCompare(b.issueType));
      const orderedIssues = [...site.issues].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.url.localeCompare(b.url) || a.issueType.localeCompare(b.issueType));
      const offset = (page - 1) * limit;
      const issues = orderedIssues.slice(offset, offset + limit);
      return Object.freeze({
        provenance: "synthetic-fixture",
        auditId: site.id,
        siteLabel: site.siteLabel,
        status: "completed",
        pagesCrawled: site.pages.length,
        totalIssues: site.issues.length,
        summary: Object.freeze(summary),
        issues: Object.freeze(issues),
        page,
        limit,
      });
    },
  });
}
