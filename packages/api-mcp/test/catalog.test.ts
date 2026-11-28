import { expect, it } from "vitest";
import { createCatalog, MockCatalogTransport, PLACEHOLDER_BEARER } from "../src/index.js";

const tools = [{ name: "fixture", description: "Local fixture", inputSchema: { type: "object" as const } }];
const authorization = `Bearer ${PLACEHOLDER_BEARER}`;
const transport = new MockCatalogTransport(createCatalog(tools));
const get = { method: "GET", path: "/tools", authorization };
const rpc = (method: string) => transport.request({ method: "POST", path: "/mcp", authorization,
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });

it("lists catalog fixtures over REST and MCP and advertises its protocol", () => {
  expect(transport.request(get)).toEqual({ status: 200, body: { tools } });
  expect(rpc("initialize").body).toMatchObject({ id: 1, result: { capabilities: { tools: {} } } });
  expect(rpc("tools/list").body).toEqual({ jsonrpc: "2.0", id: 1, result: { tools } });
});
it("rejects non-loopback, foreign hosts/origins, and missing bearer", () => {
  expect(transport.request({ ...get, remoteAddress: "192.0.2.1" }).status).toBe(403);
  expect(transport.request({ ...get, host: "example.invalid" }).status).toBe(403);
  expect(transport.request({ ...get, origin: "https://example.invalid" }).status).toBe(403);
  expect(transport.request({ ...get, authorization: undefined }).status).toBe(401);
});
it("never dispatches tools and rejects malformed or oversized payloads", () => {
  const req = { method: "POST", path: "/mcp", authorization };
  expect(rpc("tools/call").body).toMatchObject({ error: { code: -32601 } });
  expect(transport.request({ ...req, body: "{" }).body).toMatchObject({ error: { code: -32700 } });
  expect(transport.request({ ...req, body: "x".repeat(33000) }).status).toBe(413);
});
