// Copyright (c) the project owner

export type {
  BranchBudget,
  BranchOutcome,
  BudgetBreachDimension,
  ExecutionMode,
  FanOutBranchSpec,
  GuardrailContext,
  GuardrailVerdict,
  HandoffInstruction,
  InputGuardrail,
  ModelPort,
  ModelTurnRequest,
  ModelTurnResponse,
  OrchestraCheckpoint,
  OrchestraEvent,
  OrchestraEventKind,
  OrchestraProjectedState,
  OutputGuardrail,
  RoleSpec,
  SequentialStepSpec,
  StandardRoleId,
  ToolCallInstruction,
  ToolHandler,
  ToolHandlerContext,
  TraceSpanRecord,
  UsageAccounting,
} from "./types.js";

export {
  FakeModel,
  SystemClock,
  VirtualClock,
  type Clock,
  type FakeModelScriptRule,
} from "./clock-and-fakes.js";

export {
  OrchestraEventLog,
  DEFAULT_EVENT_LOG_MAX_EVENTS,
  replayEventLog,
  SlotTypes,
  TypedScratchpad,
  type ScratchpadSchema,
  type ScratchpadSlotValidator,
} from "./event-stream.js";

export {
  DEFAULT_ROLES,
  FakeDecisionModel,
  TaskRouter,
  type DecisionModelPort,
  type DecisionModelPrediction,
  type FakeDecisionModelRule,
  type RoutingDecision,
  type RoutingInput,
  type TaskRouterOptions,
} from "./roles-and-router.js";

export {
  PermissionBroker,
  type PermissionRequestRecord,
  type PermissionRequestStatus,
  type PermissionResolutionResult,
  type RiskyActionInput,
  type RiskyActionTier,
} from "./permission-broker.js";

export {
  AnticipationEngine,
  CostAwareController,
  DEFAULT_MESSAGE_CONTROL_SETTINGS,
  MessagePressureController,
  runWithFailureAwareRouting,
  type CostAdmissionDecision,
  type CostAwareBudgetConfig,
  type FailureAwareRoutePlan,
  type FailureAwareRouteResult,
  type HeldAnticipationBrief,
  type MessageControlSettings,
  type MessageDispatchResult,
  type OutboundOwnerNotification,
  type WorkOrigin,
} from "./message-and-resilience.js";

export {
  buildSpanTree,
  replayTraceBundle,
  serializeTraceBundle,
  type ReplayedTraceBundle,
  type TraceSpanNode,
} from "./trace-tree.js";

export {
  OrchestraEngine,
  type OrchestraEngineConfig,
  type OrchestraRunResult,
  type RunFanOutOptions,
  type RunSequentialOptions,
} from "./engine.js";
