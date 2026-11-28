// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  DEFAULT_SENSITIVE_VALUE_TTL_MS,
  HELD_SECRET_MASK,
  ToolAuditRedactor,
  holdsCredential,
  isSensitiveFieldName,
  redactSecretsInText,
} from "../src/index.js";

const flat = (value: unknown): string => JSON.stringify(value);

describe("audit redaction", () => {
  it("masks values under sensitive names, including protocol name/value rows, without false positives on ordinary words", () => {
    const redactor = new ToolAuditRedactor();
    const input = {
      apiKey: ("synthetic-" + "api-key"),
      nested: { authorization: "header-fixture-value", note: "the key to this bug" },
      env: [
        { name: "SERVICE_TOKEN", value: "environment-fixture-value" },
        { name: "FEATURE_FLAG", value: "enabled" },
      ],
      keyboard: "cmd+k",
      monkey: "business",
    };

    const safe = redactor.redactValue(input) as Record<string, any>;
    const json = flat(safe);
    for (const value of ["opaque-fixture-value", "header-fixture-value", "environment-fixture-value"]) {
      expect(json).not.toContain(value);
    }
    expect(safe.apiKey).toContain("redacted");
    expect(safe.nested.authorization).toContain("redacted");
    expect(safe.env[0].value).toContain("redacted");
    expect(safe.env[1].value).toBe("enabled");
    expect(safe.keyboard).toBe("cmd+k");
    expect(safe.monkey).toBe("business");
    expect(safe.nested.note).toBe("the key to this bug");
    expect(isSensitiveFieldName("x-api-key")).toBe(true);
    expect(isSensitiveFieldName("monkey")).toBe(false);
  });

  it("redacts recognized credential shapes in prose and leaves ordinary prose unchanged", () => {
    const token = ["sk", "-proj-", "fixture", "_placeholder", "123456789"].join("");
    const text = `Authorization: Bearer ${token}; password=${"fixture-password-placeholder"}`;
    expect(holdsCredential(token)).toBe(true);
    const safe = redactSecretsInText(text);
    expect(safe).not.toContain(token);
    expect(safe).not.toContain("fixture-password-placeholder");
    expect(safe).toContain("redacted");
    expect(redactSecretsInText("the key to this bug; keyboard layout")).toBe("the key to this bug; keyboard layout");
  });

  it("scrubs caller-registered opaque values from arbitrary text until released or expired", () => {
    let now = 10_000;
    const redactor = new ToolAuditRedactor({ nowMs: () => now });
    const opaque = "amber-lantern-private-fixture";
    const release = redactor.registerSensitiveValue(opaque, { ttlMs: 10 });

    expect(redactor.redactText(`note=${opaque}; second=${opaque}`)).not.toContain(opaque);
    expect(redactor.redactText(opaque)).toBe(HELD_SECRET_MASK);
    release();
    release(); // disposer is idempotent
    expect(redactor.redactText(opaque)).toBe(opaque);

    redactor.registerSensitiveValue(opaque, { ttlMs: 10 });
    now += 10;
    expect(redactor.redactText(opaque)).toBe(opaque);
    expect(DEFAULT_SENSITIVE_VALUE_TTL_MS).toBe(60 * 60 * 1_000);
  });

  it("masks short explicit secret assignments in free-form text", () => {
    for (const text of ["token=x", "password=local", 'api_key="q"']) {
      const safe = redactSecretsInText(text);
      expect(safe).not.toContain(text.split(/[=:]/).at(-1)!.replace(/["']/g, ""));
      expect(safe).toContain("redacted");
    }
  });

  it("masks credential assignments, bearer values, JWT-like values, and private-key bodies", () => {
    const jwtLike = ["eyJ", "fixturepayload123", ".", "headerpayload123", ".", "signaturepayload123"].join("");
    const privateKeyLike = ["-----BEGIN ", "PRIVATE KEY-----", "\n", "placeholder-private-key-body", "\n", "-----END ", "PRIVATE KEY-----"].join("");
    const safe = redactSecretsInText(`token=${"opaque-token-placeholder"} Bearer ${"opaque-bearer-placeholder"} ${jwtLike} ${privateKeyLike}`);
    for (const value of ["opaque-token-placeholder", "opaque-bearer-placeholder", jwtLike, "placeholder-private-key-body"]) {
      expect(safe).not.toContain(value);
    }
    expect(safe).toContain("BEGIN PRIVATE KEY");
    expect(safe).toContain("END PRIVATE KEY");
  });

  it("returns a bounded detached projection without invoking getters or preserving cycles", () => {
    const redactor = new ToolAuditRedactor();
    const source: Record<string, unknown> = { note: "safe" };
    source.self = source;
    Object.defineProperty(source, "apiKey", {
      enumerable: true,
      get() {
        throw new Error("getter must not run");
      },
    });

    const safe = redactor.redactValue(source) as Record<string, unknown>;
    expect(safe === source).toBe(false);
    expect(safe.note).toBe("safe");
    expect(safe.self).toBe("[circular]");
    expect(safe.apiKey).toBe("«redacted»");
    expect(() => flat(safe)).not.toThrow();
  });

  it("enforces registration limits and rejects invalid lifetimes", () => {
    const redactor = new ToolAuditRedactor();
    expect(() => redactor.registerSensitiveValue("")).toThrow(/1–4096/);
    expect(() => redactor.registerSensitiveValue("fixture", { ttlMs: 0 })).toThrow(/TTL/);
    expect(() => redactor.registerSensitiveValue("x".repeat(4_097))).toThrow(/1–4096/);
  });
});
