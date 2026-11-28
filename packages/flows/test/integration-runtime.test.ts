// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  FIXTURE_INTEGRATION_NODE_IDS,
  createInMemoryFixtureIntegrationPorts,
  executeFixtureIntegrationNode,
  type FixtureJsonObject,
} from "../src/index.js";

const httpFixture = createInMemoryFixtureIntegrationPorts({
  httpRoutes: [{ method: "GET", path: "/fixtures/profile", response: { status: 200, body: { id: "demo-7", label: "synthetic" } } }],
  credentials: {
    OI_FIXTURE_HTTP_TOKEN: "not-a-real-token",
    OI_FIXTURE_WEBHOOK_SECRET: "fixture-secret-only",
  },
  sheets: { Leads: [{ name: "Ada Example", score: 7 }] },
});

describe("fixture integration nodes", () => {
  it("exposes the same eight node IDs cataloged by tool-catalog", () => {
    expect(FIXTURE_INTEGRATION_NODE_IDS).toHaveLength(8);
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.http-request");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.webhook-trigger");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.schedule-trigger");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.if");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.switch");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.set-transform");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.email-draft");
    expect(FIXTURE_INTEGRATION_NODE_IDS).toContain("flow.integration.fixture-spreadsheet");
  });

  it("routes HTTP requests only through a supplied fixture route and never records credential values", async () => {
    const result = await executeFixtureIntegrationNode("flow.integration.http-request", {
      method: "GET",
      path: "/fixtures/profile",
      query: { view: "summary" },
      credentialEnvVar: "OI_FIXTURE_HTTP_TOKEN",
    }, {}, httpFixture.ports);
    expect(result).toEqual({ status: 200, body: { id: "demo-7", label: "synthetic" }, fixture: true });
    const snapshot = httpFixture.snapshot();
    expect(snapshot.httpCalls).toEqual([{
      method: "GET",
      path: "/fixtures/profile",
      query: { view: "summary" },
      credentialEnvVar: "OI_FIXTURE_HTTP_TOKEN",
      credentialPresent: true,
    }]);
    expect(JSON.stringify(snapshot)).not.toContain("not-a-real-token");
    await expect(executeFixtureIntegrationNode("flow.integration.http-request", {
      method: "GET", path: "https://example.com/profile",
    }, {}, httpFixture.ports)).rejects.toThrow(/fixture path/);
    await expect(executeFixtureIntegrationNode("flow.integration.http-request", {
      method: "GET", path: "/fixtures/profile", credentialEnvVar: "HOME",
    }, {}, httpFixture.ports)).rejects.toThrow(/Credential name/);
  });

  it("matches explicit synthetic webhook events without opening a listener", async () => {
    const input = { method: "POST", path: "/fixtures/updates", secretEnvVar: "OI_FIXTURE_WEBHOOK_SECRET" };
    const matched = await executeFixtureIntegrationNode("flow.integration.webhook-trigger", input, {
      webhookEvent: {
        method: "POST",
        path: "/fixtures/updates",
        headers: { "X-Fixture-Secret": "fixture-secret-only" },
        body: { event: "row.changed", id: 42 },
      },
    }, httpFixture.ports);
    expect(matched).toEqual({ matched: true, body: { event: "row.changed", id: 42 }, fixture: true });
    const mismatch = await executeFixtureIntegrationNode("flow.integration.webhook-trigger", input, {
      webhookEvent: { method: "POST", path: "/fixtures/other", body: { event: "ignored" } },
    }, httpFixture.ports);
    expect(mismatch).toEqual({ matched: false, fixture: true });
    const invalidSecret = await executeFixtureIntegrationNode("flow.integration.webhook-trigger", input, {
      webhookEvent: { method: "POST", path: "/fixtures/updates", headers: { "x-fixture-secret": "wrong" } },
    }, httpFixture.ports);
    expect(invalidSecret).toEqual({ matched: false, fixture: true });
  });

  it("evaluates one bounded schedule tick using only supplied clock values", async () => {
    expect(await executeFixtureIntegrationNode("flow.integration.schedule-trigger", { intervalMs: 60_000 }, { nowMs: 200_000 }))
      .toEqual({ triggered: true, scheduledAtMs: 200_000, fixture: true });
    expect(await executeFixtureIntegrationNode("flow.integration.schedule-trigger", { intervalMs: 60_000 }, { nowMs: 259_999, lastFiredAtMs: 200_000 }))
      .toEqual({ triggered: false, fixture: true });
    expect(await executeFixtureIntegrationNode("flow.integration.schedule-trigger", { intervalMs: 60_000 }, { nowMs: 260_000, lastFiredAtMs: 200_000 }))
      .toEqual({ triggered: true, scheduledAtMs: 260_000, fixture: true });
    await expect(executeFixtureIntegrationNode("flow.integration.schedule-trigger", { intervalMs: 10 }, { nowMs: 1 })).rejects.toThrow(/interval/);
    await expect(executeFixtureIntegrationNode("flow.integration.schedule-trigger", { intervalMs: 60_000 }, { nowMs: 1, lastFiredAtMs: 2 })).rejects.toThrow(/backwards/);
  });

  it("branches on JSON paths and routes a switch case or explicit fallback", async () => {
    const item = { order: { total: 120, status: "ready" }, tags: ["blue", "priority"] };
    expect(await executeFixtureIntegrationNode("flow.integration.if", {
      item, path: "order.total", operator: "greater-than", value: 100,
    })).toEqual({ port: "true", item, fixture: true });
    expect(await executeFixtureIntegrationNode("flow.integration.if", {
      item, path: "tags", operator: "contains", value: "priority",
    })).toMatchObject({ port: "true", fixture: true });
    expect(await executeFixtureIntegrationNode("flow.integration.if", {
      item, path: "order.missing", operator: "exists",
    })).toMatchObject({ port: "false" });
    expect(await executeFixtureIntegrationNode("flow.integration.switch", {
      item, path: "order.status", cases: [{ equals: "hold", port: "hold" }, { equals: "ready", port: "ready" }], defaultPort: "other",
    })).toMatchObject({ port: "ready", item, fixture: true });
    expect(await executeFixtureIntegrationNode("flow.integration.switch", {
      item, path: "order.status", cases: [{ equals: "hold", port: "hold" }], defaultPort: "other",
    })).toMatchObject({ port: "other" });
    await expect(executeFixtureIntegrationNode("flow.integration.switch", {
      item, path: "order.status", cases: [{ equals: "hold", port: "hold" }],
    })).rejects.toThrow(/no defaultPort/);
  });

  it("transforms data with literal values or explicit paths, never evaluates expressions", async () => {
    const item = { order: { total: 120 }, source: "demo" };
    expect(await executeFixtureIntegrationNode("flow.integration.set-transform", {
      item,
      includeInput: false,
      fields: [{ name: "amount", fromPath: "order.total" }, { name: "label", value: "fixture" }],
    })).toEqual({ item: { amount: 120, label: "fixture" }, fixture: true });
    await expect(executeFixtureIntegrationNode("flow.integration.set-transform", {
      item, fields: [{ name: "run", value: "={{ process.exit(1) }}" }],
    })).resolves.toMatchObject({ item: { run: "={{ process.exit(1) }}" } });
    await expect(executeFixtureIntegrationNode("flow.integration.set-transform", {
      item, fields: [{ name: "x", value: 1, fromPath: "order.total" }],
    })).rejects.toThrow(/exactly one/);
    await expect(executeFixtureIntegrationNode("flow.integration.set-transform", {
      item, fields: [{ name: "__proto__", value: "polluted" }],
    })).rejects.toThrow();
  });

  it("creates a fake email draft for test recipients only and never sends it", async () => {
    const result = await executeFixtureIntegrationNode("flow.integration.email-draft", {
      to: ["owner@example.test"],
      cc: ["reviewer@sample.example"],
      subject: "Fixture summary",
      body: "Synthetic output only.",
    }, {}, httpFixture.ports);
    expect(result).toMatchObject({ draftId: "draft-1", status: "draft", sent: false, fixture: true });
    expect(httpFixture.snapshot().emailDrafts).toHaveLength(1);
    await expect(executeFixtureIntegrationNode("flow.integration.email-draft", {
      to: ["synthetic-contact-023@tenant-006.example.invalid"], subject: "No send", body: "No real recipient.",
    }, {}, httpFixture.ports)).rejects.toThrow(/.test or .example/);
  });

  it("reads and appends bounded scalar rows in an in-memory spreadsheet", async () => {
    const read = await executeFixtureIntegrationNode("flow.integration.fixture-spreadsheet", {
      operation: "read", sheet: "Leads",
    }, {}, httpFixture.ports);
    expect(read).toMatchObject({ operation: "read", rowCount: 1, rows: [{ name: "Ada Example", score: 7 }], fixture: true });
    const append = await executeFixtureIntegrationNode("flow.integration.fixture-spreadsheet", {
      operation: "append", sheet: "Leads", row: { name: "SyntheticName005 Example", score: 9 },
    }, {}, httpFixture.ports);
    expect(append).toMatchObject({ operation: "append", rowCount: 2, fixture: true });
    expect(httpFixture.snapshot().sheets.Leads).toHaveLength(2);
    await expect(executeFixtureIntegrationNode("flow.integration.fixture-spreadsheet", {
      operation: "append", sheet: "Leads", row: { score: { formula: "=RUN()" } },
    } as unknown as FixtureJsonObject, {}, httpFixture.ports)).rejects.toThrow(/scalar/);
  });

  it("rejects undeclared fields and unsafe object data before any handler can run", async () => {
    await expect(executeFixtureIntegrationNode("flow.integration.if", {
      item: { value: 1 }, path: "__proto__.polluted", operator: "exists", unexpected: true,
    })).rejects.toThrow(/Unknown/);
    await expect(executeFixtureIntegrationNode("flow.integration.http-request", {
      method: "GET", path: "/fixtures/../private",
    }, {}, httpFixture.ports)).rejects.toThrow(/fixture path/);
    const polluted = JSON.parse('{"__proto__":{"polluted":true}}');
    await expect(executeFixtureIntegrationNode("flow.integration.set-transform", {
      item: polluted, fields: [{ name: "safe", value: true }],
    })).rejects.toThrow(/unsafe/);
  });
});
