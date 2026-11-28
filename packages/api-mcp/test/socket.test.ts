import { once } from "node:events";
import { request } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { createCatalog, listenConfiguredCatalog, PLACEHOLDER_BEARER } from "../src/index.js";

afterEach(() => vi.unstubAllEnvs());
it("serves REST, MCP and console snapshots on an ephemeral loopback socket only", async () => {
  vi.stubEnv("OI_API_BEARER_TOKEN", PLACEHOLDER_BEARER);
  vi.stubEnv("OI_API_BIND_ADDRESS", "127.0.0.1");
  const ownerPolicy = new OwnerPolicyStore();
  const snapshot = { chat: [], agents: [], timeline: [{ at: "10:00", event: "Fixture" }], memory: [], approvals: [], permissions: [] };
  const server = listenConfiguredCatalog({ tools: [], ownerPolicy, port: 0, snapshot: () => snapshot });
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected TCP server");
    expect(address.address).toBe("127.0.0.1");
    const base = `http://127.0.0.1:${address.port}`;
    const auth = { authorization: `Bearer ${PLACEHOLDER_BEARER}` };
    expect(await (await fetch(`${base}/tools`, { headers: auth })).json()).toEqual({ tools: [] });
    const view = await fetch(`${base}/console/state`, { headers: auth });
    expect(await view.json()).toEqual(snapshot);
    const etag = view.headers.get("etag")!;
    expect(etag).toBeTruthy();
    expect((await fetch(`${base}/console/state`, { headers: { ...auth, "if-none-match": etag } })).status).toBe(304);
    expect((await fetch(`${base}/console/state`, { headers: { "if-none-match": etag } })).status).toBe(401);
    expect(await (await fetch(`${base}/mcp`, { method: "POST", headers: auth, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).json()).toMatchObject({ result: { tools: [] } });
    expect((await fetch(`${base}/tools`)).status).toBe(401);
    expect((await fetch(`${base}/tools`, { headers: { ...auth, origin: "https://foreign.invalid" } })).status).toBe(403);
    expect((await fetch(`${base}/tools`, { headers: { ...auth, origin: base } })).status).toBe(200);
    const untrustedHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${base}/tools`, { headers: { ...auth, host: "127.0.0.1:1" } }, res => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject); req.end();
    });
    expect(untrustedHost).toBe(403);
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
});
it("requires audited owner opt-in for network exposure and refuses unconfigured TLS", () => {
  const ownerPolicy = new OwnerPolicyStore();
  const env = { OI_API_BEARER_TOKEN: PLACEHOLDER_BEARER, OI_API_BIND_ADDRESS: "0.0.0.0" };
  expect(() => listenConfiguredCatalog({ tools: [], port: 0, ownerPolicy, env })).toThrow(/Owner/);
  const handle = createCatalog([], PLACEHOLDER_BEARER, { network: { ownerPolicy, authority: "catalog.invalid" } });
  const req = { method: "GET", path: "/tools", remoteAddress: "192.0.2.1", host: "catalog.invalid", authorization: `Bearer ${PLACEHOLDER_BEARER}` };
  expect(handle(req).status).toBe(403);
  ownerPolicy.setApiNetworkExposure(true);
  expect(handle(req).status).toBe(200);
  expect(() => listenConfiguredCatalog({ tools: [], port: 0, ownerPolicy, env })).toThrow(/TLS/);
  expect(ownerPolicy.getAuditLog().at(-1)?.changeKind).toBe("api.network_exposure");
  ownerPolicy.setApiNetworkExposure(false);
  expect(handle(req).status).toBe(403);
});
