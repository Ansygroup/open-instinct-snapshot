// Copyright (c) the project owner

export type {
  AccessibilityNodeRef,
  ApprovalGatePort,
  ApprovalGateStatus,
  ApprovalRequirement,
  BrowserAccessibilitySnapshot,
  BrowserActionResult,
  BrowserPort,
  ExecCommandRequest,
  ExecCommandResult,
  ExecPolicyConstraints,
  ExecPort,
  PolicyGateDecision,
  PolicyGatePort,
  RiskLevel,
  ToolAuditEntry,
  ToolAuditOutcome,
  ToolCallerPrincipal,
  ToolExecutionContext,
  ToolInvokeResult,
  ToolSpec,
  TrustTier,
} from "./types.js";

export { TRUST_TIER_ORDER } from "./types.js";

export {
  DefaultPolicyGate,
  InMemoryApprovalGate,
  tierRank,
  ToolRuntime,
  type ToolRuntimeOptions,
} from "./runtime.js";

export {
  InMemoryDocsIndex,
  createBrowserInspectTool,
  createDocsLookupTool,
  createUiAssertTool,
  type BrowserInspectArgs,
  type BrowserInspectOutput,
  type DocsLookupArgs,
  type DocsLookupHit,
  type DocsLookupOutput,
  type DocsLookupPort,
  type LocalDocumentation,
  type UiAssertArgs,
  type UiAssertOutput,
  type UiAssertion,
  type UiAssertionResult,
} from "./quality-tools.js";

export {
  InMemorySeoFixtures,
  createFixtureKeywordResearchTool,
  createFixtureSiteAuditTool,
  type AuditSeverity,
  type FixtureAuditSummary,
  type FixtureKeywordResearchArgs,
  type FixtureKeywordResearchOutput,
  type FixtureKeywordResult,
  type FixtureSiteAuditArgs,
  type FixtureSiteAuditOutput,
  type KeywordIntent,
  type SeoFixtureBundle,
  type SeoKeywordFixtureRow,
  type SiteAuditFixture,
  type SiteAuditFixtureIssue,
  type SiteAuditFixturePage,
} from "./seo-fixtures.js";

export {
  MockBrowserAdapter,
  MockExecAdapter,
  type MockCommandBehavior,
  type MockDomElement,
} from "./mock-adapters.js";
