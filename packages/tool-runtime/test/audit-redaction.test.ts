// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { ToolRuntime, type ToolSpec } from "../src/index.js";

const owner = { id: "owner-fixture", tier: "owner" as const };

describe("ToolRuntime audit redaction", () => {
  it("stores redacted arguments for successful calls without changing the execution payload", async () => {
    const runtime = new ToolRuntime();
    const placeholder = "fixture-only opaque sensitive value";
    const release = runtime.registerSensitiveValue(placeholder);
    const echo: ToolSpec<{ payload: string; apiKey: string; note: string }, string> = {
      name: "fixture.echo",
      description: "Echo a local fixture",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0,
      approvalRequirement: "none",
      execute: async (args) => `${args.payload}|${args.apiKey}|${args.note}`,
    };
    runtime.register(echo);

    const result = await runtime.invoke<string>({
      toolName: "fixture.echo",
      args: { payload: placeholder, apiKey: "key-name placeholder", note: `ordinary ${placeholder}` },
      principal: owner,
    });

    expect(result).toEqual({ status: "ok", callId: "call-1", output: `${placeholder}|key-name placeholder|ordinary ${placeholder}`, costChargedUsd: 0 });
    const entry = runtime.getAuditLog()[0]!;
    const logged = JSON.stringify(entry);
    expect(logged).not.toContain(placeholder);
    expect(logged).not.toContain("key-name placeholder");
    expect(entry.argsSummary.apiKey).toContain("redacted");
    release();
  });

  it("redacts opaque values from thrown tool errors and masks approval tokens in retained audit data", async () => {
    const runtime = new ToolRuntime();
    const placeholder = "local fixture error placeholder";
    const release = runtime.registerSensitiveValue(placeholder);
    const failing: ToolSpec<{ password: string }, never> = {
      name: "fixture.failure",
      description: "Throws a fake error",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0,
      approvalRequirement: "none",
      execute: async () => { throw new Error(`fixture failure carried ${placeholder}`); },
    };
    const protectedTool: ToolSpec<{ note: string }, never> = {
      name: "fixture.approval",
      description: "Requires a local approval decision",
      riskLevel: "high",
      requiredTier: "owner",
      budgetCostUsd: 0,
      approvalRequirement: "always",
      execute: async () => { throw new Error("must stay pending"); },
    };
    runtime.register(failing);
    runtime.register(protectedTool);

    const failure = await runtime.invoke({ toolName: "fixture.failure", args: { password: placeholder }, principal: owner });
    const pending = await runtime.invoke({ toolName: "fixture.approval", args: { note: "fixture" }, principal: owner });
    expect(failure.status).toBe("error");
    if (failure.status === "error") expect(failure.reason).not.toContain(placeholder);
    expect(pending.status).toBe("pending_approval");
    if (pending.status !== "pending_approval") throw new Error("Expected a fixture approval request");

    const entries = runtime.getAuditLog();
    expect(entries[0]?.reason).not.toContain(placeholder);
    expect(entries[0]?.argsSummary.password).toContain("redacted");
    expect(entries[1]?.approvalToken).toContain("redacted");
    expect(JSON.stringify(entries)).not.toContain(placeholder);
    release();
  });

  it("redacts recognizable credential-shaped text in audit arguments even without registration", async () => {
    const runtime = new ToolRuntime();
    const tool: ToolSpec<{ note: string }, string> = {
      name: "fixture.note",
      description: "Returns a local fixture",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0,
      approvalRequirement: "none",
      execute: async () => "done",
    };
    runtime.register(tool);
    const fakeToken = ["sk", "-proj-", "not-a-real-key-fixture", "123456789"].join("");
    await runtime.invoke({ toolName: "fixture.note", args: { note: `provider=${fakeToken}` }, principal: owner });
    expect(JSON.stringify(runtime.getAuditLog())).not.toContain(fakeToken);
  });

  it("redacts short credential assignments echoed by tool errors", async () => {
    const runtime = new ToolRuntime();
    const tool: ToolSpec<{ note: string }, never> = {
      name: "fixture.short-error",
      description: "Throws a short credential-shaped fixture",
      riskLevel: "low",
      requiredTier: "owner",
      budgetCostUsd: 0,
      approvalRequirement: "none",
      execute: async () => { throw new Error("Request rejected: password=x"); },
    };
    runtime.register(tool);
    const result = await runtime.invoke({ toolName: tool.name, args: { note: "fixture" }, principal: owner });
    expect(result.status).toBe("error");
    if (result.status === "error") expect(result.reason).not.toContain("password=x");
    expect(runtime.getAuditLog()[0]?.reason).not.toContain("password=x");
  });
});
