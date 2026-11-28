import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { PLACEHOLDER_BEARER, PLACEHOLDER_OWNER_TOKEN } from "@open-instinct/api-mcp";
import { fixtureEval, startFixtureServer } from "../src/index.js";

it("runs the root CLI fixture eval and persists typed policy settings across separate commands", () => {
  const dir = mkdtempSync(join(tmpdir(), "super-cli-"));
  try {
    const entry = fileURLToPath(new URL("../../../open-instinct-super", import.meta.url));
    const run = (...args: string[]) => spawnSync(process.execPath, [entry, ...args], { env: { ...process.env, OI_SUPER_STATE_DIR: dir }, encoding: "utf8", timeout: 5000 });
    expect(fixtureEval().passRate).toBe(1);
    expect(JSON.parse(run("eval").stdout).passRate).toBe(1);
    expect(run("policy", "set", "regretModel.vetoThreshold", "0.62").status).toBe(0);
    expect(JSON.parse(run("policy", "show").stdout).regretModel.vetoThreshold).toBe(.62);
    expect(run("policy", "set", "observability.ledgerEnabled", "false").status).not.toBe(0);
    expect(JSON.parse(run("replay", "--snapshot").stdout).checkpoint).toBeGreaterThan(0);
    expect(run("replay", "--full").status).toBe(0);
  } finally { rmSync(dir, { force: true, recursive: true }); }
});

it("serves packaged assets, snapshots and actual fixture skill promotion only on loopback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "super-start-"));
  const server = startFixtureServer({ directory: dir, port: 0, env: { OI_API_OWNER_TOKEN: PLACEHOLDER_OWNER_TOKEN } });
  try {
    await once(server, "listening");
    const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("Expected TCP address");
    expect(addr.address).toBe("127.0.0.1");
    const base = `http://127.0.0.1:${addr.port}`;
    const page = await fetch(`${base}/`);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const html = await page.text();
    expect(html).toContain("Local fixture mode");
    expect(html).toContain('href="#console"');
    expect(html).toContain('href="#flows"');
    expect(html).toContain('id="flows" tabindex="-1"');
    expect(html).not.toContain(PLACEHOLDER_OWNER_TOKEN);
    expect((await fetch(`${base}/assets/console.js`)).headers.get("content-type")).toContain("javascript");
    for (const asset of ["finance-panel.js", "skills-finance-panel.js", "flows-editor.js", "trace-panel.js", "flows.js"]) {
      expect((await fetch(`${base}/assets/${asset}`)).headers.get("content-type")).toContain("javascript");
    }
    expect(await (await fetch(`${base}/console.css`)).text()).toContain("min-block-size:44px");
    const authorization = `Bearer ${PLACEHOLDER_BEARER}`;
    const view = () => fetch(`${base}/console/state`, { headers: { authorization } }).then(x => x.json());
    const initial = await view() as { approvals: { targetType: string; id: string }[]; ledger: { taskId: string; evidence: { kind: string }[]; ownerId?: string }[];
      traceTree: { spanId: string }[]; skills: { id: string; mode: string }[]; finance: { provenance: string; unit: string; fixtureId: string } };
    expect(initial.skills).toHaveLength(8);
    expect(initial.skills[0]).toMatchObject({ id: "ab-test-design", mode: "data-only-fixture" });
    expect(initial.finance).toMatchObject({ provenance: "synthetic-fixture", unit: "synthetic-unit", fixtureId: "ohlcv-trend-pullback" });
    expect(initial.ledger.some(item => item.taskId === "fixture-skill-review" && item.evidence.some(evidence => evidence.kind === "test_output"))).toBe(true);
    expect(initial.ledger.some(item => item.ownerId)).toBe(false);
    expect(initial.traceTree[0]?.spanId).toBe("fixture-run");
    const skill = initial.approvals.find(item => item.targetType === "skill")!;
    const post = (path: string, body: object) => fetch(`${base}${path}`, { method: "POST", headers: { authorization, "x-oi-owner-token": PLACEHOLDER_OWNER_TOKEN }, body: JSON.stringify(body) });
    const input = { type: "skill", id: skill.id, choice: "approve" };
    const challenge = await (await post("/owner/challenge", input)).json() as { nonce: string };
    expect((await post("/owner/decision", { ...input, ...challenge })).status).toBe(200);
    expect((await view() as typeof initial).approvals.some(item => item.targetType === "skill")).toBe(false);
  } finally {
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    rmSync(dir, { force: true, recursive: true });
  }
});
