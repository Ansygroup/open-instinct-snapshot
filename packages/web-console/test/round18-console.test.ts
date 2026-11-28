import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PersonalAssistant } from "@open-instinct/personal-assistant";
import { ApiConsolePort } from "../src/api-port.js";
import { renderConsole, toConsoleAssistantSnapshot } from "../src/index.js";

const base = { chat: [], agents: [], timeline: [], memory: [], approvals: [], permissions: [] };

it("validates bounded Round 18 fixture projections and redacts audit strings", async () => {
  const snapshot = {
    ...base,
    approvals: [{ id: "approval-1", label: "Review exact draft", status: "pending", exactAction: { kind: "owner_message", recipient: "vendor@example.test", exactWords: "The update is ready." } }],
    todos: [{ id: "todo-1", title: "Prepare update", state: "in_progress", updatedAtMs: 1000 }],
    taskAgents: [{ id: "child-1", todoId: "todo-1", parentId: "main", reportRecipient: "main", scope: "Draft only", state: "active", canSpawnAgents: false }],
    reports: [{ id: "report-1", todoId: "todo-1", agentId: "child-1", summary: "Draft complete", evidence: [{ kind: "test_output", summary: "Fake check passed" }] }],
    wakes: [{ id: "wake-1", kind: "once", purpose: "follow_up", status: "scheduled", nextAtMs: 2000, conditionSummary: "todo-1 must be done" }],
    audit: [{ seq: 1, atMs: 1000, type: "todo.created", hash: "a".repeat(64), details: "credential token=superSecretValue" }],
  };
  const port = new ApiConsolePort({ bearer: "fixture-token", fetch: async () => Response.json(snapshot) });
  await port.refresh();
  expect(port.snapshot()).toMatchObject({ todos: [{ id: "todo-1" }], taskAgents: [{ parentId: "main", canSpawnAgents: false }], wakes: [{ purpose: "follow_up" }] });
  expect(port.snapshot().audit?.[0]?.details).toBe("credential token=[REDACTED]");
  const english = renderConsole(port.snapshot(), "en");
  expect(english).toContain("The update is ready.");
  expect(english).toContain("vendor@example.test");
  expect(english).toContain("Fake check passed");
  expect(renderConsole(port.snapshot(), "ar")).toContain('lang="ar" dir="rtl"');

  for (const invalid of [
    { ...snapshot, taskAgents: [{ ...snapshot.taskAgents[0], parentId: "child-1" }] },
    { ...snapshot, taskAgents: [{ ...snapshot.taskAgents[0], canSpawnAgents: true }] },
    { ...snapshot, approvals: [{ ...snapshot.approvals[0], exactAction: { kind: "owner_message", recipient: "vendor@example.test", exactWords: "Draft", hidden: "unexpected" } }] },
    { ...snapshot, approvals: [{ ...snapshot.approvals[0], exactAction: { kind: "owner_message", recipient: "vendor@example.test\nattacker", exactWords: "Draft" } }] },
    { ...snapshot, wakes: [{ ...snapshot.wakes[0], conditionSummary: "x".repeat(501) }] },
    { ...snapshot, wakes: [{ ...snapshot.wakes[0], purpose: "unknown" }] },
    { ...snapshot, audit: [{ ...snapshot.audit[0], hash: "not-a-chain-hash" }] },
    { ...snapshot, hiddenServerField: "unexpected" },
  ]) {
    const invalidPort = new ApiConsolePort({ bearer: "fixture-token", fetch: async () => Response.json(invalid) });
    await expect(invalidPort.refresh()).rejects.toThrow(/Invalid console snapshot/);
    expect(invalidPort.snapshot().todos).toBeUndefined();
  }
});

it("projects the local fake assistant into read-only Todos, Agents, Reports, Approvals, Wakes and Audit fixtures", async () => {
  const directory = mkdtempSync(join(tmpdir(), "oi-round18-console-"));
  let now = 123_000;
  const assistant = new PersonalAssistant({ directory, ownerId: "fixture-owner", nowMs: () => now });
  try {
    const inbound = assistant.receiveInbound({ channel: "chat", messageId: "console-inbound", replyRoute: "fake:chat:console-inbound", text: "Prepare the synthetic update." });
    const todo = assistant.createTodo({ id: "console-todo", title: "Synthetic update", request: "Prepare a draft, no live send." });
    const agent = assistant.spawnTaskAgent({ id: "console-child", todoId: todo.id, scope: "Draft only; report to main." });
    assistant.reportFromAgent({ agentId: agent.id, summary: "Fixture report ready.", evidence: [{ id: "console-proof", kind: "test_output", summary: "Fake fixture passed." }] });
    assistant.requestExternalAction({ kind: "owner_message", recipient: "vendor@example.test", exactWords: "The synthetic update is ready." }, { id: "console-approval" });
    assistant.scheduleFollowUp(todo.id, now + 60_000, "console-wake");
    assistant.scheduleDailyBriefing({ id: "console-briefing", kind: "once", dueAtMs: now + 120_000 });
    assistant.remember({ key: "preferred_format", value: "Short synthetic reports", category: "preference", speaker: "owner", conversationId: inbound.conversationId, excerpt: "Keep reports short." });
    const snapshot = toConsoleAssistantSnapshot(assistant.snapshot(), now);
    const port = new ApiConsolePort({ bearer: "fixture-token", fetch: async () => Response.json(snapshot) });
    await port.refresh();
    const rendered = renderConsole(port.snapshot(), "en");
    for (const text of ["Synthetic update", "console-child", "Fixture report ready.", "vendor@example.test", "The synthetic update is ready.", "follow_up", "proactive", "todo.created"]) expect(rendered).toContain(text);
    expect(rendered).toContain("preferred_format: Short synthetic reports");
    expect(port.snapshot().readOnly).toBe(true);
  } finally {
    assistant.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
