// Copyright (c) the project owner
// Modified for open-instinct.
// Adapted from the graph/node/port model in `src/graph.ts`, the budgeted walker in `src/flows.ts`,
// and whole-keyword matching in `src/comments.ts` from FewChat, MIT, commit
// 0ffb19436be797441b37e22da25e84b9bf3d769fd9. The exact reviewed source files and LICENSE are
// retained under `third_party/fewchat/`. Cloudflare D1, Meta/Instagram APIs, durable queues,
// account policy, and product-specific actions were not carried forward.

export const MAX_FLOW_NODES = 200;
export const MAX_FLOW_EDGES = 500;
export const MAX_FLOW_STEPS = 50;
export const MAX_FLOW_DELAY_MS = 5 * 60_000;
export const MAX_FLOW_TOTAL_DELAY_MS = 5 * 60_000;

export { FINANCE_FLOW_ACTION_PRESETS, FinanceFlowActionSession, financeFlowActionPreset, type FinanceFlowActionPreset, type FinanceFlowPaperOrder } from "./finance-runtime.js";

const FLOW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const NODE_ID = /^[A-Za-z0-9_-]{1,32}$/;
const ACTION_ID = /^[a-z][a-z0-9._-]{0,63}$/;
const ACTION_FIELD = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

export type FlowTrigger =
  | { readonly kind: "keyword"; readonly keywords: readonly string[] }
  | { readonly kind: "event"; readonly name: string };

export interface FlowEvent {
  readonly type: "message" | "event";
  readonly text?: string;
  readonly name?: string;
}

export interface TriggerNode {
  readonly id: "trigger";
  readonly kind: "trigger";
}
export interface MessageNode {
  readonly id: string;
  readonly kind: "message";
  readonly text: string;
}
export interface DelayNode {
  readonly id: string;
  readonly kind: "delay";
  readonly milliseconds: number;
}
export interface ConditionNode {
  readonly id: string;
  readonly kind: "condition";
  readonly operator: "contains" | "equals";
  readonly value: string;
}
export type FlowScalar = string | number | boolean | null;
export interface ActionNode {
  readonly id: string;
  readonly kind: "action";
  readonly action: string;
  readonly input: Readonly<Record<string, FlowScalar>>;
}
export interface RandomizerVariant {
  readonly id: string;
  readonly weight: number;
}
export interface RandomizerNode {
  readonly id: string;
  readonly kind: "randomizer";
  readonly variants: readonly RandomizerVariant[];
}
export interface EndNode {
  readonly id: string;
  readonly kind: "end";
}
export type FlowNode = TriggerNode | MessageNode | DelayNode | ConditionNode | ActionNode | RandomizerNode | EndNode;

export interface FlowEdge {
  readonly from: string;
  readonly port: string;
  readonly to: string;
}
export interface FlowDefinition {
  readonly id: string;
  readonly name: string;
  readonly trigger: FlowTrigger;
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
}

export interface FlowMessage {
  readonly flowId: string;
  readonly nodeId: string;
  readonly text: string;
}
export interface FlowActionContext {
  readonly flowId: string;
  readonly nodeId: string;
  readonly event: FlowEvent;
}
export interface FlowChannelPort {
  send(message: FlowMessage): Promise<void> | void;
}
export interface FlowActionPort {
  execute(action: string, input: Readonly<Record<string, FlowScalar>>, context: FlowActionContext): Promise<void> | void;
}
export interface FlowClockPort {
  sleep(milliseconds: number): Promise<void> | void;
}
export interface FlowRuntimePorts {
  readonly channel: FlowChannelPort;
  readonly actions: FlowActionPort;
  readonly clock: FlowClockPort;
  readonly random?: () => number;
}
export type FlowRunStatus = "unmatched" | "completed" | "step_limit" | "delay_limit";
export interface FlowRunResult {
  readonly flowId: string;
  readonly status: FlowRunStatus;
  readonly steps: number;
  readonly messagesSent: number;
  readonly actionsRun: number;
  readonly delayMs: number;
}
export interface FlowRunOptions {
  readonly maxSteps?: number;
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

function onlyFields(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  if (Object.keys(value).length > 64) throw new RangeError(`Too many ${label} fields`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError(`Unknown ${label} field '${key}'`);
}

function boundedString(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}

function normalizeTrigger(input: unknown): FlowTrigger {
  const value = record(input, "flow trigger");
  if (value.kind === "keyword") {
    onlyFields(value, ["kind", "keywords"], "keyword trigger");
    if (!Array.isArray(value.keywords) || value.keywords.length < 1 || value.keywords.length > 20) throw new RangeError("Keyword trigger must contain 1–20 keywords");
    const keywords = value.keywords.map((item, index) => boundedString(item, `keyword ${index + 1}`, 100));
    return Object.freeze({ kind: "keyword", keywords: Object.freeze(keywords) });
  }
  if (value.kind === "event") {
    onlyFields(value, ["kind", "name"], "event trigger");
    const name = boundedString(value.name, "event name", 100);
    return Object.freeze({ kind: "event", name });
  }
  throw new TypeError("Invalid flow trigger kind");
}

function normalizeEvent(input: unknown): FlowEvent {
  const value = record(input, "flow event");
  if (value.type === "message") {
    onlyFields(value, ["type", "text"], "message event");
    if (typeof value.text !== "string" || value.text.length > 4_000) throw new TypeError("Message event text must contain at most 4000 characters");
    return Object.freeze({ type: "message", text: value.text });
  }
  if (value.type === "event") {
    onlyFields(value, ["type", "name"], "named event");
    return Object.freeze({ type: "event", name: boundedString(value.name, "event name", 100) });
  }
  throw new TypeError("Invalid flow event type");
}

function normalizeActionInput(input: unknown): Readonly<Record<string, FlowScalar>> {
  if (input === undefined) return Object.freeze(Object.create(null) as Record<string, FlowScalar>);
  const value = record(input, "action input");
  const keys = Object.keys(value);
  if (keys.length > 32) throw new RangeError("Action input accepts at most 32 fields");
  const output = Object.create(null) as Record<string, FlowScalar>;
  for (const key of keys) {
    if (!ACTION_FIELD.test(key)) throw new TypeError(`Invalid action input field '${key}'`);
    const field = value[key];
    if (typeof field === "string") {
      if (field.length > 2_048) throw new RangeError(`Action input '${key}' is too long`);
      output[key] = field;
    } else if (typeof field === "number") {
      if (!Number.isFinite(field)) throw new TypeError(`Action input '${key}' must be finite`);
      output[key] = field;
    } else if (typeof field === "boolean" || field === null) output[key] = field;
    else throw new TypeError(`Action input '${key}' must be a JSON scalar`);
  }
  return Object.freeze(output);
}

function normalizeNode(input: unknown): FlowNode {
  const value = record(input, "flow node");
  const id = boundedString(value.id, "node ID", 32);
  if (!NODE_ID.test(id)) throw new TypeError(`Invalid node ID '${id}'`);
  switch (value.kind) {
    case "trigger":
      onlyFields(value, ["id", "kind"], "trigger node");
      if (id !== "trigger") throw new TypeError("The trigger node ID must be 'trigger'");
      return Object.freeze({ id: "trigger", kind: "trigger" });
    case "message":
      onlyFields(value, ["id", "kind", "text"], "message node");
      return Object.freeze({ id, kind: "message", text: boundedString(value.text, "message text", 2_000) });
    case "delay":
      onlyFields(value, ["id", "kind", "milliseconds"], "delay node");
      if (!Number.isSafeInteger(value.milliseconds) || Number(value.milliseconds) < 0 || Number(value.milliseconds) > MAX_FLOW_DELAY_MS) throw new RangeError(`Delay must be an integer from 0 to ${MAX_FLOW_DELAY_MS} ms`);
      return Object.freeze({ id, kind: "delay", milliseconds: Number(value.milliseconds) });
    case "condition":
      onlyFields(value, ["id", "kind", "operator", "value"], "condition node");
      if (value.operator !== "contains" && value.operator !== "equals") throw new TypeError("Invalid condition operator");
      return Object.freeze({ id, kind: "condition", operator: value.operator, value: boundedString(value.value, "condition value", 200) });
    case "action":
      onlyFields(value, ["id", "kind", "action", "input"], "action node");
      {
        const action = boundedString(value.action, "action name", 64);
        if (!ACTION_ID.test(action)) throw new TypeError(`Invalid action name '${action}'`);
        return Object.freeze({ id, kind: "action", action, input: normalizeActionInput(value.input) });
      }
    case "randomizer": {
      onlyFields(value, ["id", "kind", "variants"], "randomizer node");
      if (!Array.isArray(value.variants) || value.variants.length < 1 || value.variants.length > 6) throw new RangeError("Randomizer must contain 1–6 variants");
      const ids = new Set<string>();
      const variants = value.variants.map((input, index) => {
        const variant = record(input, `randomizer variant ${index + 1}`);
        onlyFields(variant, ["id", "weight"], "randomizer variant");
        const variantId = boundedString(variant.id, "variant ID", 32);
        if (!NODE_ID.test(variantId) || ids.has(variantId)) throw new TypeError(`Invalid or duplicate variant ID '${variantId}'`);
        ids.add(variantId);
        if (!Number.isSafeInteger(variant.weight) || Number(variant.weight) < 0 || Number(variant.weight) > 100) throw new RangeError("Randomizer weights must be integers from 0 to 100");
        return Object.freeze({ id: variantId, weight: Number(variant.weight) });
      });
      if (variants.every((variant) => variant.weight === 0)) throw new RangeError("Randomizer must have at least one positive weight");
      return Object.freeze({ id, kind: "randomizer", variants: Object.freeze(variants) });
    }
    case "end":
      onlyFields(value, ["id", "kind"], "end node");
      return Object.freeze({ id, kind: "end" });
    default:
      throw new TypeError(`Unknown flow node kind '${String(value.kind)}'`);
  }
}

function ports(node: FlowNode): readonly string[] {
  switch (node.kind) {
    case "trigger":
    case "message":
    case "delay":
    case "action":
      return ["next"];
    case "condition":
      return ["yes", "no"];
    case "randomizer":
      return node.variants.map((variant) => variant.id);
    case "end":
      return [];
  }
}

/** Validate and freeze a bounded declarative flow graph before any injected port can run. */
export function normalizeFlow(input: unknown): FlowDefinition {
  const value = record(input, "flow definition");
  onlyFields(value, ["id", "name", "trigger", "nodes", "edges"], "flow definition");
  const id = boundedString(value.id, "flow ID", 64);
  if (!FLOW_ID.test(id)) throw new TypeError(`Invalid flow ID '${id}'`);
  const name = boundedString(value.name, "flow name", 120);
  const trigger = normalizeTrigger(value.trigger);
  if (!Array.isArray(value.nodes) || value.nodes.length < 1 || value.nodes.length > MAX_FLOW_NODES) throw new RangeError(`A flow must contain 1–${MAX_FLOW_NODES} nodes`);
  if (!Array.isArray(value.edges) || value.edges.length > MAX_FLOW_EDGES) throw new RangeError(`A flow may contain at most ${MAX_FLOW_EDGES} edges`);

  const nodes = value.nodes.map(normalizeNode);
  const byId = new Map<string, FlowNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) throw new TypeError(`Duplicate flow node '${node.id}'`);
    byId.set(node.id, node);
  }
  if (nodes.filter((node) => node.kind === "trigger").length !== 1 || !byId.has("trigger")) throw new TypeError("A flow must contain exactly one 'trigger' node");

  const used = new Set<string>();
  const edges = value.edges.map((inputEdge, index) => {
    const edge = record(inputEdge, `flow edge ${index + 1}`);
    onlyFields(edge, ["from", "port", "to"], "flow edge");
    const from = boundedString(edge.from, "edge source", 32);
    const to = boundedString(edge.to, "edge target", 32);
    const port = boundedString(edge.port, "edge port", 32);
    const source = byId.get(from);
    const target = byId.get(to);
    if (!source || !target || to === "trigger" || from === to) throw new TypeError(`Invalid flow edge '${from}.${port}' -> '${to}'`);
    if (!ports(source).includes(port)) throw new TypeError(`Invalid port '${port}' on node '${from}'`);
    const key = `${from}\u0000${port}`;
    if (used.has(key)) throw new TypeError(`Duplicate outgoing flow port '${from}.${port}'`);
    used.add(key);
    return Object.freeze({ from, port, to });
  });
  if (!used.has("trigger\u0000next")) throw new TypeError("Connect the trigger node to the first flow step");
  return Object.freeze({ id, name, trigger, nodes: Object.freeze(nodes), edges: Object.freeze(edges) });
}

function normalizedWords(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Whole-word, punctuation-insensitive trigger matching adapted from FewChat's keyword matcher. */
export function matchesFlowTrigger(trigger: FlowTrigger, event: FlowEvent): boolean {
  if (trigger.kind === "event") return event.type === "event" && event.name === trigger.name;
  if (event.type !== "message" || typeof event.text !== "string") return false;
  const message = ` ${normalizedWords(event.text)} `;
  return trigger.keywords.some((keyword) => {
    if (keyword.trim() === "*") return true;
    const normalized = normalizedWords(keyword);
    return Boolean(normalized) && message.includes(` ${normalized} `);
  });
}

function edgeTarget(edges: readonly FlowEdge[], from: string, port: string): string | null {
  return edges.find((edge) => edge.from === from && edge.port === port)?.to ?? null;
}

function conditionMatches(node: ConditionNode, event: FlowEvent): boolean {
  if (event.type !== "message" || typeof event.text !== "string") return false;
  const actual = normalizedWords(event.text);
  const expected = normalizedWords(node.value);
  return node.operator === "equals" ? actual === expected : ` ${actual} `.includes(` ${expected} `);
}

function chooseVariant(node: RandomizerNode, random: () => number): string {
  const sample = random();
  if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw new RangeError("Flow random source must return a value in [0, 1)");
  const total = node.variants.reduce((sum, variant) => sum + variant.weight, 0);
  let cursor = sample * total;
  for (const variant of node.variants) {
    cursor -= variant.weight;
    if (cursor < 0) return variant.id;
  }
  return node.variants[node.variants.length - 1]!.id;
}

/** Run one matching event through the validated graph using only injected channel/action/clock ports. */
export async function runFlow(input: unknown, eventInput: unknown, portsIn: FlowRuntimePorts, options: FlowRunOptions = {}): Promise<FlowRunResult> {
  const flow = normalizeFlow(input);
  const event = normalizeEvent(eventInput);
  if (!portsIn || typeof portsIn.channel?.send !== "function" || typeof portsIn.actions?.execute !== "function" || typeof portsIn.clock?.sleep !== "function") {
    throw new TypeError("Flow runner requires channel, action, and clock ports");
  }
  const maxSteps = options.maxSteps ?? MAX_FLOW_STEPS;
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 1 || maxSteps > 100) throw new RangeError("Flow step budget must be an integer from 1 to 100");
  if (!matchesFlowTrigger(flow.trigger, event)) return Object.freeze({ flowId: flow.id, status: "unmatched", steps: 0, messagesSent: 0, actionsRun: 0, delayMs: 0 });

  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  let current: string | null = "trigger";
  let steps = 0;
  let messagesSent = 0;
  let actionsRun = 0;
  let delayMs = 0;
  const random = portsIn.random ?? Math.random;

  while (current && steps < maxSteps) {
    const node = byId.get(current);
    if (!node) throw new Error(`Validated flow lost node '${current}'`);
    steps += 1;
    if (node.kind === "end") return Object.freeze({ flowId: flow.id, status: "completed", steps, messagesSent, actionsRun, delayMs });
    if (node.kind === "trigger") {
      current = edgeTarget(flow.edges, node.id, "next");
    } else if (node.kind === "message") {
      await portsIn.channel.send(Object.freeze({ flowId: flow.id, nodeId: node.id, text: node.text }));
      messagesSent += 1;
      current = edgeTarget(flow.edges, node.id, "next");
    } else if (node.kind === "delay") {
      if (delayMs + node.milliseconds > MAX_FLOW_TOTAL_DELAY_MS) {
        return Object.freeze({ flowId: flow.id, status: "delay_limit", steps, messagesSent, actionsRun, delayMs });
      }
      await portsIn.clock.sleep(node.milliseconds);
      delayMs += node.milliseconds;
      current = edgeTarget(flow.edges, node.id, "next");
    } else if (node.kind === "condition") {
      current = edgeTarget(flow.edges, node.id, conditionMatches(node, event) ? "yes" : "no");
    } else if (node.kind === "action") {
      await portsIn.actions.execute(node.action, node.input, Object.freeze({ flowId: flow.id, nodeId: node.id, event }));
      actionsRun += 1;
      current = edgeTarget(flow.edges, node.id, "next");
    } else {
      current = edgeTarget(flow.edges, node.id, chooseVariant(node, random));
    }
  }
  return Object.freeze({ flowId: flow.id, status: current ? "step_limit" : "completed", steps, messagesSent, actionsRun, delayMs });
}

export {
  FIXTURE_INTEGRATION_NODE_IDS,
  createInMemoryFixtureIntegrationPorts,
  executeFixtureIntegrationNode,
  type FixtureCredentialPort,
  type FixtureEmailDraft,
  type FixtureEmailDraftPort,
  type FixtureHttpPort,
  type FixtureHttpRequest,
  type FixtureHttpResponse,
  type FixtureIntegrationContext,
  type FixtureIntegrationOutput,
  type FixtureIntegrationPorts,
  type FixtureJsonObject,
  type FixtureScalar,
  type FixtureSpreadsheetPort,
  type FixtureWebhookEvent,
  type InMemoryFixtureIntegrationOptions,
  type InMemoryFixtureIntegrationSnapshot,
} from "./integration-runtime.js";
