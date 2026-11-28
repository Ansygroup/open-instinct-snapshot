// Copyright (c) the project owner

export type StandardRoleId = "planner" | "researcher" | "executor" | "critic";
export type ExecutionMode = "sequential" | "fan_out";

export interface BranchBudget {
  maxTokens?: number;
  maxToolCalls?: number;
  maxWallTimeMs?: number;
  maxCostUsd?: number;
}

export interface UsageAccounting {
  tokens: number;
  toolCalls: number;
  wallTimeMs: number;
  costUsd: number;
}

export type BudgetBreachDimension = "tokens" | "toolCalls" | "wallTime" | "costCeiling";

export interface RoleSpec {
  id: StandardRoleId | string;
  name: string;
  description: string;
  systemPrompt: string;
  allowedTools?: readonly string[];
  canHandoffTo?: readonly string[];
  defaultBudget?: BranchBudget;
}

export interface ToolCallInstruction {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface HandoffInstruction {
  toAgentId: string;
  reason: string;
  contextNote?: string;
}

export interface ModelTurnRequest {
  runId: string;
  agentId: string;
  branchId?: string;
  systemPrompt: string;
  input: string;
  scratchpadSnapshot: Record<string, unknown>;
  toolObservations: ReadonlyArray<{ callId: string; toolName: string; output: unknown }>;
  signal: AbortSignal;
}

export interface ModelTurnResponse {
  text: string;
  tokensUsed: number;
  costUsd: number;
  toolCalls?: readonly ToolCallInstruction[];
  handoff?: HandoffInstruction;
  scratchpadWrites?: Record<string, unknown>;
}

export interface ModelPort {
  generate(req: ModelTurnRequest): Promise<ModelTurnResponse>;
}

export interface ToolHandlerContext {
  runId: string;
  agentId: string;
  branchId?: string;
  signal: AbortSignal;
}

export type ToolHandler = (
  args: Record<string, unknown>,
  ctx: ToolHandlerContext,
) => Promise<unknown>;

export interface GuardrailContext {
  runId: string;
  agentId: string;
  branchId?: string;
  text: string;
  signal: AbortSignal;
}

export interface GuardrailVerdict {
  tripwireTriggered: boolean;
  reason?: string;
}

export interface InputGuardrail {
  id: string;
  check(ctx: GuardrailContext): Promise<GuardrailVerdict>;
}

export interface OutputGuardrail {
  id: string;
  check(ctx: GuardrailContext): Promise<GuardrailVerdict>;
}

export interface TraceSpanRecord {
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: "run" | "agent" | "model" | "tool" | "guardrail" | "fanout" | "branch";
  branchId?: string;
  agentId?: string;
  startMs: number;
  endMs?: number;
  durationMs?: number;
  status: "running" | "ok" | "error" | "cancelled";
  attributes?: Record<string, unknown>;
}

export type OrchestraEventKind =
  | "run.started"
  | "router.decided"
  | "span.started"
  | "span.ended"
  | "agent.started"
  | "agent.completed"
  | "model.requested"
  | "model.responded"
  | "tool.called"
  | "tool.observed"
  | "guardrail.checked"
  | "guardrail.tripped"
  | "agent.handoff"
  | "fanout.started"
  | "branch.completed"
  | "fanout.joined"
  | "budget.exhausted"
  | "scratchpad.updated"
  | "checkpoint.saved"
  | "run.cancelled"
  | "run.completed"
  | "run.failed";

export interface OrchestraEvent {
  seq: number;
  runId: string;
  timestampMs: number;
  kind: OrchestraEventKind;
  agentId?: string;
  branchId?: string;
  spanId?: string;
  payload: Record<string, unknown>;
}

export interface BranchOutcome {
  branchId: string;
  index: number;
  agentId: string;
  task: string;
  status: "completed" | "budget_exhausted" | "cancelled" | "failed" | "guardrail_tripped";
  output?: string;
  errorReason?: string;
  breachedDimension?: BudgetBreachDimension;
  usage: UsageAccounting;
}

export interface OrchestraProjectedState {
  runId: string;
  status: "idle" | "running" | "completed" | "cancelled" | "failed" | "guardrail_tripped" | "budget_exhausted";
  mode?: ExecutionMode;
  activeAgentId?: string;
  finalOutput?: string;
  errorReason?: string;
  trippedGuardrailId?: string;
  handoffChain: string[];
  scratchpad: Record<string, unknown>;
  branches: Record<string, BranchOutcome>;
  joinedOutputs: string[];
  totalUsage: UsageAccounting;
  spans: Record<string, TraceSpanRecord>;
  lastSeq: number;
  /** True when replay is based on a bounded recent window rather than the full run log. */
  eventsTruncated?: boolean;
}

export interface OrchestraCheckpoint {
  runId: string;
  savedAtMs: number;
  lastSeq: number;
  events: readonly OrchestraEvent[];
  completedStepIds: readonly string[];
  scratchpad: Record<string, unknown>;
  activeAgentId: string;
  remainingSteps: readonly SequentialStepSpec[];
  totalUsage: UsageAccounting;
}

export interface SequentialStepSpec {
  stepId: string;
  agentId: string;
  prompt: string;
}

export interface FanOutBranchSpec {
  branchId: string;
  agentId: string;
  task: string;
  budget?: BranchBudget;
}
