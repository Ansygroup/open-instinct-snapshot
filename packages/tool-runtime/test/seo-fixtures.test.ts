// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { ToolRuntime } from "../src/runtime.js";
import {
  InMemorySeoFixtures,
  createFixtureKeywordResearchTool,
  createFixtureSiteAuditTool,
} from "../src/seo-fixtures.js";

const owner = { id: "fixture-owner", tier: "owner" as const };
const fixtures = () => new InMemorySeoFixtures({
  keywords: [
    { seed: "fixture project tools", keyword: "project planning template", monthlySearches: 140, difficulty: 12, intent: "informational", evidenceNote: "synthetic row A" },
    { seed: "fixture project tools", keyword: "local task board", monthlySearches: 60, difficulty: 5, intent: "commercial", evidenceNote: "synthetic row B" },
    { seed: "fixture team notes", keyword: "team notes app", monthlySearches: 30, difficulty: null, intent: "commercial" },
  ],
  sites: [{
    id: "fixture-site-a",
    siteLabel: "Fixture storefront",
    pages: [
      { id: "home", url: "https://shop.example.test/", statusCode: 200, title: "Fixture shop", wordCount: 420, indexable: true },
      { id: "guide", url: "https://shop.example.test/guide", statusCode: 200, title: "Guide", wordCount: 72, indexable: true },
      { id: "broken", url: "https://shop.example.test/broken", statusCode: 404, title: "Not found", wordCount: 4, indexable: false },
    ],
    issues: [
      { id: "issue-a", issueType: "thin-content", severity: "warning", title: "Thin page content", url: "https://shop.example.test/guide", evidence: "72 words in the fixture", howToFix: "Add useful, specific guidance." },
      { id: "issue-b", issueType: "broken-page", severity: "critical", title: "Broken page", url: "https://shop.example.test/broken", evidence: "Fixture status 404", howToFix: "Repair or remove the broken route." },
      { id: "issue-c", issueType: "thin-content", severity: "warning", title: "Thin page content", url: "https://shop.example.test/guide", evidence: "Repeated fixture row", howToFix: "Add useful, specific guidance." },
    ],
  }],
});

describe("synthetic SEO fixture ToolSpecs", () => {
  it("returns bounded per-seed keyword rows with explicit synthetic provenance", async () => {
    const runtime = new ToolRuntime();
    runtime.register(createFixtureKeywordResearchTool(fixtures()));
    const result = await runtime.invoke({
      toolName: "fixture.seo.keyword_research",
      args: { seeds: ["fixture project tools", "fixture team notes", "no matching fixture"], limit: 1 },
      principal: owner,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("Expected fixture tool result");
    expect(result.output).toMatchObject({
      provenance: "synthetic-fixture",
      results: [
        { seed: "fixture project tools", total: 2, rows: [{ keyword: "project planning template", monthlySearches: 140 }] },
        { seed: "fixture team notes", total: 1, rows: [{ keyword: "team notes app", monthlySearches: 30 }] },
        { seed: "no matching fixture", total: 0, rows: [] },
      ],
    });
    expect(result.costChargedUsd).toBe(0);
  });

  it("groups, severity-sorts, samples, and pages only fixture audit issues", async () => {
    const runtime = new ToolRuntime();
    runtime.register(createFixtureSiteAuditTool(fixtures()));
    const result = await runtime.invoke({
      toolName: "fixture.seo.site_audit",
      args: { fixtureId: "fixture-site-a", page: 2, limit: 1 },
      principal: owner,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("Expected fixture tool result");
    expect(result.output).toMatchObject({
      provenance: "synthetic-fixture",
      auditId: "fixture-site-a",
      status: "completed",
      pagesCrawled: 3,
      totalIssues: 3,
      summary: [
        { issueType: "broken-page", severity: "critical", count: 1, sampleUrls: ["https://shop.example.test/broken"] },
        { issueType: "thin-content", severity: "warning", count: 2, sampleUrls: ["https://shop.example.test/guide"] },
      ],
      page: 2,
      limit: 1,
      issues: [{ id: "issue-a", issueType: "thin-content" }],
    });
  });

  it("rejects non-fixture hosts, unsafe fixture objects, duplicate seeds, and unknown fixtures", async () => {
    expect(() => new InMemorySeoFixtures({ sites: [{
      id: "bad-site", siteLabel: "Bad", pages: [{ id: "home", url: "https://example.com/", statusCode: 200, title: "x", wordCount: 1, indexable: true }], issues: [],
    }] })).toThrow(/\.test fixture host/);

    const runtime = new ToolRuntime();
    runtime.register(createFixtureKeywordResearchTool(fixtures()));
    runtime.register(createFixtureSiteAuditTool(fixtures()));
    await expect(runtime.invoke({ toolName: "fixture.seo.keyword_research", args: { seeds: ["same", "same"] }, principal: owner })).resolves.toMatchObject({ status: "error" });
    await expect(runtime.invoke({ toolName: "fixture.seo.site_audit", args: { fixtureId: "unknown" }, principal: owner })).resolves.toMatchObject({ status: "error" });
  });
});
