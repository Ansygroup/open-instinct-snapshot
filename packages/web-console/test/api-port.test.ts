import { once } from "node:events";
import { createCatalog, listenLoopback, PLACEHOLDER_BEARER, OwnerDecisionService, PLACEHOLDER_OWNER_TOKEN, type ConsoleSnapshot } from "@open-instinct/api-mcp";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { expect, it } from "vitest";
import { ApiConsolePort, renderConsole } from "../src/index.js";

const fixture: ConsoleSnapshot = { chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [] };

it("polls the loopback API and renders live timeline and both inbox sections without write actions", async () => {
  let state = fixture;
  const server = listenLoopback(createCatalog([], PLACEHOLDER_BEARER, { snapshot: () => state }), 0);
  try {
    await once(server, "listening");
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("missing port");
    const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, loopbackOrigin: `http://127.0.0.1:${addr.port}`, intervalMs: 60_000 });
    const seen: string[] = [];
    const unsubscribe = port.subscribe(next => seen.push(renderConsole(next)));
    try {
      await port.refresh();
      state = { ...fixture, timeline: [{ at: "10:30", event: "Fixture run updated" }], approvals: [{ id: "a", label: "Approve fixture draft" }], permissions: [{ id: "p", label: "Read fixture data" }] };
      await port.refresh();
      await port.refresh();
      expect(seen).toHaveLength(2);
      expect(seen[1]).toContain("Fixture run updated");
      expect(seen[1]).toContain("Approve fixture draft");
      expect(seen[1]).toContain("Read fixture data");
      expect(seen[1]).not.toContain("data-action=");
      expect(() => port.dispatch()).toThrow(/read-only/);
    } finally { unsubscribe(); }
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
});
it("validates a replayed span tree from the snapshot before exposing it to the console", async () => {
  const tree = [{ spanId: "run", name: "Fixture run", kind: "run", startMs: 0, endMs: 10, durationMs: 10, status: "ok",
    children: [{ spanId: "tool", parentSpanId: "run", name: "lookup", kind: "tool", startMs: 2, endMs: 5, durationMs: 3, status: "ok", children: [] }] }];
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, traceTree: tree }) });
  await port.refresh();
  expect(port.snapshot().traceTree?.[0]?.children[0]?.spanId).toBe("tool");
  expect(renderConsole(port.snapshot())).toContain("Fixture run");

  const malformed = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, traceTree: [{ ...tree[0], kind: '\"><img src=x>' }] }) });
  await expect(malformed.refresh()).rejects.toThrow(/Invalid console snapshot/);
  expect(malformed.snapshot().traceTree).toBeUndefined();
});

it("validates and renders a redacted outcome-ledger projection", async () => {
  const ledger = [{ taskId: "task-fixture", state: "done", headlineResult: "Fixture result recorded",
    evidence: [{ kind: "test_output", summary: "Synthetic local check passed" }] }];
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, ledger }) });
  await port.refresh();
  expect(port.snapshot().ledger).toEqual(ledger);
  expect(renderConsole(port.snapshot(), "ar")).toContain("سجل النتائج");
  expect(renderConsole(port.snapshot(), "ar")).toContain("Synthetic local check passed");
  expect(renderConsole(port.snapshot(), "ar")).toContain('lang="ar" dir="rtl"');

  const invalid = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture,
    ledger: [{ ...ledger[0], ownerId: "must-not-be-projected" }] }) });
  await expect(invalid.refresh()).rejects.toThrow(/Invalid console snapshot/);
  expect(invalid.snapshot().ledger).toBeUndefined();
});

it("validates a bounded synthetic finance summary and rejects account-shaped additions", async () => {
  const finance = { provenance: "synthetic-fixture", unit: "synthetic-unit", fixtureId: "ohlcv-trend-pullback", backtestStatus: "completed",
    finalCash: 990, finalEquity: 1_010, maxDrawdown: 0.05, sharpe: 0.7, sortino: null, historicalVaR: 0.02, historicalCVaR: 0.04,
    riskGatesPassed: true, positions: [{ assetId: "SIM-ALPHA", quantity: 2 }] };
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, finance }) });
  await port.refresh();
  expect(port.snapshot().finance).toEqual(finance);
  expect(renderConsole(port.snapshot())).toContain("Offline finance summary");
  expect(renderConsole(port.snapshot())).toContain("SIM-ALPHA");

  const invalid = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture,
    finance: { ...finance, liveAccountId: "must-not-be-projected" } }) });
  await expect(invalid.refresh()).rejects.toThrow(/Invalid console snapshot/);
  expect(invalid.snapshot().finance).toBeUndefined();

  const unlistedFixture = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture,
    finance: { ...finance, fixtureId: "ohlcv-real-account" } }) });
  await expect(unlistedFixture.refresh()).rejects.toThrow(/Invalid console snapshot/);
  expect(unlistedFixture.snapshot().finance).toBeUndefined();
});

it("validates the read-only data-only skill projection and rejects executable or account-shaped fields", async () => {
  const skills = [{ id: "ab-test-design", version: "1.0.0", title: "Synthetic A/B Experiment Plan", summary: "Fictional metadata only.",
    repository: "Trystan-SA/product-engineer-skills", license: "MIT", mode: "data-only-fixture" }];
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, skills }) });
  await port.refresh();
  expect(port.snapshot().skills).toEqual(skills);
  expect(renderConsole(port.snapshot(), "ar")).toContain("أمثلة مهارات تجريبية");
  expect(renderConsole(port.snapshot(), "ar")).toContain("ab-test-design@1.0.0");

  for (const invalidSkills of [
    [{ ...skills[0], mode: "executable" }],
    [{ ...skills[0], accountId: "must-not-be-projected" }],
    [skills[0], skills[0]],
    Array.from({ length: 101 }, (_, index) => ({ ...skills[0], id: `skill-${index}` })),
  ]) {
    const invalid = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, skills: invalidSkills }) });
    await expect(invalid.refresh()).rejects.toThrow(/Invalid console snapshot/);
    expect(invalid.snapshot().skills).toBeUndefined();
  }
});

it("rejects malformed fixture payloads without replacing the last snapshot", async () => {
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async () => Response.json({ ...fixture, timeline: [null] }) });
  await expect(port.refresh()).rejects.toThrow(/Invalid console snapshot/);
  expect(port.snapshot().timeline).toEqual([]);
});

it("renders owner promotion and sends an authenticated challenge and decision over the fixture transport", async () => {
  const ledger = new OutcomeLedger();
  let promoted = false;
  const service = new OwnerDecisionService(PLACEHOLDER_OWNER_TOKEN, { ledger, ownerId: "fixture-owner",
    getPending: (type, id) => type === "skill" && id === "fixture" && !promoted ? { type, id, taskId: "review" } : undefined,
    commitSkill: () => { promoted = true; } });
  const catalog = createCatalog([], PLACEHOLDER_BEARER, { ownerDecisions: service, snapshot: () => ({ ...fixture,
    approvals: promoted ? [] : [{ id: "fixture", label: "Review candidate", targetType: "skill" }] }) });
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, ownerToken: PLACEHOLDER_OWNER_TOKEN, fetch: async (url, init) => {
    const headers = new Headers(init?.headers);
    const response = catalog({ method: init?.method ?? "GET", path: String(url), remoteAddress: "127.0.0.1", host: "127.0.0.1",
      authorization: headers.get("authorization") ?? undefined, ownerToken: headers.get("x-oi-owner-token") ?? undefined, body: String(init?.body ?? "") });
    return Response.json(response.body, { status: response.status });
  } });
  await port.refresh();
  expect(renderConsole(port.snapshot())).toContain("Promote</button>");
  await port.dispatch({ kind: "approve", id: "fixture", targetType: "skill" });
  expect(promoted).toBe(true);
  expect(port.snapshot().approvals).toEqual([]);
});

it("keeps the last snapshot on a failed poll and recovers on an unchanged 304", async () => {
  const tag = 'W/"fixture"';
  const port = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async (_url, options) => {
    if (++calls === 1) return Response.json({ ...fixture, approvals: [{ id: "a", label: "Fixture approval" }] }, { headers: { etag: tag } });
    expect(new Headers(options?.headers).get("if-none-match")).toBe(tag);
    return new Response(null, { status: calls === 2 ? 503 : 304 });
  } });
  let calls = 0;
  expect(port.snapshot().connection).toBe("connecting");
  await port.refresh();
  await expect(port.refresh()).rejects.toThrow(/503/);
  expect(port.snapshot()).toMatchObject({ connection: "unavailable", approvals: [{ id: "a" }] });
  await port.refresh();
  expect(port.snapshot()).toMatchObject({ connection: "current", approvals: [{ id: "a" }] });
});
