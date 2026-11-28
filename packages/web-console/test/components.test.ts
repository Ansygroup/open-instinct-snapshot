import { expect, it } from "vitest";
import { type ConsoleState, MockConsolePort, renderAgentGraph, renderAudit, renderChat, renderConsole, renderFinancePanel, renderInbox, renderMemory, renderReports, renderTaskAgents, renderTimeline, renderTodos, renderTracePanel, renderWakes } from "../src/index.js";

const fixture: ConsoleState = {
  chat: [{ speaker: "Owner", text: "<img src=x>" }], agents: [{ id: "worker", parentId: "lead", state: "waiting" }],
  timeline: [{ at: "12:00", event: "Draft reviewed" }], memory: [{ note: "Draft format", why: "Owner correction" }],
  approvals: [{ id: 'a"', label: "Review draft" }], permissions: [{ id: "p", label: "Read fixtures" }],
};
it("chat escapes markup and exposes a local form", () => {
  const result = renderChat(fixture, "en");
  expect(result).toContain("&lt;img src=x&gt;");
  expect(result).not.toContain("<img");
  expect(result).toContain("data-chat");
});
it("graph and timeline show the relationship and ordered run events", () => {
  expect(renderAgentGraph(fixture, "en")).toContain("<bdi>lead</bdi> → <bdi><strong>worker</strong></bdi> (<bdi>waiting</bdi>)");
  expect(renderTimeline(fixture, "en")).toContain("<time><bdi>12:00</bdi></time> <bdi>Draft reviewed</bdi>");
});
it("why-trace and inbox render explanations and scoped action IDs", () => {
  const memory = renderMemory(fixture, "en");
  expect(memory).toContain('data-focus-key="memory:');
  expect(memory).toContain("<bdi>Draft format</bdi></summary><bdi>Owner correction</bdi>");
  const result = renderInbox(fixture, "en");
  expect(result).toContain('data-action="approve" data-id="a&quot;"');
  expect(result).toContain('data-action="reject"');
  expect(result).toContain('data-action="revoke" data-id="p"');
});
it("locale switcher renders translated labels and selection", () => {
  const result = renderConsole(fixture, "es");
  expect(result).toContain('value="es" selected');
  expect(result).toContain("Permisos");
  expect(result).toContain('lang="es"');
  const arabic = renderConsole(fixture, "ar");
  expect(arabic).toContain('value="ar" selected');
  expect(arabic).toContain("الموافقات");
  expect(arabic).toContain('lang="ar" dir="rtl"');
});
it("renders replayed trace spans as an escaped nested console panel", () => {
  const traceTree = [{ spanId: "run", name: "Run <fixture>", kind: "run" as const, startMs: 0, endMs: 20, durationMs: 20, status: "ok" as const,
    children: [{ spanId: "tool", parentSpanId: "run", name: "docs.lookup", kind: "tool" as const, startMs: 4, endMs: 8, durationMs: 4, status: "ok" as const, children: [] }] }];
  const rendered = renderTracePanel({ ...fixture, traceTree }, "en");
  expect(rendered).toContain("Run &lt;fixture&gt;");
  expect(rendered).toContain("docs.lookup");
  expect(rendered).toContain("data-span-id=\"tool\"");
  expect(rendered).toContain("20 ms");
  expect(rendered).not.toContain("<fixture>");
  const hostile = renderTracePanel({ traceTree: [{ ...traceTree[0]!, kind: 'tool\" onmouseover=\"<x>' } as unknown as (typeof traceTree)[number]] });
  expect(hostile).not.toContain('onmouseover="<x>');
  expect(hostile).toContain("&lt;x&gt;");
});

it("renders only labelled synthetic finance summaries with localized units and bounded fixture labels", () => {
  const finance = {
    provenance: "synthetic-fixture" as const, unit: "synthetic-unit" as const, fixtureId: "ohlcv-trend-pullback", backtestStatus: "completed" as const,
    finalCash: 1_000, finalEquity: 1_050, maxDrawdown: 0.05, sharpe: 0.8, sortino: null,
    historicalVaR: 0.03, historicalCVaR: 0.04, riskGatesPassed: true,
    positions: [{ assetId: "SIM-ALPHA", quantity: 2 }],
  };
  const rendered = renderConsole({ ...fixture, finance }, "en");
  expect(rendered).toContain("Offline finance summary");
  expect(rendered).toContain("Synthetic-only");
  expect(rendered).toContain("Completed");
  expect(rendered).toContain("1,000");
  expect(rendered).toContain("ohlcv-trend-pullback");
  expect(rendered).toContain("SIM-ALPHA");
  expect(renderFinancePanel({ ...finance, fixtureId: '<img src="x">' } as unknown as typeof finance)).toBe("");
  expect(renderFinancePanel({ ...finance, provenance: "live-account" } as unknown as typeof finance)).toBe("");
  expect(renderFinancePanel(finance, "ar")).toContain("بيانات اصطناعية فقط");
});

it("fixture port pushes graph changes and logs local inbox actions; unsubscribe stops updates", () => {
  const port = new MockConsolePort(fixture);
  const seen: ConsoleState[] = [];
  const stop = port.subscribe(value => seen.push(value));
  port.publish({ ...fixture, agents: [{ id: "lead", state: "done" }] });
  port.dispatch({ kind: "approve", id: 'a"' });
  stop();
  port.dispatch({ kind: "revoke", id: "p" });
  expect(seen).toHaveLength(2);
  expect(seen[0]?.agents[0]?.state).toBe("done");
  expect(seen[1]?.approvals).toEqual([]);
  expect(port.actions).toHaveLength(2);
  expect(port.snapshot().permissions).toEqual([]);
});

it("puts the approval inbox first, isolates mixed-direction labels and names each action by target", () => {
  const result = renderConsole({ ...fixture, approvals: [{ id: 'a"', label: 'مراجعة <draft>' }] });
  expect(result).not.toContain("<main");
  expect(result.indexOf("<h2 data-inbox-heading")).toBeLessThan(result.indexOf("<h2>Run timeline"));
  expect(result).toContain("<bdi>مراجعة &lt;draft&gt;</bdi>");
  expect(result).toContain('aria-label="Approve: مراجعة &lt;draft&gt;"');
  expect(renderConsole({ ...fixture, readOnly: true })).toContain("Read-only view");
});

it("isolates mixed-direction text in every owner-visible user-content panel", () => {
  const rtl: ConsoleState = {
    chat: [{ speaker: "المالك", text: "Keep English item 42" }],
    agents: [{ id: "عامل", parentId: "root", state: "متوقف" }],
    timeline: [{ at: "١٢:٣٠", event: "تمت المراجعة" }],
    memory: [{ note: "تفضيل", why: "Use English dates" }],
    approvals: [{ id: "a", label: "مراجعة draft" }], permissions: [{ id: "p", label: "صلاحية read" }],
  };
  const rendered = renderConsole(rtl);
  expect(renderChat(rtl, "en")).toContain("<bdi><strong>المالك</strong></bdi>: <bdi>Keep English item 42</bdi>");
  expect(renderAgentGraph(rtl, "en")).toContain("<bdi>root</bdi> → <bdi><strong>عامل</strong></bdi> (<bdi>متوقف</bdi>)");
  expect(renderTimeline(rtl, "en")).toContain("<time><bdi>١٢:٣٠</bdi></time> <bdi>تمت المراجعة</bdi>");
  expect(renderMemory(rtl, "en")).toContain('data-focus-key="memory:');
  expect(renderMemory(rtl, "en")).toContain("<bdi>تفضيل</bdi></summary><bdi>Use English dates</bdi>");
  expect(rendered).toContain("<bdi>مراجعة draft</bdi>");
  expect(rendered).toContain("<bdi>صلاحية read</bdi>");
});

it("renders Round 18 fixture views with exact approval shapes in LTR and RTL", () => {
  const rich: ConsoleState = {
    ...fixture,
    approvals: [{ id: "approval-1", label: "Vendor update", status: "pending", exactAction: { kind: "owner_message", recipient: "vendor@example.test", exactWords: "Hello <vendor>" } }],
    todos: [{ id: "todo-1", title: "Prepare update", state: "in_progress", updatedAtMs: 1_000 }],
    taskAgents: [{ id: "child-1", todoId: "todo-1", parentId: "main", reportRecipient: "main", scope: "Draft only", state: "active", canSpawnAgents: false }],
    reports: [{ id: "report-1", todoId: "todo-1", agentId: "child-1", summary: "Draft ready", evidence: [{ kind: "test_output", summary: "Fake-only check passed" }] }],
    wakes: [{ id: "wake-1", kind: "once", purpose: "follow_up", status: "scheduled", nextAtMs: 2_000, conditionSummary: "todo-1 must be done" }],
    audit: [{ seq: 1, atMs: 1_000, type: "todo.created", hash: "a".repeat(64), details: "fixture record" }],
  };
  const ltr = renderConsole(rich, "en");
  expect(ltr).toContain('lang="en" dir="ltr"');
  for (const label of ["Todos", "Task agents", "Reports", "Wakes", "Audit", "Approvals"]) expect(ltr).toContain(label);
  expect(ltr).toContain("vendor@example.test");
  expect(ltr).toContain("Hello &lt;vendor&gt;");
  expect(ltr).toContain("cannot spawn agents");
  expect(ltr).toContain("Fake-only check passed");
  const rtl = renderConsole(rich, "ar");
  expect(rtl).toContain('lang="ar" dir="rtl"');
  for (const label of ["المهام", "وكلاء المهام", "التقارير", "التنبيهات المجدولة", "سجل التدقيق"]) expect(rtl).toContain(label);
  expect(rtl).toContain("النص الحرفي");
  expect(renderTodos(rich, "ar")).toContain("Prepare update");
  expect(renderTaskAgents(rich, "ar")).toContain("Draft only");
  expect(renderReports(rich, "ar")).toContain("Draft ready");
  expect(renderWakes(rich, "ar")).toContain("todo-1 must be done");
  expect(renderAudit(rich, "ar")).toContain("fixture record");
});

it("distinguishes connecting, truly empty and stale snapshots without stale decision controls", () => {
  expect(renderConsole({ ...fixture, connection: "connecting" })).toContain("Connecting to the fixture API");
  expect(renderConsole({ ...fixture, connection: "connecting" })).not.toContain("<section");
  expect(renderConsole({ ...fixture, approvals: [], connection: "current" })).toContain("No pending approvals.");
  const stale = renderConsole({ ...fixture, connection: "unavailable" }, "en", true);
  expect(stale).toContain("data may be stale");
  expect(stale).toContain("Action did not complete.");
  expect(stale).toContain("Review draft");
  expect(stale).not.toContain("data-action");
});
