#!/usr/bin/env node
// Copyright (c) the project owner

/**
 * Zero-dependency benchmark budget verifier (`tools/check-bench.mjs`).
 *
 * Runs deterministic hot-path micro-benchmarks across `@open-instinct/perf`,
 * `@open-instinct/language-ux`, `@open-instinct/agent-orchestra`, and other first-party packages (using fake clocks
 * where async timers are involved), compares measured `meanMs` / `p99Ms` against
 * `bench/budgets.json`, prints a Markdown/table summary, and exits non-zero if any
 * metric regresses beyond `budget * (1 + tolerance)`.
 */

import fs from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BackpressureStream,
  ConcurrencyLimiter,
  evaluateBenchBudgets,
  FakePerfClock,
  fanOutWithPartialResults,
  MicroBench,
  runParallelTools,
  TtlCache,
} from "../packages/perf/dist/index.js";
import { detectLanguage, parseApprovalVerdict } from "../packages/language-ux/dist/index.js";
import { buildSpanTree, MessagePressureController, OrchestraEventLog, replayEventLog, replayTraceBundle, serializeTraceBundle } from "../packages/agent-orchestra/dist/index.js";
import { OwnerPolicyStore } from "../packages/owner-policy/dist/index.js";
import { createEffectWakeScheduler, JournalEffectReceiver, JsonlOutcomeJournal, OutcomeLedger, SelfAuditVerifier } from "../packages/outcome-ledger/dist/index.js";

import { calibrateReplay, RegretVetoPredictor } from "../packages/regret-model/dist/index.js";
import { SkillLab } from "../packages/skill-lab/dist/index.js";
import { startFixtureServer } from "../packages/super-cli/dist/index.js";

import { createCatalog, MockCatalogTransport, OwnerDecisionService, PLACEHOLDER_BEARER, PLACEHOLDER_OWNER_TOKEN } from "../packages/api-mcp/dist/index.js";
import { ToolCatalog } from "../packages/tool-catalog/dist/index.js";
import { MemoryStore, recallPlainMemory, serializePlainMemory } from "../packages/memory-evolve/dist/index.js";
import { createBrowserInspectTool, createDocsLookupTool, createUiAssertTool, InMemoryDocsIndex, MockBrowserAdapter } from "../packages/tool-runtime/dist/index.js";
import { ToolAuditRedactor } from "../packages/audit-redaction/dist/index.js";
import { ApiConsolePort, renderConsole } from "../packages/web-console/dist/index.js";

import { parseChatStream } from "../packages/http-adapters/dist/index.js";

import { ContentHashArtifactStore, redactEvaluationFields, shadowModel } from "../packages/eval-harness/dist/index.js";

import { loadSkillPlugin, skillSignaturePayload } from "../packages/plugin-skills/dist/index.js";
import { atr, bollingerBands, ema, macd, rsi, runSmaCrossoverBacktest, sma } from "../packages/finance-fixtures/dist/index.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_BUDGET_PATH = path.join(REPO_ROOT, "bench", "budgets.json");

export async function runCoreBenchSuite(bench = new MicroBench({ iterations: 80, warmupIterations: 15 })) {

  // Seven finance hot paths each use 50,000 deterministic synthetic OHLCV bars.
  // One unmeasured warm-up is followed by three measured samples; p50 is the median-of-three throughput run.
  const financeCloses = Array.from({ length: 50_000 }, (_, i) => 100 + 0.0002 * i + 2.4 * Math.sin(i / 83) + 0.8 * Math.sin(i / 19));
  const financeBars = financeCloses.map((close, i) => {
    const open = i === 0 ? close : financeCloses[i - 1];
    return { step: i, open, high: Math.max(open, close) + 0.35 + (i % 11) * 0.01,
      low: Math.min(open, close) - 0.35 - (i % 7) * 0.01, close, volume: 100 + (i % 97) };
  });
  const financeTasks = [
    ["finance.sma.50000", () => sma(financeCloses, 20)],
    ["finance.ema.50000", () => ema(financeCloses, 20)],
    ["finance.rsi.50000", () => rsi(financeCloses, 14)],
    ["finance.macd.50000", () => macd(financeCloses, 12, 26, 9)],
    ["finance.atr.50000", () => atr(financeBars, 14)],
    ["finance.bollingerBands.50000", () => bollingerBands(financeCloses, 20, 2)],
    ["finance.smaBacktest.50000", () => runSmaCrossoverBacktest({ bars: financeBars, initialCash: 1_000_000, fastPeriod: 20, slowPeriod: 50, quantity: 1 })],
  ];
  for (const [name, run] of financeTasks) bench.add(name, run, { iterations: 3, warmupIterations: 1 });

  // 1. TtlCache hit latency (200 samples + 40 warmup to stabilize JIT before measuring p95/p99)
  const cache = new TtlCache({ maxEntries: 512, defaultTtlMs: 60_000 });
  for (let i = 0; i < 100; i++) {
    cache.set(`tool:weather:${i}`, { tempC: 22 + (i % 5) });
  }
  let cacheIdx = 0;
  bench.add(
    "perf.ttlCache.hit",
    () => {
      cacheIdx = (cacheIdx + 1) % 100;
      return cache.get(`tool:weather:${cacheIdx}`);
    },
    { iterations: 200, warmupIterations: 50 },
  );

  // 2. Parallel tool runner scheduling overhead (8 simulated 50ms tasks @ concurrency 4 on FakePerfClock)
  bench.add(
    "perf.parallelTools.8x_concurrency4_overhead",
    async () => {
      const fakeClock = new FakePerfClock(0);
      const tasks = Array.from({ length: 8 }, (_, idx) => ({
        id: `t-${idx}`,
        toolName: "mock_fetch",
        timeoutMs: 200,
        execute: async ({ signal }) => {
          await fakeClock.sleep(50, signal);
          return idx;
        },
      }));
      const res = await runParallelTools(tasks, { concurrency: 4, clock: fakeClock });
      if (res.wallTimeMs !== 100) {
        throw new Error(`Expected simulated wallTimeMs=100, got ${res.wallTimeMs}`);
      }
    },
    { iterations: 40, warmupIterations: 8 },
  );

  for (const workers of [1, 2, 4, 8]) {
    bench.add(`perf.fanOut.8_items.${workers}_workers`, async () => {
      const clock = new FakePerfClock(0);
      const branches = Array.from({ length: 8 }, (_, i) => ({ branchId: `fixture-${i}`, timeoutMs: 200,
        run: async ({ signal }) => { await clock.sleep(50, signal); return i; } }));
      const result = await fanOutWithPartialResults(branches, { concurrency: workers, clock });
      if (result.wallTimeMs !== Math.ceil(8 / workers) * 50 || result.succeeded.length !== 8 || result.ordered.some((r, i) => !r.ok || r.value !== i)) {
        throw new Error(`Fan-out fixture failed at ${workers} workers: ${result.wallTimeMs}ms`);
      }
    }, { iterations: 60, warmupIterations: 16 });
  }

  // 3. BackpressureStream 256-token throughput with highWaterMark=16
  bench.add(
    "perf.backpressureStream.256_tokens",
    async () => {
      const stream = new BackpressureStream({ highWaterMark: 16 });
      const producer = (async () => {
        for (let i = 0; i < 256; i++) {
          await stream.push(`tok_${i}`);
        }
        stream.close();
      })();
      let count = 0;
      for await (const _tok of stream) {
        count += 1;
      }
      await producer;
      if (count !== 256) throw new Error(`Expected 256 tokens, got ${count}`);
    },
    { iterations: 40, warmupIterations: 8 },
  );

  // 4. language-ux detectLanguage
  const sampleSentences = [
    "Please check my calendar for next Friday morning and book a flight.",
    "Hola, por favor reserva una mesa para mañana por la noche.",
    "عايز أحجز تذكرة سفر بكرة الصبح عشان الشغل",
    "Bonjour, pouvez-vous vérifier mon agenda pour demain matin ?",
  ];
  let sIdx = 0;
  bench.add("languageUx.detectLanguage", () => {
    sIdx = (sIdx + 1) % sampleSentences.length;
    return detectLanguage(sampleSentences[sIdx]);
  });

  // 5. language-ux strict parseApprovalVerdict
  const sampleVerdicts = ["approve K7P2", "apruebo K7P2", "موافق K7P2", "ok K7P2"];
  let vIdx = 0;
  bench.add("languageUx.parseApprovalVerdict", () => {
    vIdx = (vIdx + 1) % sampleVerdicts.length;
    return parseApprovalVerdict(sampleVerdicts[vIdx], "K7P2", { involvesMoney: true });
  });

  // 6. agent-orchestra replayEventLog over 200 events
  const seedLog = new OrchestraEventLog("bench-run");
  seedLog.append({ timestampMs: 1000, kind: "run.started", payload: { initialAgentId: "planner" } });
  for (let i = 0; i < 98; i++) {
    seedLog.append({
      timestampMs: 1000 + i * 5,
      kind: "model.responded",
      agentId: "researcher",
      payload: { text: `step-${i}`, tokensUsed: 20, costUsd: 0.0005 },
    });
    seedLog.append({
      timestampMs: 1002 + i * 5,
      kind: "scratchpad.updated",
      payload: { key: `slot_${i % 8}`, value: `v_${i}` },
    });
  }
  seedLog.append({
    timestampMs: 2000,
    kind: "run.completed",
    payload: { finalOutput: "done", wallTimeMs: 1000 },
  });
  const frozenEvents = seedLog.events();

  bench.add("orchestra.replayEventLog.200_events", () => {
    return replayEventLog(frozenEvents);
  });

  const traceLog = new OrchestraEventLog("bench-trace", [], { maxEvents: 512 });
  traceLog.append({ timestampMs: 0, kind: "span.started", spanId: "run", payload: { name: "Run", spanKind: "run" } });
  for (let agent = 0; agent < 10; agent++) {
    const agentId = `agent-${agent}`;
    traceLog.append({ timestampMs: 1, kind: "span.started", spanId: agentId, agentId, payload: { name: `Agent ${agent}`, spanKind: "agent", parentSpanId: "run" } });
    for (let tool = 0; tool < 10; tool++) {
      const spanId = `tool-${agent}-${tool}`;
      traceLog.append({ timestampMs: 2 + tool, kind: "span.started", spanId, agentId,
        payload: { name: `Tool ${tool}`, spanKind: "tool", parentSpanId: agentId } });
    }
  }
  for (let agent = 0; agent < 10; agent++) {
    const agentId = `agent-${agent}`;
    for (let tool = 0; tool < 10; tool++) traceLog.append({ timestampMs: 20, kind: "span.ended", spanId: `tool-${agent}-${tool}`, agentId, payload: { status: "ok" } });
    traceLog.append({ timestampMs: 21, kind: "span.ended", spanId: agentId, agentId, payload: { status: "ok" } });
  }
  traceLog.append({ timestampMs: 22, kind: "span.ended", spanId: "run", payload: { status: "ok" } });
  const traceSpans = Object.values(traceLog.project().spans);
  const traceBundle = serializeTraceBundle(traceLog.runId, traceLog.events());
  bench.add("orchestra.spanTree.build.111_spans", () => {
    const tree = buildSpanTree(traceSpans);
    if (tree.length !== 1 || tree[0]?.children.length !== 10 || tree[0]?.children[0]?.children.length !== 10) throw new Error("trace-tree benchmark fixture mismatch");
    return tree;
  }, { iterations: 40, warmupIterations: 10 });
  bench.add("orchestra.traceBundle.replay.111_spans", () => {
    const replayed = replayTraceBundle(traceBundle);
    if (Object.keys(replayed.state.spans).length !== 111 || replayed.tree.length !== 1 || replayed.tree[0]?.children.length !== 10) throw new Error("trace replay benchmark fixture mismatch");
    return replayed;
  }, { iterations: 40, warmupIterations: 10 });

  bench.add("orchestra.eventLog.append.1024_bounded", () => {
    const bounded = new OrchestraEventLog("bench-window", [], { maxEvents: 256 });
    for (let i = 0; i < 1_024; i++) bounded.append({ timestampMs: i, kind: "tool.called", payload: { fixture: i } });
    if (bounded.events().length !== 256 || bounded.lastSeq() !== 1_024 || !bounded.project().eventsTruncated) throw new Error("bounded event-window invariant failed");
  }, { iterations: 30, warmupIterations: 8 });

  bench.add("perf.backpressureStream.waiterCap.128", async () => {
    const consumerStream = new BackpressureStream({ highWaterMark: 1, maxPendingConsumers: 64, maxBlockedProducers: 64 });
    const consumers = Array.from({ length: 128 }, () => consumerStream.next());
    if (consumerStream.pendingConsumerCount() !== 64) throw new Error("pending-consumer cap not enforced");
    consumerStream.abort(new Error("benchmark cleanup"));
    await Promise.allSettled(consumers);
    const producerStream = new BackpressureStream({ highWaterMark: 1, maxPendingConsumers: 64, maxBlockedProducers: 64 });
    const producers = Array.from({ length: 128 }, (_, i) => producerStream.push(i));
    if (producerStream.blockedProducerCount() !== 64 || producerStream.bufferedCount() > 64) throw new Error("blocked-producer cap not enforced");
    producerStream.abort(new Error("benchmark cleanup"));
    await Promise.allSettled(producers);
  }, { iterations: 30, warmupIterations: 8 });

  bench.add("perf.concurrencyLimiter.waiterCap.128", async () => {
    const limiter = new ConcurrencyLimiter(1, { maxQueue: 64 });
    let release;
    const active = limiter.run(() => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    const queued = Array.from({ length: 128 }, () => limiter.run(async () => undefined));
    if (limiter.pendingCount() !== 64) throw new Error("bounded concurrency waiters exceeded their cap");
    release();
    await active;
    const results = await Promise.allSettled(queued);
    if (results.filter(row => row.status === "rejected").length !== 64 || limiter.pendingCount() !== 0) throw new Error("concurrency waiter cleanup failed");
  }, { iterations: 30, warmupIterations: 8 });

  const isolatedWorkerModule = new URL("../packages/perf/test/fixtures/isolation-tools.mjs", import.meta.url).href;
  bench.add("perf.isolatedWorker.echo", async () => {
    const batch = await runParallelTools([{ id: "bench-worker", toolName: "fixture.echo", timeoutMs: 2_000,
      worker: { moduleUrl: isolatedWorkerModule, exportName: "echo", input: { fixture: true } } }], { concurrency: 1 });
    const result = batch.results[0];
    if (!result || result.status !== "ok" || JSON.stringify(result.value) !== '{"fixture":true}') throw new Error("isolated worker result failed");
  }, { iterations: 12, warmupIterations: 3 });

  // 7. owner-policy hot-path evaluate() with 20 scoped rules + overrides
  const policyStore = new OwnerPolicyStore({ nowMs: () => 50_000 });
  for (let i = 0; i < 20; i++) {
    policyStore.addScopedRule({
      label: `Rule ${i}`,
      effect: i % 2 === 0 ? "require_approval" : "allow_autonomous",
      scope: { toolName: `tool.${i}`, targetPrefix: `+${10 + i}` },
      ttlMs: 100_000,
    });
  }
  let pIdx = 0;
  bench.add(
    "ownerPolicy.evaluate.20_rules",
    () => {
      pIdx = (pIdx + 1) % 25;
      return policyStore.evaluate({
        toolName: `tool.${pIdx}`,
        action: "invoke",
        target: `+${10 + pIdx}5551234`,
      });
    },
    { iterations: 200, warmupIterations: 50 },
  );

  // 8. outcome-ledger open + SelfAuditVerifier + closeDone hot path
  const verifier = new SelfAuditVerifier();
  let lIdx = 0;
  bench.add(
    "outcomeLedger.verifyAndClose",
    () => {
      lIdx += 1;
      const ledger = new OutcomeLedger({ nowMs: () => 10_000 });
      ledger.openTask({
        taskId: `t-${lIdx}`,
        ownerId: "owner:1",
        requestText: "Check build and deploy status",
      });
      return verifier.verifyAndCloseInLedger(ledger, {
        taskId: `t-${lIdx}`,
        originalRequest: "Check build and deploy status",
        requiredDeliverables: ["build", "deploy"],
        proposedResult: "Build green and deploy healthy",
        claims: [
          {
            claimId: "c1",
            statement: "Build green",
            tag: "source-says",
            isCurrentFact: true,
            sourceUrl: "https://ci.example/run/1",
          },
        ],
        evidence: [{ kind: "test_output", summary: "vitest: all green" }],
      });
    },
    { iterations: 120, warmupIterations: 30 },
  );

  const stateRows = Array.from({ length: 1_000 }, (_, i) => ({ kind: "audit", entry: { kind: "fixture", atMs: i, actor: "fixture", details: { sequence: i } } }));
  const stateLoadDirectories = Array.from({ length: 15 }, () => {
    const directory = fs.mkdtempSync(path.join(tmpdir(), "oi-state-load-bench-"));
    new JsonlOutcomeJournal(directory).append(stateRows);
    return directory;
  });
  let stateLoadIndex = 0;
  bench.add("superCli.stateLoad.1000_audit_rows", async () => {
    const directory = stateLoadDirectories[stateLoadIndex++];
    if (!directory) throw new Error("state-load benchmark fixture exhausted");
    const server = startFixtureServer({ directory, port: 0, env: {} });
    await once(server, "listening");
    await new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }, { iterations: 12, warmupIterations: 3 });

  const notification = { id: "fake-notice", text: "Fixture ready" };
  let messageTime = 0;
  const pressure = new MessagePressureController({ nowMs: () => (messageTime += 200), settings: {
    enforcePingBudget: true, maxPingsPerWindow: 1, pingWindowMs: 100,
  } });
  bench.add("orchestra.messageAdmission", () => pressure.submit(notification));

  const features = { capability: "draft", action: "summarize", reversible: true };
  const predictor = new RegretVetoPredictor({ ownerPolicy: policyStore });
  predictor.trainOnHistory(Array.from({ length: 100 }, (_, i) => ({
    episodeId: `fake-${i}`, features, outcome: i % 5 ? "owner_approved" : "owner_vetoed",
  })));
  bench.add("regretModel.predict.100_training_rows", () => predictor.predict(features));

  const replay = new OrchestraEventLog("fixture");
  replay.append({ timestampMs: 0, kind: "run.started", payload: { initialAgentId: "lead" } });
  replay.append({ timestampMs: 20, kind: "run.completed", payload: { finalOutput: "done", wallTimeMs: 20 } });
  const events = replay.events();
  const episodes = Array.from({ length: 10 }, (_, i) => ({
    episodeId: `fake-${i}`, baselineEvents: events, candidateEvents: events, checkers: [],
  }));
  bench.add("skillLab.compare.10_pairs", () => {
    const lab = new SkillLab();
    const skill = lab.registerDraft({ skillId: "fixture", version: 1, title: "Fixture",
      instructionsMarkdown: "Summarize", triggerDescription: "fixture", requiredCapabilities: [] });
    return lab.evaluateCandidateAB({ skill, episodes });
  });

  const tools = Array.from({ length: 20 }, (_, i) => ({ name: `fixture-${i}`, description: "Local fixture", inputSchema: { type: "object" } }));
  const mockCatalog = new MockCatalogTransport(createCatalog(tools));
  const request = { method: "GET", path: "/tools", authorization: `Bearer ${PLACEHOLDER_BEARER}` };
  bench.add("apiMcp.list.20_tools", () => mockCatalog.request(request));

  const metadataCatalog = new ToolCatalog();
  metadataCatalog.registerMany(Array.from({ length: 100 }, (_, i) => ({ id: `browser.tool-${String(i).padStart(3, "0")}`, version: "1.0.0",
    title: `Browser read tool ${i}`, description: "Read local browser fixture text", category: "browser", riskLevel: "low", requiredTier: "owner",
    approvalRequirement: "none", readOnly: true, capabilities: ["browser:read"], tags: ["fixture", "browser"],
    inputSchema: { type: "object", properties: { ref: { type: "string" } }, required: ["ref"], additionalProperties: false } })));
  bench.add("toolCatalog.search.100_tools", () => metadataCatalog.search("browser read", { category: "browser", readOnly: true, capability: "browser:read", limit: 20 }));

  const docsIndex = new InMemoryDocsIndex(Array.from({ length: 100 }, (_, i) => ({ id: `doc-${String(i).padStart(3, "0")}`, path: `docs/fixture-${i}.md`, title: `Fixture documentation ${i}`,
    content: "Local fixture documentation describes policy-gated tools and deterministic replay. " + `Record ${i}.` })));
  const docsLookup = createDocsLookupTool(docsIndex);
  const toolContext = { callId: "bench-call", principal: { id: "owner", tier: "owner" }, timestampMs: 0 };
  bench.add("toolRuntime.docsLookup.100_docs", () => docsLookup.execute({ query: "local fixture policy", limit: 5 }, toolContext));
  const browserFixture = new MockBrowserAdapter();
  browserFixture.registerPage("fixture://bench", "Benchmark fixture", Array.from({ length: 100 }, (_, i) => ({ role: "button", name: `Fixture button ${i}`, disabled: false })));
  await browserFixture.navigate("fixture://bench");
  const browserInspect = createBrowserInspectTool(browserFixture);
  const uiAssert = createUiAssertTool(browserFixture);
  const assertions = Array.from({ length: 20 }, (_, i) => ({ role: "button", name: `Fixture button ${80 + i}`, enabled: true }));
  bench.add("toolRuntime.browserInspect.100_elements", () => browserInspect.execute({ query: "fixture", limit: 50 }, toolContext));
  bench.add("toolRuntime.uiAssert.20x100", () => uiAssert.execute({ assertions }, toolContext));

  const auditRedactor = new ToolAuditRedactor();
  const benchmarkSensitiveValue = "local benchmark placeholder value";
  const releaseBenchmarkSensitiveValue = auditRedactor.registerSensitiveValue(benchmarkSensitiveValue);
  const auditEntryFixture = {
    callId: "call-fixture",
    toolName: "fixture.lookup",
    principalId: "fixture-owner",
    argsSummary: {
      query: "local documentation lookup",
      apiKey: "placeholder-only field value",
      nested: { Authorization: "fixture header placeholder", note: `contains ${benchmarkSensitiveValue}` },
      flags: ["read-only", "fixture"],
    },
    reason: "fixture audit entry",
  };
  bench.add("toolRuntime.auditRedaction.12_fields", () => {
    const safe = auditRedactor.redactValue(auditEntryFixture);
    if (JSON.stringify(safe).includes(benchmarkSensitiveValue)) throw new Error("audit-redaction benchmark leaked its fixture value");
    return safe;
  }, { iterations: 120, warmupIterations: 30 });

  const memoryNow = new Date("2026-11-27T10:00:00.000Z");
  const memoryStore = new MemoryStore({ now: () => memoryNow });
  for (let i = 0; i < 100; i++) memoryStore.add({ category: "preference", key: `fixture_${i}`, value: `Prefers window seat for local fixture ${i}`,
    source: "owner_explicit", now: memoryNow });
  const memoryPlainText = serializePlainMemory({ version: 1, savedAt: memoryNow.toISOString(), facts: memoryStore.listAll(true, memoryNow) });
  bench.add("memoryEvolve.plainRecall.100_facts", () => {
    const recalled = recallPlainMemory(memoryPlainText, "window seat", { now: memoryNow, limit: 10 });
    if (recalled.length !== 10) throw new Error("plain memory recall fixture mismatch");
    return recalled;
  });

  const agents = Array.from({ length: 20 }, (_, i) => ({ id: `worker-${i}`, state: "waiting", parentId: "lead" }));
  const view = { chat: [], agents, timeline: [], memory: [], approvals: [], permissions: [] };
  bench.add("webConsole.render.20_agents", () => renderConsole(view));

  bench.add("apiMcp.ownerChallengeAndDecision", () => {
    const service = new OwnerDecisionService(PLACEHOLDER_OWNER_TOKEN, { ledger: new OutcomeLedger(), ownerId: "fixture",
      getPending: (_type, id) => ({ type: "approval", id }), nowMs: () => 100 });
    const input = { type: "approval", id: "fixture", choice: "approve" };
    const { nonce } = service.handle("challenge", PLACEHOLDER_OWNER_TOKEN, input).body;
    if (service.handle("decision", PLACEHOLDER_OWNER_TOKEN, { ...input, nonce }).status !== 200) throw new Error("bench decision failed");
  });

  const snapshotTransport = new MockCatalogTransport(createCatalog([], PLACEHOLDER_BEARER, { snapshot: () => view }));
  const consolePort = new ApiConsolePort({ bearer: PLACEHOLDER_BEARER, fetch: async (url, opts) => {
    const reply = snapshotTransport.request({ method: "GET", path: url, authorization: opts.headers.authorization, ifNoneMatch: opts.headers["if-none-match"] });
    return reply.status === 304 ? new Response(null, { status: 304, headers: reply.headers }) : Response.json(reply.body, { status: reply.status, headers: reply.headers });
  } });
  bench.add("webConsole.refresh.20_agents", () => consolePort.refresh());

  const packet = 'data: {"choices":[{"delta":{"content":"draft"}}]}\n\n';
  const sse = packet.repeat(24) + 'data: {"usage":{"prompt_tokens":10,"completion_tokens":24}}\n\ndata: [DONE]\n\n';
  bench.add("httpAdapters.parseSse.24_deltas", () => parseChatStream(new Response(sse, { headers: { "content-type": "text/event-stream" } }), { inputPerMillion: 1, outputPerMillion: 2 }));

  const benchmarkTurn = { runId: "fixture", agentId: "lead", input: "Draft", systemPrompt: "Fixture", scratchpadSnapshot: {}, toolObservations: [], signal: new AbortController().signal };
  const fakeModel = { generate: async () => ({ text: "draft", tokensUsed: 1, costUsd: 0 }) };
  bench.add("evalHarness.shadowPair", async () => {
    let record;
    const observed = new Promise(resolve => { record = resolve; });
    const model = shadowModel(fakeModel, fakeModel, { artifacts: new ContentHashArtifactStore(), record });
    await model.generate(benchmarkTurn);
    return observed;
  });

  const calibrationRows = Array.from({ length: 500 }, (_, i) => ({ score: (i % 100) / 100, veto: i % 3 === 0 }));
  bench.add("regretModel.calibrate.500_rows", () => calibrateReplay(calibrationRows, 350));

  bench.add("outcomeLedger.idempotentWake", async () => {
    const ledger = new OutcomeLedger({ nowMs: () => 20 });
    ledger.openTask({ taskId: "fixture", ownerId: "fixture", requestText: "fixture" });
    ledger.scheduleFollowUp("fixture", 10, "fixture wake");
    return createEffectWakeScheduler(ledger, { plan: () => ({ kind: "fixture", payload: {} }) }).tick();
  });

  const sample = path.join(REPO_ROOT, "packages/plugin-skills/samples/meeting-notes/1.1.0");
  bench.add("pluginSkills.load.fixture", () => loadSkillPlugin(sample), { iterations: 100, warmupIterations: 20 });

  const redactionFixture = { title: "Fixture title", body: "fixture@example.invalid +1 (202) 555-0111 https://example.invalid record_id:fixture-42 ".repeat(8), internal: "discard" };
  bench.add("evalHarness.redact.fixture", () => redactEvaluationFields(redactionFixture));

  const signingFiles = ["manifest.json", "entry.json", "tests.json"].map(name => fs.readFileSync(path.join(sample, name), "utf8"));
  const signingManifest = JSON.parse(signingFiles[0]);
  bench.add("pluginSkills.signaturePayload", () => skillSignaturePayload(signingManifest, signingFiles[1], signingFiles[2]));

  const receiver = new JournalEffectReceiver(new OutcomeLedger(), () => 0);
  const effectFixture = { kind: "fixture", payload: { b: "second", a: "first" } };
  receiver.accept("bench-fixture", effectFixture);
  bench.add("outcomeLedger.effectReceiptReplay", () => receiver.accept("bench-fixture", effectFixture));

  const journalDir = fs.mkdtempSync(path.join(tmpdir(), "oi-bench-"));
  try {
    const journal = new JsonlOutcomeJournal(journalDir);
    const row = { kind: "audit", entry: { kind: "fixture", atMs: 0, actor: "fixture", details: {} } };
    for (let i = 0; i < 20; i++) journal.append([row]);
    bench.add("outcomeLedger.journal.replay", () => Array.from(journal.replay()), { iterations: 25, warmupIterations: 5 });
    bench.add("outcomeLedger.journal.append", () => journal.append([row]), { iterations: 25, warmupIterations: 5 });
    const checkpoint = new JsonlOutcomeJournal(path.join(journalDir, "snapshot-fixture"));
    const snapLedger = new OutcomeLedger({ journal: checkpoint, nowMs: () => 20 });
    snapLedger.openTask({ taskId: "fixture", ownerId: "fixture", requestText: "check" });
    for (let i = 0; i < 40; i++) snapLedger.addEvidence("fixture", { kind: "test_output", summary: `fixture ${i}` });
    checkpoint.writeSnapshot();
    for (let i = 0; i < 5; i++) checkpoint.append([row]);
    bench.add("outcomeLedger.replay.snapshot_plus_5", () => new OutcomeLedger({ journal: checkpoint }));
    const results = await bench.run();
    releaseBenchmarkSensitiveValue();
    return results;
  } finally {
    fs.rmSync(journalDir, { recursive: true, force: true });
    for (const directory of stateLoadDirectories) fs.rmSync(directory, { recursive: true, force: true });
  }
}

export async function checkBenchCli(budgetPath = DEFAULT_BUDGET_PATH) {
  const config = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  const results = await runCoreBenchSuite();
  const violations = evaluateBenchBudgets(results, config);
  return { results, violations, config };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const customBudgetArg = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_BUDGET_PATH;
  const { results, violations } = await checkBenchCli(customBudgetArg);

  console.log("Benchmark Results:");
  for (const r of results) {
    console.log(
      `  - ${r.name.padEnd(44)} mean=${r.meanMs.toFixed(4)}ms  p50=${r.p50Ms.toFixed(4)}ms  p95=${r.p95Ms.toFixed(4)}ms  p99=${r.p99Ms.toFixed(4)}ms  (${r.opsPerSec} ops/s, n=${r.samples})`,
    );
  }

  if (violations.length > 0) {
    console.error(`\nBenchmark check FAILED with ${violations.length} budget regression(s):`);
    for (const v of violations) {
      console.error(`  - ${v.message}`);
    }
    process.exit(1);
  }

  console.log(`\nBenchmark check PASSED: all ${results.length} metrics within budget.`);
}
