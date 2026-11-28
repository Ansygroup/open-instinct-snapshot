// Copyright (c) the project owner

import type { ToolCatalog, ToolManifestInput } from "./catalog.js";

export type FixtureIntegrationNodeId =
  | "flow.integration.http-request"
  | "flow.integration.webhook-trigger"
  | "flow.integration.schedule-trigger"
  | "flow.integration.if"
  | "flow.integration.switch"
  | "flow.integration.set-transform"
  | "flow.integration.email-draft"
  | "flow.integration.fixture-spreadsheet";

export type FixtureIntegrationNodeKind =
  | "http-request"
  | "webhook-trigger"
  | "schedule-trigger"
  | "if"
  | "switch"
  | "set-transform"
  | "email-draft"
  | "fixture-spreadsheet";

export interface FixtureIntegrationNodeDefinition {
  readonly id: FixtureIntegrationNodeId;
  readonly version: "1.0.0";
  readonly kind: FixtureIntegrationNodeKind;
  readonly title: string;
  readonly description: string;
  readonly category: "flow.integration";
  readonly executionMode: "fixture-only";
  readonly riskLevel: "low" | "medium" | "high";
  readonly requiredTier: "owner" | "staff" | "partner" | "family" | "friend" | "contact" | "stranger";
  readonly approvalRequirement: "none" | "high_risk" | "always";
  readonly readOnly: boolean;
  readonly capabilities: readonly string[];
  /** Names only; values are resolved by an explicit in-memory fixture adapter, never process.env. */
  readonly credentialEnvVars: readonly string[];
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly outputSchema: Readonly<Record<string, unknown>>;
}

const scalar = {
  anyOf: [{ type: "string", maxLength: 4_096 }, { type: "number" }, { type: "boolean" }, { type: "null" }],
};
const objectRows = {
  type: "array",
  maxItems: 1_000,
  items: { type: "object", additionalProperties: scalar },
};
const path = { type: "string", minLength: 1, maxLength: 160, pattern: "^[A-Za-z][A-Za-z0-9_-]*(\\.[A-Za-z][A-Za-z0-9_-]*)*$" };
const fixturePath = { type: "string", minLength: 11, maxLength: 120, pattern: "^/fixtures/[A-Za-z0-9/_-]+$" };
const envName = { type: "string", pattern: "^[A-Z][A-Z0-9_]{1,63}$" };

const definitions: readonly FixtureIntegrationNodeDefinition[] = [
  {
    id: "flow.integration.http-request",
    version: "1.0.0",
    kind: "http-request",
    title: "Fixture HTTP request",
    description: "Resolve a request against an injected local fixture route; this node does not create a socket or contact a host.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "high",
    requiredTier: "owner",
    approvalRequirement: "high_risk",
    readOnly: false,
    capabilities: ["flow.http.fixture"],
    credentialEnvVars: ["OI_FIXTURE_HTTP_TOKEN"],
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
        path: fixturePath,
        query: { type: "object", maxProperties: 32, additionalProperties: { type: "string", maxLength: 256 } },
        body: { type: "object", maxProperties: 64 },
        credentialEnvVar: { ...envName, const: "OI_FIXTURE_HTTP_TOKEN" },
      },
      required: ["method", "path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "integer", minimum: 100, maximum: 599 },
        body: { type: "object" },
        fixture: { const: true },
      },
      required: ["status", "body", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.webhook-trigger",
    version: "1.0.0",
    kind: "webhook-trigger",
    title: "Fixture webhook trigger",
    description: "Match a supplied synthetic webhook event; it does not bind a port or register a listener.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "owner",
    approvalRequirement: "none",
    readOnly: true,
    capabilities: ["flow.webhook.fixture"],
    credentialEnvVars: ["OI_FIXTURE_WEBHOOK_SECRET"],
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", enum: ["POST", "PUT", "PATCH"] },
        path: fixturePath,
        secretEnvVar: { ...envName, const: "OI_FIXTURE_WEBHOOK_SECRET" },
      },
      required: ["method", "path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        matched: { type: "boolean" },
        body: { type: "object" },
        fixture: { const: true },
      },
      required: ["matched", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.schedule-trigger",
    version: "1.0.0",
    kind: "schedule-trigger",
    title: "Fixture schedule trigger",
    description: "Evaluate one deterministic schedule tick supplied by the caller; it starts no timer or background job.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "owner",
    approvalRequirement: "none",
    readOnly: true,
    capabilities: ["flow.schedule.fixture"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: { intervalMs: { type: "integer", minimum: 60_000, maximum: 2_592_000_000 } },
      required: ["intervalMs"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        triggered: { type: "boolean" },
        scheduledAtMs: { type: "integer", minimum: 0 },
        fixture: { const: true },
      },
      required: ["triggered", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.if",
    version: "1.0.0",
    kind: "if",
    title: "Fixture condition",
    description: "Route a JSON fixture item by one bounded comparison, with explicit true and false outputs.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "stranger",
    approvalRequirement: "none",
    readOnly: true,
    capabilities: ["flow.data.read"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "object", maxProperties: 64 },
        path,
        operator: { type: "string", enum: ["exists", "equals", "not-equals", "contains", "greater-than", "less-than"] },
        value: scalar,
      },
      required: ["item", "path", "operator"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { port: { type: "string", enum: ["true", "false"] }, item: { type: "object" }, fixture: { const: true } },
      required: ["port", "item", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.switch",
    version: "1.0.0",
    kind: "switch",
    title: "Fixture switch",
    description: "Route a JSON fixture item to the first matching scalar case or an explicit default output.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "stranger",
    approvalRequirement: "none",
    readOnly: true,
    capabilities: ["flow.data.read"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "object", maxProperties: 64 },
        path,
        cases: {
          type: "array",
          minItems: 1,
          maxItems: 32,
          items: {
            type: "object",
            properties: { equals: scalar, port: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" } },
            required: ["equals", "port"],
            additionalProperties: false,
          },
        },
        defaultPort: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" },
      },
      required: ["item", "path", "cases"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { port: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,31}$" }, item: { type: "object" }, fixture: { const: true } },
      required: ["port", "item", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.set-transform",
    version: "1.0.0",
    kind: "set-transform",
    title: "Fixture set and transform",
    description: "Create bounded JSON fields from literal values or explicit paths; expressions and code are not evaluated.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "stranger",
    approvalRequirement: "none",
    readOnly: true,
    capabilities: ["flow.data.transform"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "object", maxProperties: 64 },
        fields: {
          type: "array",
          minItems: 1,
          maxItems: 64,
          items: {
            type: "object",
            properties: { name: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$" }, value: scalar, fromPath: path },
            required: ["name"],
            additionalProperties: false,
          },
        },
        includeInput: { type: "boolean" },
      },
      required: ["item", "fields"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { item: { type: "object" }, fixture: { const: true } }, required: ["item", "fixture"], additionalProperties: false },
  },
  {
    id: "flow.integration.email-draft",
    version: "1.0.0",
    kind: "email-draft",
    title: "Fake email draft",
    description: "Create an in-memory draft for example/test recipients only; this node never connects to SMTP or sends mail.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "low",
    requiredTier: "owner",
    approvalRequirement: "none",
    readOnly: false,
    capabilities: ["flow.email.draft"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "array", minItems: 1, maxItems: 20, items: { type: "string", format: "email", maxLength: 254 } },
        cc: { type: "array", maxItems: 20, items: { type: "string", format: "email", maxLength: 254 } },
        subject: { type: "string", minLength: 1, maxLength: 200 },
        body: { type: "string", minLength: 1, maxLength: 20_000 },
      },
      required: ["to", "subject", "body"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        draftId: { type: "string", pattern: "^draft-[1-9][0-9]*$" },
        to: { type: "array", items: { type: "string", format: "email" } },
        cc: { type: "array", items: { type: "string", format: "email" } },
        subject: { type: "string" },
        body: { type: "string" },
        status: { const: "draft" },
        sent: { const: false },
        fixture: { const: true },
      },
      required: ["draftId", "to", "subject", "body", "status", "sent", "fixture"],
      additionalProperties: false,
    },
  },
  {
    id: "flow.integration.fixture-spreadsheet",
    version: "1.0.0",
    kind: "fixture-spreadsheet",
    title: "Fixture spreadsheet",
    description: "Read or append scalar rows in an in-memory fixture sheet; no file or hosted spreadsheet API is opened.",
    category: "flow.integration",
    executionMode: "fixture-only",
    riskLevel: "medium",
    requiredTier: "owner",
    approvalRequirement: "none",
    readOnly: false,
    capabilities: ["flow.spreadsheet.fixture"],
    credentialEnvVars: [],
    inputSchema: {
      type: "object",
      properties: {
        operation: { type: "string", enum: ["read", "append"] },
        sheet: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,39}$" },
        row: { type: "object", maxProperties: 64, additionalProperties: scalar },
      },
      required: ["operation", "sheet"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { operation: { type: "string", enum: ["read", "append"] }, rows: objectRows, rowCount: { type: "integer", minimum: 0, maximum: 1_000 }, fixture: { const: true } },
      required: ["operation", "rows", "rowCount", "fixture"],
      additionalProperties: false,
    },
  },
];

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export const FIXTURE_INTEGRATION_NODE_DEFINITIONS: readonly FixtureIntegrationNodeDefinition[] = deepFreeze(definitions);

const definitionsById = new Map(FIXTURE_INTEGRATION_NODE_DEFINITIONS.map((definition) => [definition.id, definition]));

export function getFixtureIntegrationNodeDefinition(id: FixtureIntegrationNodeId): FixtureIntegrationNodeDefinition {
  const definition = definitionsById.get(id);
  if (!definition) throw new Error(`Unknown fixture integration node '${id}'`);
  return definition;
}

/** Register only descriptive manifests; handlers remain in the fixture-only flow package. */
export function registerFixtureIntegrationNodeManifests(catalog: ToolCatalog) {
  const manifests: ToolManifestInput[] = FIXTURE_INTEGRATION_NODE_DEFINITIONS.map((definition) => ({
    id: definition.id,
    version: definition.version,
    title: definition.title,
    description: definition.description,
    category: definition.category,
    riskLevel: definition.riskLevel,
    requiredTier: definition.requiredTier,
    approvalRequirement: definition.approvalRequirement,
    readOnly: definition.readOnly,
    capabilities: definition.capabilities,
    tags: ["fixture-only", "flow-node", definition.kind],
    source: "builtin",
    inputSchema: definition.inputSchema,
  }));
  return catalog.registerMany(manifests);
}
