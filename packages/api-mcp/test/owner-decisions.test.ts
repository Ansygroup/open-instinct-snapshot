import { once } from "node:events";
import { expect, it } from "vitest";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { listenConfiguredCatalog, OwnerDecisionService, PLACEHOLDER_BEARER, PLACEHOLDER_OWNER_TOKEN, type OwnerTarget } from "../src/index.js";

const approval = { type: "approval", id: "fixture", choice: "approve" } as const;
const targets = (type: OwnerTarget["type"], id: string): OwnerTarget => type === "skill" ? { type, id, taskId: "review" } : { type, id };
const owner = "fixture-owner";
it("requires owner auth and an unexpired, bound, single-use nonce on loopback", async () => {
  let now = 1;
  const ledger = new OutcomeLedger();
  const ownerPolicy = new OwnerPolicyStore();
  const server = listenConfiguredCatalog({ tools: [], port: 0, ownerPolicy,
    ownerDecisions: { ledger, ownerId: owner, getPending: targets, nowMs: () => now, ttlMs: 100 },
    env: { OI_API_BEARER_TOKEN: PLACEHOLDER_BEARER, OI_API_OWNER_TOKEN: PLACEHOLDER_OWNER_TOKEN, OI_API_BIND_ADDRESS: "127.0.0.1" } });
  try {
    await once(server, "listening");
    const address = server.address(); if (!address || typeof address === "string") throw new Error("No address");
    const post = (path: string, body: object, token = PLACEHOLDER_OWNER_TOKEN) => fetch(`http://127.0.0.1:${address.port}${path}`, {
      method: "POST", headers: { authorization: `Bearer ${PLACEHOLDER_BEARER}`, "x-oi-owner-token": token, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    expect((await post("/owner/challenge", approval, "FORGED_PLACEHOLDER")).status).toBe(401);
    expect((await post("/owner/decision", { ...approval, nonce: "a".repeat(32) })).status).toBe(409);
    const expired = await (await post("/owner/challenge", approval)).json() as { nonce: string };
    now += 100;
    expect((await post("/owner/decision", { ...approval, ...expired })).status).toBe(410);
    const valid = await (await post("/owner/challenge", approval)).json() as { nonce: string };
    expect((await post("/owner/decision", { ...approval, ...valid, choice: "reject" })).status).toBe(409);
    expect((await post("/owner/decision", { ...approval, ...valid, id: "another-fixture" })).status).toBe(409);
    expect((await post("/owner/decision", { ...approval, ...valid })).status).toBe(200);
    expect((await post("/owner/decision", { ...approval, ...valid })).status).toBe(409);
    expect(ledger.auditRecords()).toMatchObject([{ kind: "owner.decision", actor: owner, details: approval }]);
    expect(JSON.stringify(ledger.auditRecords())).not.toContain(valid.nonce);
    expect(new OwnerDecisionService(PLACEHOLDER_OWNER_TOKEN, { ledger, ownerId: owner, getPending: targets }).getDecision("approval", "fixture")).toBe("approve");
  } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
});
it("supports skill decisions in JSON-RPC and audits before dispatching the promotion", () => {
  const ledger = new OutcomeLedger();
  const committed: string[] = [];
  const service = new OwnerDecisionService(PLACEHOLDER_OWNER_TOKEN, { ledger, ownerId: owner, getPending: targets,
    commitSkill: (target, choice, actor) => {
      expect(ledger.auditRecords().at(-1)).toMatchObject({ kind: "owner.skill_authorized", actor });
      committed.push(`${target.id}:${choice}`);
    } });
  return import("../src/index.js").then(({ createCatalog, MockCatalogTransport }) => {
    const transport = new MockCatalogTransport(createCatalog([], PLACEHOLDER_BEARER, { ownerDecisions: service }));
    const req = (method: string, params: object) => transport.request({ method: "POST", path: "/mcp", authorization: `Bearer ${PLACEHOLDER_BEARER}`, ownerToken: PLACEHOLDER_OWNER_TOKEN, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const input = { type: "skill", id: "fixture-proposal", choice: "approve" };
    const challenge = req("owner/challenge", input).body as { result: { nonce: string } };
    expect(req("owner/decision", { ...input, ...challenge.result }).body).toMatchObject({ result: { ok: true } });
    expect(req("owner/decision", { ...input, ...challenge.result }).body).toMatchObject({ error: { code: -32000 } });
    expect(committed).toEqual(["fixture-proposal:approve"]);
  });
});
