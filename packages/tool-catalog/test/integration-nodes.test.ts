// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  FIXTURE_INTEGRATION_NODE_DEFINITIONS,
  ToolCatalog,
  getFixtureIntegrationNodeDefinition,
  registerFixtureIntegrationNodeManifests,
} from "../src/index.js";

describe("fixture workflow integration-node catalog", () => {
  it("describes the eight supported nodes with bounded input/output schemas and fixture-only execution", () => {
    expect(FIXTURE_INTEGRATION_NODE_DEFINITIONS.map(({ kind }) => kind)).toEqual([
      "http-request",
      "webhook-trigger",
      "schedule-trigger",
      "if",
      "switch",
      "set-transform",
      "email-draft",
      "fixture-spreadsheet",
    ]);
    for (const definition of FIXTURE_INTEGRATION_NODE_DEFINITIONS) {
      expect(definition.executionMode).toBe("fixture-only");
      expect(definition.inputSchema.type).toBe("object");
      expect(definition.inputSchema.additionalProperties).toBe(false);
      expect(definition.outputSchema.type).toBe("object");
      expect(Array.isArray(definition.credentialEnvVars)).toBe(true);
      for (const name of definition.credentialEnvVars) expect(name).toMatch(/^[A-Z][A-Z0-9_]{1,63}$/);
      expect(Object.isFrozen(definition)).toBe(true);
      expect(Object.isFrozen(definition.inputSchema)).toBe(true);
      expect(Object.isFrozen(definition.outputSchema)).toBe(true);
    }
  });

  it("declares only fake credential variable names and keeps send/network behavior out of definitions", () => {
    expect(getFixtureIntegrationNodeDefinition("flow.integration.http-request").credentialEnvVars).toEqual(["OI_FIXTURE_HTTP_TOKEN"]);
    expect(getFixtureIntegrationNodeDefinition("flow.integration.webhook-trigger").credentialEnvVars).toEqual(["OI_FIXTURE_WEBHOOK_SECRET"]);
    expect(getFixtureIntegrationNodeDefinition("flow.integration.email-draft").credentialEnvVars).toEqual([]);
    expect(getFixtureIntegrationNodeDefinition("flow.integration.http-request").description).toContain("does not create a socket");
    expect(getFixtureIntegrationNodeDefinition("flow.integration.email-draft").description).toContain("never connects to SMTP or sends mail");
    expect(FIXTURE_INTEGRATION_NODE_DEFINITIONS.some((definition) => "execute" in definition)).toBe(false);
    expect(FIXTURE_INTEGRATION_NODE_DEFINITIONS.some((definition) => definition.id.includes("send"))).toBe(false);
  });

  it("registers immutable builtin manifests without installing executable handlers", () => {
    const catalog = new ToolCatalog();
    const manifests = registerFixtureIntegrationNodeManifests(catalog);
    expect(manifests).toHaveLength(8);
    expect(catalog.list({ category: "flow.integration" })).toHaveLength(8);
    expect(catalog.search("fixture http", { capability: "flow.http.fixture" })).toHaveLength(1);
    expect(manifests.every((manifest) => manifest.source === "builtin" && manifest.tags.includes("fixture-only"))).toBe(true);
    expect(manifests.every((manifest) => !Object.hasOwn(manifest, "execute"))).toBe(true);
    expect(catalog.snapshot().digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(() => registerFixtureIntegrationNodeManifests(catalog)).toThrow(/already registered/);
    expect(catalog.list()).toHaveLength(8);
  });
});
