// Copyright (c) the project owner

import {
  FIXTURE_INTEGRATION_NODE_DEFINITIONS,
  getFixtureIntegrationNodeDefinition,
  type CatalogJsonValue,
  type FixtureIntegrationNodeId,
} from "@open-instinct/tool-catalog";

const MAX_DEPTH = 16;
const MAX_NODES = 10_000;
const MAX_TEXT = 20_000;
const BAD_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const ENV_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const SAFE_PATH = /^[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)*$/;
const FIXTURE_PATH = /^\/fixtures\/[A-Za-z0-9/_-]+$/;
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SWITCH_PORT = /^[a-z][a-z0-9_-]{0,31}$/;

export type FixtureJsonObject = Readonly<Record<string, CatalogJsonValue>>;
export type FixtureScalar = string | number | boolean | null;

export interface FixtureHttpResponse {
  readonly status: number;
  readonly body: FixtureJsonObject;
}

export interface FixtureHttpRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly body?: FixtureJsonObject;
  readonly credentialEnvVar?: string;
  /** Only records presence. Credential values are not passed to the route handler or retained. */
  readonly credentialPresent: boolean;
}

export interface FixtureHttpPort {
  request(request: FixtureHttpRequest): FixtureHttpResponse | Promise<FixtureHttpResponse>;
}

export interface FixtureCredentialPort {
  /** Resolve a named fake value. This port never reads process.env. */
  get(envVarName: string): string | undefined;
}

export interface FixtureEmailDraft {
  readonly draftId?: string;
  readonly to: readonly string[];
  readonly cc?: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly status: "draft";
  readonly sent: false;
}

export interface FixtureEmailDraftPort {
  createDraft(draft: Omit<FixtureEmailDraft, "draftId">): string | Promise<string>;
}

export interface FixtureSpreadsheetPort {
  readRows(sheet: string): readonly FixtureJsonObject[] | Promise<readonly FixtureJsonObject[]>;
  appendRow(sheet: string, row: FixtureJsonObject): void | Promise<void>;
}

export interface FixtureWebhookEvent {
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: FixtureJsonObject;
}

export interface FixtureIntegrationContext {
  /** Explicit synthetic event; the package does not start a listener. */
  readonly webhookEvent?: FixtureWebhookEvent;
  /** Deterministic clock values, supplied by the caller; the package starts no timer. */
  readonly nowMs?: number;
  readonly lastFiredAtMs?: number;
}

export interface FixtureIntegrationPorts {
  readonly http?: FixtureHttpPort;
  readonly credentials?: FixtureCredentialPort;
  readonly emailDrafts?: FixtureEmailDraftPort;
  readonly spreadsheet?: FixtureSpreadsheetPort;
}

export type FixtureIntegrationOutput =
  | { readonly status: number; readonly body: FixtureJsonObject; readonly fixture: true }
  | { readonly matched: boolean; readonly body?: FixtureJsonObject; readonly fixture: true }
  | { readonly triggered: boolean; readonly scheduledAtMs?: number; readonly fixture: true }
  | { readonly port: "true" | "false"; readonly item: FixtureJsonObject; readonly fixture: true }
  | { readonly port: string; readonly item: FixtureJsonObject; readonly fixture: true }
  | { readonly item: FixtureJsonObject; readonly fixture: true }
  | (FixtureEmailDraft & { readonly draftId: string; readonly fixture: true })
  | { readonly operation: "read" | "append"; readonly rows: readonly FixtureJsonObject[]; readonly rowCount: number; readonly fixture: true };

interface Budget {
  nodes: number;
  characters: number;
}

function cloneJson(value: unknown, label: string, budget: Budget, depth = 0): CatalogJsonValue {
  budget.nodes += 1;
  if (budget.nodes > MAX_NODES) throw new RangeError(`${label} contains too many values`);
  if (depth > MAX_DEPTH) throw new RangeError(`${label} is nested too deeply`);
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    budget.characters += value.length;
    if (value.length > MAX_TEXT || budget.characters > 100_000) throw new RangeError(`${label} contains too much text`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${label} contains a non-finite number`);
    return value;
  }
  if (!value || typeof value !== "object") throw new TypeError(`${label} must be JSON data`);

  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (prototype !== Array.prototype || value.length > 1_000) throw new TypeError(`${label} contains an invalid array`);
    const keys = Reflect.ownKeys(value);
    if (keys.length !== value.length + 1 || !keys.includes("length")) throw new TypeError(`${label} arrays may not have extra properties`);
    const output: CatalogJsonValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError(`${label} arrays must contain plain values`);
      output.push(cloneJson(descriptor.value, label, budget, depth + 1));
    }
    return output;
  }
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${label} must use plain JSON objects`);
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key !== "string") || keys.length > 256) throw new TypeError(`${label} has invalid object fields`);
  const output: Record<string, CatalogJsonValue> = Object.create(null) as Record<string, CatalogJsonValue>;
  for (const key of (keys as string[]).sort()) {
    if (!key || key.length > 128 || BAD_KEYS.has(key)) throw new TypeError(`${label} has an unsafe field name`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError(`${label} must contain plain data properties`);
    output[key] = cloneJson(descriptor.value, label, budget, depth + 1);
  }
  return output;
}

function normalizedRecord(value: unknown, label: string): FixtureJsonObject {
  const cloned = cloneJson(value, label, { nodes: 0, characters: 0 });
  if (!cloned || Array.isArray(cloned) || typeof cloned !== "object") throw new TypeError(`${label} must be an object`);
  return cloned as FixtureJsonObject;
}

function inputRecord(value: unknown, label: string, allowed: readonly string[]): FixtureJsonObject {
  const record = normalizedRecord(value, label);
  const keys = Object.keys(record);
  if (keys.length > 64) throw new RangeError(`${label} has too many fields`);
  for (const key of keys) if (!allowed.includes(key)) throw new TypeError(`Unknown ${label} field '${key}'`);
  return record;
}

function requiredString(value: unknown, label: string, max = 2_000, pattern?: RegExp): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || (pattern && !pattern.test(value))) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}

function optionalString(value: unknown, label: string, max = 2_000, pattern?: RegExp): string | undefined {
  return value === undefined ? undefined : requiredString(value, label, max, pattern);
}

function scalar(value: unknown, label: string): FixtureScalar {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  throw new TypeError(`${label} must be a finite JSON scalar`);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function fixturePath(value: unknown): string {
  const normalized = requiredString(value, "fixture path", 120, FIXTURE_PATH);
  if (normalized.includes("..") || normalized.includes("//")) throw new TypeError("Fixture paths may not traverse or contain empty segments");
  return normalized;
}

function queryRecord(value: unknown): Readonly<Record<string, string>> {
  if (value === undefined) return Object.freeze(Object.create(null) as Record<string, string>);
  const record = normalizedRecord(value, "fixture query");
  const entries = Object.entries(record);
  if (entries.length > 32) throw new RangeError("Fixture query accepts at most 32 fields");
  const output: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [key, child] of entries) {
    if (!FIELD_NAME.test(key) || typeof child !== "string" || child.length > 256) throw new TypeError("Fixture query keys and values must be bounded strings");
    output[key] = child;
  }
  return Object.freeze(output);
}

function hasField(record: FixtureJsonObject, key: string): boolean {
  return Object.hasOwn(record, key);
}

function pathValue(object: FixtureJsonObject, path: string): { found: boolean; value?: CatalogJsonValue } {
  const normalized = requiredString(path, "data path", 160, SAFE_PATH);
  const parts = normalized.split(".");
  let current: CatalogJsonValue | undefined = object;
  for (const part of parts) {
    if (BAD_KEYS.has(part) || !current || Array.isArray(current) || typeof current !== "object") return { found: false };
    const objectValue = current as Readonly<Record<string, CatalogJsonValue>>;
    if (!Object.hasOwn(objectValue, part)) return { found: false };
    current = objectValue[part];
  }
  return { found: current !== undefined, ...(current === undefined ? {} : { value: current }) };
}

function equalScalar(left: CatalogJsonValue | undefined, right: FixtureScalar): boolean {
  return left === right;
}

function resolveCredential(envVarName: string, id: FixtureIntegrationNodeId, ports: FixtureIntegrationPorts): boolean {
  const definition = getFixtureIntegrationNodeDefinition(id);
  if (!ENV_NAME.test(envVarName) || !definition.credentialEnvVars.includes(envVarName)) throw new TypeError("Credential name is not declared for this fixture node");
  const value = ports.credentials?.get(envVarName);
  if (typeof value !== "string" || !value) throw new Error(`Fixture credential '${envVarName}' was not supplied`);
  return true;
}

function requirePort<T>(value: T | undefined, name: string): T {
  if (!value) throw new Error(`Fixture ${name} handler was not supplied`);
  return value;
}

function normalizeHttpResponse(value: unknown): FixtureHttpResponse {
  const record = inputRecord(value, "fixture HTTP response", ["status", "body"]);
  if (!Number.isSafeInteger(record.status) || Number(record.status) < 100 || Number(record.status) > 599) throw new TypeError("Fixture HTTP status must be an integer from 100 to 599");
  return deepFreeze({ status: Number(record.status), body: normalizedRecord(record.body, "fixture HTTP body") });
}

function normalizeWebhookEvent(event: FixtureWebhookEvent): FixtureWebhookEvent {
  const record = inputRecord(event, "webhook fixture event", ["method", "path", "headers", "body"]);
  const method = requiredString(record.method, "webhook method", 8).toUpperCase();
  const path = fixturePath(record.path);
  let headers: Record<string, string> | undefined;
  if (record.headers !== undefined) {
    const inputHeaders = normalizedRecord(record.headers, "webhook headers");
    if (Object.keys(inputHeaders).length > 32) throw new RangeError("Webhook fixture accepts at most 32 headers");
    headers = Object.create(null) as Record<string, string>;
    for (const [name, value] of Object.entries(inputHeaders)) {
      if (!/^[a-z0-9-]{1,64}$/i.test(name) || typeof value !== "string" || value.length > 2_000) throw new TypeError("Invalid webhook fixture header");
      headers[name.toLowerCase()] = value;
    }
  }
  const body = record.body === undefined ? undefined : normalizedRecord(record.body, "webhook fixture body");
  return Object.freeze({ method, path, ...(headers ? { headers: Object.freeze(headers) } : {}), ...(body ? { body } : {}) });
}

function normalizeRow(value: unknown, label: string): FixtureJsonObject {
  const row = normalizedRecord(value, label);
  const entries = Object.entries(row);
  if (entries.length > 64) throw new RangeError(`${label} accepts at most 64 columns`);
  const output: Record<string, CatalogJsonValue> = Object.create(null) as Record<string, CatalogJsonValue>;
  for (const [key, child] of entries) {
    if (!FIELD_NAME.test(key)) throw new TypeError(`${label} has an invalid column name`);
    output[key] = scalar(child, `${label}.${key}`);
  }
  return Object.freeze(output);
}

function getPathValue(object: FixtureJsonObject, path: unknown): CatalogJsonValue {
  const found = pathValue(object, requiredString(path, "data path", 160, SAFE_PATH));
  if (!found.found || found.value === undefined) throw new Error("Fixture data path does not exist");
  return found.value;
}

function normalizeEmail(value: unknown): string {
  const email = requiredString(value, "fixture email address", 254);
  if (!/^[^\s@]+@[^\s@]+\.(?:test|example)$/i.test(email)) throw new TypeError("Fake email drafts accept only .test or .example recipients");
  return email;
}

/**
 * Execute one declarative integration node through fixture-only handlers. This package contains no
 * fetch, HTTP client, listener, scheduler, SMTP or spreadsheet SDK. Credentials are named inputs
 * resolved only by the explicitly supplied fake credential port.
 */
export async function executeFixtureIntegrationNode(
  id: FixtureIntegrationNodeId,
  rawInput: unknown,
  context: FixtureIntegrationContext = {},
  ports: FixtureIntegrationPorts = {},
): Promise<FixtureIntegrationOutput> {
  // This also rejects IDs that are not present in the static, metadata-only catalog.
  const definition = getFixtureIntegrationNodeDefinition(id);
  const input = inputRecord(rawInput, definition.kind, Object.keys(definition.inputSchema.properties as Record<string, unknown>));

  switch (id) {
    case "flow.integration.http-request": {
      const method = requiredString(input.method, "HTTP fixture method", 8).toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new TypeError("Unsupported fixture HTTP method");
      const path = fixturePath(input.path);
      const query = queryRecord(input.query);
      const body = input.body === undefined ? undefined : normalizedRecord(input.body, "HTTP fixture body");
      const credentialEnvVar = optionalString(input.credentialEnvVar, "HTTP credential variable", 64, ENV_NAME);
      const credentialPresent = credentialEnvVar ? resolveCredential(credentialEnvVar, id, ports) : false;
      const handler = requirePort(ports.http, "HTTP route");
      const response = normalizeHttpResponse(await handler.request(Object.freeze({
        method: method as FixtureHttpRequest["method"], path, query, ...(body ? { body } : {}),
        ...(credentialEnvVar ? { credentialEnvVar } : {}), credentialPresent,
      })));
      return deepFreeze({ ...response, fixture: true as const });
    }
    case "flow.integration.webhook-trigger": {
      const method = requiredString(input.method, "webhook trigger method", 8).toUpperCase();
      if (!["POST", "PUT", "PATCH"].includes(method)) throw new TypeError("Unsupported webhook fixture method");
      const path = fixturePath(input.path);
      const eventInput = context.webhookEvent;
      if (!eventInput) return Object.freeze({ matched: false, fixture: true });
      const event = normalizeWebhookEvent(eventInput);
      if (event.method !== method || event.path !== path) return Object.freeze({ matched: false, fixture: true });
      const secretEnvVar = optionalString(input.secretEnvVar, "webhook secret variable", 64, ENV_NAME);
      if (secretEnvVar) {
        const credentialPresent = resolveCredential(secretEnvVar, id, ports);
        const expected = ports.credentials?.get(secretEnvVar);
        const actual = event.headers?.["x-fixture-secret"];
        if (!credentialPresent || !actual || actual !== expected) return Object.freeze({ matched: false, fixture: true });
      }
      return deepFreeze({ matched: true, ...(event.body ? { body: event.body } : {}), fixture: true as const });
    }
    case "flow.integration.schedule-trigger": {
      const intervalMs = input.intervalMs;
      if (!Number.isSafeInteger(intervalMs) || Number(intervalMs) < 60_000 || Number(intervalMs) > 2_592_000_000) throw new RangeError("Schedule interval must be 60,000–2,592,000,000 ms");
      if (!Number.isSafeInteger(context.nowMs) || Number(context.nowMs) < 0) throw new TypeError("Schedule fixture requires a non-negative integer clock value");
      if (context.lastFiredAtMs !== undefined && (!Number.isSafeInteger(context.lastFiredAtMs) || context.lastFiredAtMs < 0)) throw new TypeError("lastFiredAtMs must be a non-negative integer");
      if (context.lastFiredAtMs !== undefined && context.nowMs! < context.lastFiredAtMs) throw new RangeError("Schedule fixture clock moved backwards");
      const triggered = context.lastFiredAtMs === undefined || context.nowMs! - context.lastFiredAtMs >= Number(intervalMs);
      return Object.freeze({ triggered, ...(triggered ? { scheduledAtMs: context.nowMs } : {}), fixture: true });
    }
    case "flow.integration.if": {
      const item = normalizedRecord(input.item, "condition item");
      const field = pathValue(item, requiredString(input.path, "condition path", 160, SAFE_PATH));
      const operator = requiredString(input.operator, "condition operator", 32);
      let matches: boolean;
      if (operator === "exists") matches = field.found;
      else {
        if (!hasField(input, "value")) throw new TypeError(`Condition '${operator}' requires a value`);
        const target = scalar(input.value, "condition value");
        if (operator === "equals") matches = field.found && equalScalar(field.value, target);
        else if (operator === "not-equals") matches = !field.found || !equalScalar(field.value, target);
        else if (operator === "contains") {
          matches = typeof field.value === "string" && typeof target === "string"
            ? field.value.includes(target)
            : Array.isArray(field.value) && field.value.some((entry) => entry === target);
        } else if (operator === "greater-than") matches = typeof field.value === "number" && typeof target === "number" && field.value > target;
        else if (operator === "less-than") matches = typeof field.value === "number" && typeof target === "number" && field.value < target;
        else throw new TypeError("Unsupported condition operator");
      }
      return deepFreeze({ port: matches ? "true" as const : "false" as const, item, fixture: true as const });
    }
    case "flow.integration.switch": {
      const item = normalizedRecord(input.item, "switch item");
      const field = pathValue(item, requiredString(input.path, "switch path", 160, SAFE_PATH));
      if (!Array.isArray(input.cases) || input.cases.length < 1 || input.cases.length > 32) throw new RangeError("Switch requires 1–32 cases");
      const seen = new Set<string>();
      let selected: string | undefined;
      for (const [index, rawCase] of input.cases.entries()) {
        const entry = inputRecord(rawCase, `switch case ${index + 1}`, ["equals", "port"]);
        if (!hasField(entry, "equals")) throw new TypeError("Every switch case requires an equals value");
        const expected = scalar(entry.equals, "switch case value");
        const port = requiredString(entry.port, "switch port", 32, SWITCH_PORT);
        if (seen.has(port)) throw new TypeError(`Duplicate switch port '${port}'`);
        seen.add(port);
        if (selected === undefined && field.found && equalScalar(field.value, expected)) selected = port;
      }
      const defaultPort = optionalString(input.defaultPort, "switch default port", 32, SWITCH_PORT);
      selected ??= defaultPort;
      if (!selected) throw new Error("No switch case matched and no defaultPort was configured");
      return deepFreeze({ port: selected, item, fixture: true as const });
    }
    case "flow.integration.set-transform": {
      const item = normalizedRecord(input.item, "transform input item");
      if (!Array.isArray(input.fields) || input.fields.length < 1 || input.fields.length > 64) throw new RangeError("Transform requires 1–64 output fields");
      if (input.includeInput !== undefined && typeof input.includeInput !== "boolean") throw new TypeError("includeInput must be a boolean");
      const output: Record<string, CatalogJsonValue> = Object.create(null) as Record<string, CatalogJsonValue>;
      if (input.includeInput === true) for (const [name, value] of Object.entries(item)) output[name] = value;
      for (const [index, rawField] of input.fields.entries()) {
        const field = inputRecord(rawField, `transform field ${index + 1}`, ["name", "value", "fromPath"]);
        const name = requiredString(field.name, "transform field name", 64, FIELD_NAME);
        if (Object.hasOwn(output, name)) throw new TypeError(`Duplicate transform field '${name}'`);
        const hasValue = hasField(field, "value");
        const hasFrom = hasField(field, "fromPath");
        if (hasValue === hasFrom) throw new TypeError(`Transform field '${name}' must specify exactly one of value or fromPath`);
        output[name] = hasFrom ? getPathValue(item, field.fromPath) : scalar(field.value, `transform field '${name}'`);
      }
      return deepFreeze({ item: output, fixture: true as const });
    }
    case "flow.integration.email-draft": {
      if (!Array.isArray(input.to) || input.to.length < 1 || input.to.length > 20) throw new RangeError("Fake email draft requires 1–20 recipients");
      const to = input.to.map(normalizeEmail);
      if (new Set(to).size !== to.length) throw new TypeError("Fake email draft recipients must be unique");
      const cc = input.cc === undefined ? undefined : (() => {
        if (!Array.isArray(input.cc) || input.cc.length > 20) throw new RangeError("Fake email draft CC accepts at most 20 recipients");
        const values = input.cc.map(normalizeEmail);
        if (new Set([...to, ...values]).size !== to.length + values.length) throw new TypeError("Fake email recipients must be unique");
        return values;
      })();
      const subject = requiredString(input.subject, "email draft subject", 200);
      const body = requiredString(input.body, "email draft body", MAX_TEXT);
      const draftInput = Object.freeze({ to: Object.freeze(to), ...(cc ? { cc: Object.freeze(cc) } : {}), subject, body, status: "draft" as const, sent: false as const });
      const port = requirePort(ports.emailDrafts, "email draft");
      const draftId = requiredString(await port.createDraft(draftInput), "fixture draft ID", 64, /^draft-[1-9][0-9]*$/);
      return deepFreeze({ draftId, ...draftInput, fixture: true as const });
    }
    case "flow.integration.fixture-spreadsheet": {
      const operation = requiredString(input.operation, "spreadsheet operation", 16);
      if (operation !== "read" && operation !== "append") throw new TypeError("Unsupported fixture spreadsheet operation");
      const sheet = requiredString(input.sheet, "fixture sheet name", 40, /^[A-Za-z][A-Za-z0-9_-]*$/);
      const port = requirePort(ports.spreadsheet, "spreadsheet");
      if (operation === "read") {
        if (hasField(input, "row")) throw new TypeError("Read operation does not accept a row");
      } else {
        if (!hasField(input, "row")) throw new TypeError("Append operation requires a row");
        await port.appendRow(sheet, normalizeRow(input.row, "spreadsheet row"));
      }
      const rows = await port.readRows(sheet);
      if (!Array.isArray(rows) || rows.length > 1_000) throw new RangeError("Fixture spreadsheet returned too many rows");
      const normalizedRows = rows.map((row, index) => normalizeRow(row, `spreadsheet result row ${index + 1}`));
      return deepFreeze({ operation, rows: normalizedRows, rowCount: normalizedRows.length, fixture: true as const });
    }
    default: {
      const exhaustive: never = id;
      throw new Error(`Unsupported fixture integration node '${String(exhaustive)}'`);
    }
  }
}

export interface InMemoryFixtureIntegrationOptions {
  readonly httpRoutes?: readonly {
    readonly method: FixtureHttpRequest["method"];
    readonly path: string;
    readonly response: FixtureHttpResponse;
  }[];
  readonly credentials?: Readonly<Record<string, string>>;
  readonly sheets?: Readonly<Record<string, readonly FixtureJsonObject[]>>;
}

export interface InMemoryFixtureIntegrationSnapshot {
  readonly httpCalls: readonly Omit<FixtureHttpRequest, "body">[];
  readonly emailDrafts: readonly (FixtureEmailDraft & { readonly draftId: string })[];
  readonly sheets: Readonly<Record<string, readonly FixtureJsonObject[]>>;
}

/** In-memory fake ports for deterministic tests/demos; this factory has no ambient environment access. */
export function createInMemoryFixtureIntegrationPorts(options: InMemoryFixtureIntegrationOptions = {}) {
  if ((options.httpRoutes?.length ?? 0) > 100) throw new RangeError("At most 100 fixture HTTP routes are allowed");
  const routes = new Map<string, FixtureHttpResponse>();
  for (const route of options.httpRoutes ?? []) {
    const path = fixturePath(route.path);
    const key = `${route.method.toUpperCase()} ${path}`;
    if (routes.has(key)) throw new Error(`Duplicate fixture route '${key}'`);
    routes.set(key, normalizeHttpResponse(route.response));
  }
  const credentials = new Map<string, string>();
  for (const [name, value] of Object.entries(options.credentials ?? {})) {
    if (!ENV_NAME.test(name) || typeof value !== "string" || !value || value.length > 2_000) throw new TypeError("Invalid in-memory fixture credential");
    credentials.set(name, value);
  }
  const sheets = new Map<string, FixtureJsonObject[]>();
  for (const [name, rows] of Object.entries(options.sheets ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name) || !Array.isArray(rows) || rows.length > 1_000) throw new TypeError("Invalid in-memory fixture sheet");
    sheets.set(name, rows.map((row, index) => normalizeRow(row, `seed row ${index + 1}`)));
  }
  const httpCalls: Array<Omit<FixtureHttpRequest, "body">> = [];
  const emailDrafts: Array<FixtureEmailDraft & { draftId: string }> = [];
  const ports: FixtureIntegrationPorts = Object.freeze({
    http: Object.freeze({
      request(request: FixtureHttpRequest) {
        const key = `${request.method} ${fixturePath(request.path)}`;
        httpCalls.push(Object.freeze({
          method: request.method,
          path: request.path,
          query: deepFreeze({ ...request.query }),
          ...(request.credentialEnvVar ? { credentialEnvVar: request.credentialEnvVar } : {}),
          credentialPresent: request.credentialPresent,
        }));
        const response = routes.get(key);
        if (!response) throw new Error(`No fixture route matches '${key}'`);
        return response;
      },
    }),
    credentials: Object.freeze({ get(name: string) { return credentials.get(name); } }),
    emailDrafts: Object.freeze({
      createDraft(draft: Omit<FixtureEmailDraft, "draftId">) {
        const draftId = `draft-${emailDrafts.length + 1}`;
        emailDrafts.push(deepFreeze({ draftId, ...draft }));
        return draftId;
      },
    }),
    spreadsheet: Object.freeze({
      readRows(sheet: string) {
        return deepFreeze([...(sheets.get(sheet) ?? [])]);
      },
      appendRow(sheet: string, row: FixtureJsonObject) {
        const current = sheets.get(sheet) ?? [];
        if (current.length >= 1_000) throw new RangeError("Fixture spreadsheet reached its 1000-row limit");
        current.push(normalizeRow(row, "spreadsheet row"));
        sheets.set(sheet, current);
      },
    }),
  });
  return Object.freeze({
    ports,
    snapshot(): InMemoryFixtureIntegrationSnapshot {
      const sheetSnapshot: Record<string, readonly FixtureJsonObject[]> = Object.create(null) as Record<string, readonly FixtureJsonObject[]>;
      for (const [name, rows] of [...sheets.entries()].sort(([left], [right]) => left.localeCompare(right))) sheetSnapshot[name] = deepFreeze([...rows]);
      return deepFreeze({ httpCalls: [...httpCalls], emailDrafts: [...emailDrafts], sheets: sheetSnapshot });
    },
  });
}

/** Stable IDs for consumers that want to enumerate the supported fixture nodes. */
export const FIXTURE_INTEGRATION_NODE_IDS: readonly FixtureIntegrationNodeId[] = Object.freeze(
  FIXTURE_INTEGRATION_NODE_DEFINITIONS.map((definition) => definition.id),
);
