// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  matchesFlowTrigger,
  normalizeFlow,
  runFlow,
  type FlowActionContext,
  type FlowActionPort,
  type FlowChannelPort,
  type FlowClockPort,
  type FlowDefinition,
  type FlowMessage,
  type FlowRuntimePorts,
} from "../src/index.js";

class FakeChannel implements FlowChannelPort {
  readonly messages: FlowMessage[] = [];
  send(message: FlowMessage): void { this.messages.push(message); }
}
class FakeActions implements FlowActionPort {
  readonly calls: Array<{ action: string; input: Readonly<Record<string, unknown>>; context: FlowActionContext }> = [];
  execute(action: string, input: Readonly<Record<string, unknown>>, context: FlowActionContext): void {
    this.calls.push({ action, input, context });
  }
}
class FakeClock implements FlowClockPort {
  readonly sleeps: number[] = [];
  sleep(milliseconds: number): void { this.sleeps.push(milliseconds); }
}
function fakePorts(random = () => 0): { ports: FlowRuntimePorts; channel: FakeChannel; actions: FakeActions; clock: FakeClock } {
  const channel = new FakeChannel();
  const actions = new FakeActions();
  const clock = new FakeClock();
  return { ports: { channel, actions, clock, random }, channel, actions, clock };
}

const marketingFlow: FlowDefinition = {
  id: "local-guide",
  name: "Send a local guide",
  trigger: { kind: "keyword", keywords: ["guide", "how to start"] },
  nodes: [
    { id: "trigger", kind: "trigger" },
    { id: "intro", kind: "message", text: "Here is the fixture guide." },
    { id: "intent", kind: "condition", operator: "contains", value: "guide" },
    { id: "helpful", kind: "action", action: "fixture.tag", input: { tag: "interested" } },
    { id: "finish", kind: "end" },
    { id: "skip", kind: "end" },
  ],
  edges: [
    { from: "trigger", port: "next", to: "intro" },
    { from: "intro", port: "next", to: "intent" },
    { from: "intent", port: "yes", to: "helpful" },
    { from: "intent", port: "no", to: "skip" },
    { from: "helpful", port: "next", to: "finish" },
  ],
};

describe("bounded fixture flow runner", () => {
  it("matches whole keywords and runs a graph through fake channel and action ports", async () => {
    const fakes = fakePorts();
    const result = await runFlow(marketingFlow, { type: "message", text: "Can I get the GUIDE, please?" }, fakes.ports);

    expect(result).toEqual({ flowId: "local-guide", status: "completed", steps: 5, messagesSent: 1, actionsRun: 1, delayMs: 0 });
    expect(fakes.channel.messages).toEqual([{ flowId: "local-guide", nodeId: "intro", text: "Here is the fixture guide." }]);
    expect(fakes.actions.calls.map(({ action, input }) => ({ action, input }))).toEqual([{ action: "fixture.tag", input: { tag: "interested" } }]);
    expect(matchesFlowTrigger(marketingFlow.trigger, { type: "message", text: "a GUIDE!" })).toBe(true);
    expect(matchesFlowTrigger(marketingFlow.trigger, { type: "message", text: "guidebook" })).toBe(false);
  });

  it("does nothing for an unmatched message and routes a named event trigger", async () => {
    const fakes = fakePorts();
    const unmatched = await runFlow(marketingFlow, { type: "message", text: "hello" }, fakes.ports);
    expect(unmatched.status).toBe("unmatched");
    expect(fakes.channel.messages).toHaveLength(0);
    expect(fakes.actions.calls).toHaveLength(0);

    const eventFlow: FlowDefinition = {
      id: "daily-check",
      name: "Daily fixture check",
      trigger: { kind: "event", name: "fixture.daily" },
      nodes: [
        { id: "trigger", kind: "trigger" },
        { id: "note", kind: "message", text: "Daily check complete." },
        { id: "end", kind: "end" },
      ],
      edges: [{ from: "trigger", port: "next", to: "note" }, { from: "note", port: "next", to: "end" }],
    };
    const eventResult = await runFlow(eventFlow, { type: "event", name: "fixture.daily" }, fakes.ports);
    expect(eventResult.status).toBe("completed");
    expect(fakes.channel.messages.at(-1)?.text).toBe("Daily check complete.");
  });

  it("uses an injected clock for bounded delays and an injected random source for weighted branches", async () => {
    const fakes = fakePorts(() => 0.5);
    const flow: FlowDefinition = {
      id: "delay-and-split",
      name: "Delay and split fixture",
      trigger: { kind: "keyword", keywords: ["start"] },
      nodes: [
        { id: "trigger", kind: "trigger" },
        { id: "wait", kind: "delay", milliseconds: 250 },
        { id: "split", kind: "randomizer", variants: [{ id: "small", weight: 1 }, { id: "large", weight: 3 }] },
        { id: "left", kind: "action", action: "fixture.left", input: {} },
        { id: "right", kind: "action", action: "fixture.right", input: {} },
        { id: "end", kind: "end" },
      ],
      edges: [
        { from: "trigger", port: "next", to: "wait" },
        { from: "wait", port: "next", to: "split" },
        { from: "split", port: "small", to: "left" },
        { from: "split", port: "large", to: "right" },
        { from: "left", port: "next", to: "end" },
        { from: "right", port: "next", to: "end" },
      ],
    };
    const result = await runFlow(flow, { type: "message", text: "start" }, fakes.ports);
    expect(result).toMatchObject({ status: "completed", delayMs: 250, actionsRun: 1 });
    expect(fakes.clock.sleeps).toEqual([250]);
    expect(fakes.actions.calls.map((call) => call.action)).toEqual(["fixture.right"]);
  });

  it("stops cycles at the configured step budget without running a real sleep", async () => {
    const fakes = fakePorts();
    const loop: FlowDefinition = {
      id: "cycle-fixture",
      name: "Bounded cycle",
      trigger: { kind: "keyword", keywords: ["loop"] },
      nodes: [
        { id: "trigger", kind: "trigger" },
        { id: "act", kind: "action", action: "fixture.count", input: {} },
        { id: "wait", kind: "delay", milliseconds: 1 },
      ],
      edges: [
        { from: "trigger", port: "next", to: "act" },
        { from: "act", port: "next", to: "wait" },
        { from: "wait", port: "next", to: "act" },
      ],
    };
    const result = await runFlow(loop, { type: "message", text: "loop" }, fakes.ports, { maxSteps: 5 });
    expect(result.status).toBe("step_limit");
    expect(result.steps).toBe(5);
    expect(fakes.actions.calls).toHaveLength(2);
    expect(fakes.clock.sleeps).toEqual([1, 1]);
  });

  it("rejects malformed graphs, duplicate ports, oversized delays, and non-scalar action input", async () => {
    expect(() => normalizeFlow({ ...marketingFlow, edges: [...marketingFlow.edges, { from: "trigger", port: "next", to: "skip" }] })).toThrow(/Duplicate outgoing/);
    expect(() => normalizeFlow({ ...marketingFlow, nodes: [...marketingFlow.nodes, { id: "bad", kind: "delay", milliseconds: 999_999 }] })).toThrow(/Delay/);
    expect(() => normalizeFlow({ ...marketingFlow, nodes: [...marketingFlow.nodes, { id: "bad", kind: "action", action: "fixture.exec", input: { script: "process.exit()" } }] })).not.toThrow();
    expect(() => normalizeFlow({ ...marketingFlow, nodes: [...marketingFlow.nodes, { id: "bad", kind: "action", action: "fixture.exec", input: { args: ["process.exit()"] } }] })).toThrow(/JSON scalar/);
    await expect(runFlow(marketingFlow, { type: "message", text: "guide" }, fakePorts().ports, { maxSteps: 101 })).rejects.toThrow(/budget/);
  });
});
