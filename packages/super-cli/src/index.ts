// Copyright (c) the project owner
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createCatalog, listenLoopback, OwnerDecisionService, PLACEHOLDER_BEARER, toConsoleFinanceSummary, type CatalogResponse } from "@open-instinct/api-mcp";
import { getFinanceFixture, runSmaCrossoverBacktest } from "@open-instinct/finance-fixtures";
import { OrchestraEventLog } from "@open-instinct/agent-orchestra";
import { Checkers, evaluateSuite } from "@open-instinct/eval-harness";
import { normalizeFlow, type FlowDefinition } from "@open-instinct/flows";
import { AUTONOMOUS_OWNER_POLICY_DEFAULTS, OwnerPolicyStore, type OwnerPolicyAuditEntry, type OwnerPolicyPatch } from "@open-instinct/owner-policy";
import { JsonlOutcomeJournal, OutcomeLedger, type JournalRow } from "@open-instinct/outcome-ledger";
import { SkillLab } from "@open-instinct/skill-lab";
import { listRound17SkillIndex, searchPluginSkills } from "@open-instinct/plugin-skills";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const ownerId = "local-owner";
const reviewId = "fixture-skill-review";
const fixtureApproval = "fixture-approval-v1";
const skillId = "fixture-briefing";
const fixtureFlow: FlowDefinition = normalizeFlow({
  id: "fixture-greeting",
  name: "Fixture greeting flow",
  trigger: { kind: "keyword", keywords: ["hello", "help"] },
  nodes: [
    { id: "trigger", kind: "trigger" },
    { id: "record-demo", kind: "action", action: "fixture.record", input: { source: "dry-run only" } },
    { id: "reply", kind: "message", text: "A fake response from the fixture channel." },
    { id: "end", kind: "end" },
  ],
  edges: [
    { from: "trigger", port: "next", to: "record-demo" },
    { from: "record-demo", port: "next", to: "reply" },
    { from: "reply", port: "next", to: "end" },
  ],
});
const page = (nonce: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Instinct Super</title><link rel="stylesheet" href="/console.css"><script type="importmap" nonce="${nonce}">{"imports":{"@open-instinct/flows":"/assets/flows.js"}}</script><script type="module" src="/bootstrap.js"></script></head><body><a class="skip-link" href="#console">Skip to console</a><a class="skip-link" href="#flows">Skip to flows editor</a><main class="shell"><h1>Open Instinct Super</h1><p>Local fixture mode. No providers are connected.</p><form id="connect"><label for="bearer">Catalog bearer</label><input type="password" id="bearer" autocomplete="off" required><label for="owner-token">Owner token (optional)</label><input type="password" id="owner-token" autocomplete="off"><button type="submit">Connect</button></form><div id="console" tabindex="-1"></div><div id="flows" tabindex="-1"></div></main></body></html>`;
const css = `:root{color-scheme:light}body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#14213d;background:#f5f7fb}.shell{max-inline-size:62rem;margin:clamp(.5rem,4vw,2rem) auto;padding:clamp(.5rem,3vw,1.5rem);overflow-wrap:anywhere}section,form,#flows details{background:#fff;border:1px solid #dce1eb;padding:1rem;margin:.8rem 0;border-radius:.6rem}label{display:block;margin-block:.5rem}input,button,select,textarea{font:inherit}button{margin:.4rem;min-block-size:44px;min-inline-size:44px;max-inline-size:100%;overflow-wrap:anywhere;cursor:pointer}input,select,textarea{max-inline-size:100%;box-sizing:border-box}select{min-block-size:44px}textarea{display:block;width:100%;min-block-size:5rem}fieldset{min-inline-size:0;border:1px solid #dce1eb;border-radius:.4rem;margin-block:1rem;padding:1rem}details>summary{display:flex;align-items:center;min-block-size:44px;font-weight:700;cursor:pointer}article{border-block-start:1px solid #dce1eb;padding-block:.5rem}:focus-visible{outline:3px solid #174f9b;outline-offset:3px}.skip-link{position:absolute;inset-inline-start:-10000px;inset-block-start:0;z-index:100;background:#fff;color:#14213d;padding:.75rem;border:2px solid #174f9b;border-radius:.25rem}.skip-link:focus-visible{inset-inline-start:.5rem}[data-connection]{font-weight:600}h2,h3{margin-block:.2rem .5rem}code{overflow-wrap:anywhere}.flows-editor nav ul{display:flex;flex-wrap:wrap;gap:1rem;padding-inline-start:1.25rem}.flows-editor nav a{display:inline-flex;align-items:center;min-block-size:44px;padding-inline:.4rem}.flows-editor button{min-block-size:44px;padding:.35rem .75rem}.ledger-state{display:inline-block;border-radius:1rem;background:#e3f2ff;padding:.1rem .6rem;font-size:.85em}`;
const bootstrap = (flows: readonly FlowDefinition[]) => `import { ApiConsolePort, mountConsole, mountFlowsEditor } from '/assets/console.js';
const fixtureFlows = ${JSON.stringify(flows)};
mountFlowsEditor(document.querySelector('#flows'), fixtureFlows);
let unmount;
const form = document.querySelector('#connect');
form.addEventListener('submit', event => {
  event.preventDefault();
  const bearer = document.querySelector('#bearer').value;
  const ownerToken = document.querySelector('#owner-token').value;
  form.reset();
  unmount?.();
  const root = document.querySelector('#console');
  try {
    const port = new ApiConsolePort({ bearer, ownerToken: ownerToken || undefined });
    unmount = mountConsole(root, port);
  } catch { root.textContent = 'Enter a valid catalog bearer.'; root.focus(); }
});`;

type Env = Readonly<Record<string, string | undefined>>;
function openState(directory: string, writable: boolean, journal = new JsonlOutcomeJournal(directory)) {
  const rows: JournalRow[] = [];
  const replayedPolicy: OwnerPolicyAuditEntry[] = [];
  for (const row of journal.replay()) {
    rows.push(row);
    if (row.kind === "audit" && "changeKind" in row.entry) replayedPolicy.push(row.entry as OwnerPolicyAuditEntry);
  }
  const policy = new OwnerPolicyStore({ replayAudit: replayedPolicy,
    ...(writable ? { auditSink: (entry: OwnerPolicyAuditEntry) => journal.append([{ kind: "audit", entry }]) } : {}) });
  if (writable) rows.push(...policy.getAuditLog().slice(replayedPolicy.length).map(entry => ({ kind: "audit" as const, entry })));
  const ledger = new OutcomeLedger({ journal, initialRows: rows, ...(writable ? { ownerPolicy: policy } : {}) });
  return { journal, ledger, policy };
}
function fixtureEvents(output: string, ms: number) {
  const log = new OrchestraEventLog("packaged-fixture");
  log.append({ kind: "run.started", timestampMs: 0, payload: { initialAgentId: "fixture-agent" } });
  log.append({ kind: "run.completed", timestampMs: ms, payload: { finalOutput: output, wallTimeMs: ms } });
  return log.events();
}
export function fixtureEval() {
  return evaluateSuite("packaged-fixture", [{ episodeId: "packaged-fixture", events: fixtureEvents("Fixture summary ready", 20),
    checkers: [Checkers.completedStatus(), Checkers.outputIncludes("Fixture summary")] }]);
}
function asset(contentType: string, body: string, csp: string): CatalogResponse { return { status: 200, contentType, body, headers: { "content-security-policy": csp, "referrer-policy": "no-referrer" } }; }

/** Starts only a fixture API/console and always binds loopback. Provider configuration is not consumed. */
export function startFixtureServer({ directory, port, env }: { directory: string; port: number; env: Env }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid loopback port");
  const journal = new JsonlOutcomeJournal(directory);
  const release = journal.acquireWriterLease();
  try {
    const { ledger } = openState(directory, true, journal);
    if (!ledger.getTask(reviewId)) {
      ledger.openTask({ taskId: reviewId, ownerId, requestText: "Review a packaged fixture skill" });
      ledger.addEvidence(reviewId, { kind: "test_output", summary: "Synthetic local fixture only; no provider calls." });
    }
    const lab = new SkillLab(ledger);
    const skillCatalog = listRound17SkillIndex().map(skill => ({ id: skill.id, version: skill.version, title: skill.title,
      summary: skill.summary, repository: skill.repository, license: skill.license, mode: "data-only-fixture" as const }));
    const financeFixture = getFinanceFixture("ohlcv-trend-pullback");
    if (!financeFixture || financeFixture.kind !== "ohlcv") throw new Error("Missing local synthetic finance fixture");
    const financeSummary = toConsoleFinanceSummary(financeFixture.id, runSmaCrossoverBacktest({
      bars: financeFixture.bars, initialCash: 1_000, fastPeriod: 2, slowPeriod: 3, quantity: 1, feeRate: 0.001, slippageBps: 5,
    }));
    let proposal: string | undefined;
    if (!lab.getSkill(skillId, 1)) {
      const skill = lab.registerDraft({ skillId, version: 1, title: "Fixture Briefing", instructionsMarkdown: "Summarize a supplied fixture.", requiredCapabilities: [], triggerDescription: "A local fixture" });
      if (skill.status === "draft") proposal = lab.evaluateCandidateAB({ skill, episodes: [{ episodeId: "fixture", baselineEvents: fixtureEvents("Not ready", 40), candidateEvents: fixtureEvents("Fixture summary ready", 20), checkers: [Checkers.outputIncludes("Fixture summary")] }] }).proposalId;
    }
    const bearer = env.OI_API_BEARER_TOKEN ?? PLACEHOLDER_BEARER;
    if (env.OI_API_OWNER_TOKEN === bearer) throw new Error("Use a distinct owner token");
    let summarizedAuditCount = -1;
    let fixtureApprovalDecided = false;
    let recentDecisionTimeline: Array<{ at: string; event: string }> = [];
    const decisionSummary = () => {
      const count = ledger.auditRecordCount();
      if (count !== summarizedAuditCount) {
        const decisions = ledger.auditRecords().filter(entry => "kind" in entry && (entry.kind === "owner.decision" || entry.kind === "skill.owner_decision"));
        fixtureApprovalDecided = decisions.some(entry => "kind" in entry && entry.kind === "owner.decision" && entry.details.id === fixtureApproval);
        recentDecisionTimeline = decisions.slice(-20).map(entry => ({ at: "atMs" in entry ? new Date(entry.atMs).toISOString() : "",
          event: "kind" in entry && entry.kind === "skill.owner_decision" ? "Fixture skill decision recorded" : "Fixture approval decision recorded" }));
        summarizedAuditCount = count;
      }
      return { fixtureApprovalDecided, recentDecisionTimeline };
    };
    const decidedApproval = () => decisionSummary().fixtureApprovalDecided;
    const service = env.OI_API_OWNER_TOKEN ? new OwnerDecisionService(env.OI_API_OWNER_TOKEN, {
      ledger, ownerId,
      getPending: (type, id) => type === "skill" ? (id === proposal && lab.getSkill(skillId, 1)?.status === "draft" ? { type, id, taskId: reviewId } : undefined)
        : id === fixtureApproval && !decidedApproval() ? { type, id } : undefined,
      commitSkill: (target, choice, decisionOwner) => { lab.applyOwnerDecision(target.id, choice === "approve" ? "promote" : "reject", { taskId: target.taskId, ownerId: decisionOwner }); },
    }) : undefined;
    const catalog = createCatalog([{ name: "fixture.summary", description: "Metadata for an offline fixture; not callable", inputSchema: { type: "object" } }], bearer, {
      ownerDecisions: service, snapshot: () => {
        const summary = decisionSummary();
        return { chat: [], agents: [{ id: "fixture-agent", state: "idle" }],
          timeline: [{ at: "Startup", event: "Fixture-only server ready" }, ...summary.recentDecisionTimeline],
          memory: [{ note: "Local fixture", why: "No real providers configured by this launcher" }],
          skills: skillCatalog,
          finance: financeSummary,
          approvals: [...(!summary.fixtureApprovalDecided ? [{ id: fixtureApproval, label: "Review mock approval", targetType: "approval" as const }] : []),
            ...(proposal && lab.getSkill(skillId, 1)?.status === "draft" ? [{ id: proposal, label: "Review Fixture Briefing", targetType: "skill" as const }] : [])],
          permissions: [],
          ledger: ledger.listTasks({ ownerId }).map(task => ({ taskId: task.taskId, state: task.state,
            ...(task.headlineResult ? { headlineResult: task.headlineResult } : {}),
            ...(task.blockerOrFailureDetail ? { blockerOrFailureDetail: task.blockerOrFailureDetail } : {}),
            ...(task.nextActionRecommended ? { nextActionRecommended: task.nextActionRecommended } : {}),
            evidence: task.evidence.map(({ kind, summary: evidenceSummary }) => ({ kind, summary: evidenceSummary })) })),
          traceTree: [{ spanId: "fixture-run", name: "Fixture-only run", kind: "run", startMs: 0, endMs: 12, durationMs: 12, status: "ok",
            children: [{ spanId: "fixture-summary", parentSpanId: "fixture-run", name: "fixture.summary", kind: "tool", startMs: 4, endMs: 8, durationMs: 4, status: "ok", children: [] }] }] };
      },
    });
    const nonce = randomBytes(18).toString("base64url");
    const csp = `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`;
    const consoleEntry = new URL("../../web-console/dist/index.js", import.meta.url);
    const flowEntry = new URL("../../flows/dist/index.js", import.meta.url);
    const assets = new Map<string, CatalogResponse>([
      ["/", asset("text/html; charset=utf-8", page(nonce), csp)],
      ["/console.css", asset("text/css; charset=utf-8", css, csp)],
      ["/bootstrap.js", asset("text/javascript; charset=utf-8", bootstrap([fixtureFlow]), csp)],
      ["/assets/console.js", asset("text/javascript; charset=utf-8", readFileSync(consoleEntry, "utf8"), csp)],
      ["/assets/api-port.js", asset("text/javascript; charset=utf-8", readFileSync(new URL("./api-port.js", consoleEntry), "utf8"), csp)],
      ["/assets/finance-panel.js", asset("text/javascript; charset=utf-8", readFileSync(new URL("./finance-panel.js", consoleEntry), "utf8"), csp)],
      ["/assets/skills-finance-panel.js", asset("text/javascript; charset=utf-8", readFileSync(new URL("./skills-finance-panel.js", consoleEntry), "utf8"), csp)],
      ["/assets/trace-panel.js", asset("text/javascript; charset=utf-8", readFileSync(new URL("./trace-panel.js", consoleEntry), "utf8"), csp)],
      ["/assets/flows-editor.js", asset("text/javascript; charset=utf-8", readFileSync(new URL("./flows-editor.js", consoleEntry), "utf8"), csp)],
      ["/assets/flows.js", asset("text/javascript; charset=utf-8", readFileSync(flowEntry, "utf8"), csp)],
    ]);
    const server = listenLoopback(req => req.method === "GET" && req.remoteAddress === "127.0.0.1" && (!req.origin || req.origin === `http://${req.host}`)
      ? assets.get(req.path) ?? catalog(req) : catalog(req), port);
    server.once("close", release);
    server.once("error", release);
    return server;
  } catch (error) { release(); throw error; }
}

function setPolicyLeaf(policy: OwnerPolicyStore, path: string, value: unknown) {
  const [group, ...keys] = path.split(".");
  if (!group || !keys.length || !["voice", "toolRuntime", "permissionBroker", "regretModel"].includes(group)) throw new Error("Unknown or read-only owner setting");
  let schema: unknown = AUTONOMOUS_OWNER_POLICY_DEFAULTS;
  for (const key of [group, ...keys]) {
    if (!schema || typeof schema !== "object" || Array.isArray(schema) || !Object.hasOwn(schema, key)) throw new Error("Unknown owner setting");
    schema = (schema as Record<string, unknown>)[key];
  }
  const valid = schema === null ? value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0)
    : Array.isArray(schema) ? Array.isArray(value) && value.every(item => typeof item === "string")
    : ["string", "boolean", "number"].includes(typeof schema) && typeof schema === typeof value &&
      (typeof value !== "number" || (Number.isFinite(value) && value >= 0));
  if (!valid) throw new Error("Invalid owner setting type or value");
  const patch = [group, ...keys].reduceRight<unknown>((inner, key) => ({ [key]: inner }), value) as OwnerPolicyPatch;
  policy.updateSettings(patch, ownerId, `CLI updated ${path}`);
}

export async function runCli(args: readonly string[], env: Env = process.env) {
  const [command, action, name, ...extra] = args;
  const directory = resolve(env.OI_SUPER_STATE_DIR ?? join(homedir(), ".open-instinct-super"));
  const output = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  if (!command || command === "--help" || command === "help") { console.log("open-instinct-super start [port] | check | replay [--full|--snapshot] | policy show | policy set <path> <json> | skills search <query> | eval"); return; }
  if (command === "skills" && action === "search" && name) {
    output(searchPluginSkills([name, ...extra].join(" ")));
    return;
  }
  if (command === "start" && !name) {
    const server = startFixtureServer({ directory, port: Number(action ?? env.OI_SUPER_PORT ?? "8765"), env });
    await once(server, "listening");
    const info = server.address();
    if (!info || typeof info === "string") throw new Error("Unexpected loopback address");
    const stop = () => { server.close(); server.closeAllConnections(); };
    process.once("SIGINT", stop); process.once("SIGTERM", stop);
    server.once("close", () => { process.off("SIGINT", stop); process.off("SIGTERM", stop); });
    console.log(`Fixture console: http://127.0.0.1:${info.port}/`); return;
  }
  if (command === "check" && !action) {
    for (const script of [["check-node", "--strict"], ["check-architecture"], ["check-bench"]]) {
      const [file, ...flags] = script as [string, ...string[]];
      const result = spawnSync(process.execPath, [`tools/${file}.mjs`, ...flags], { cwd: repo, stdio: "inherit", timeout: 90_000, killSignal: "SIGKILL" });
      if (result.status !== 0) throw new Error(`${file} did not pass`);
    }
    return;
  }
  if (command === "eval" && !action) { output(fixtureEval()); return; }
  if (command === "replay" && !name && (!action || action === "--full" || action === "--snapshot")) {
    const journal = new JsonlOutcomeJournal(directory);
    const release = action === "--snapshot" ? journal.acquireWriterLease() : undefined;
    try {
      const { ledger } = openState(directory, false, journal);
      if (action === "--full") for (const _row of journal.replay({ full: true })) { /* check historical bytes */ }
      const checkpoint = action === "--snapshot" ? journal.writeSnapshot() : undefined;
      output({ tasks: ledger.listTasks().length, audit: ledger.auditRecords().length, activeSkills: new SkillLab(ledger).listActiveSkills().length, checkpoint });
    } finally { release?.(); }
    return;
  }
  if (command === "policy" && action === "show" && !name) { output(openState(directory, false).policy.settings); return; }
  if (command === "policy" && action === "set" && name && extra.length === 1) {
    const value = JSON.parse(extra[0]!);
    const journal = new JsonlOutcomeJournal(directory);
    const release = journal.acquireWriterLease();
    try { const { policy } = openState(directory, true, journal); setPolicyLeaf(policy, name, value); output({ changed: name }); }
    finally { release(); }
    return;
  }
  throw new Error("Unknown command or arguments; run open-instinct-super --help");
}
