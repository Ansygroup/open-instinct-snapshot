import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { boot, MAX_REPLY_BUDGET_MS, modelApiKeyFor, replyBudgetMsFromEnv } from "../src/boot.js";

describe("runtime configuration and model-key errors", () => {
  it("rejects an invalid reply budget with an actionable English message before touching state", async () => {
    const dataDir = join(tmpdir(), `instinct-invalid-budget-${process.pid}-${Date.now()}`);
    await expect(boot({ INSTINCT_DATA_DIR: dataDir, INSTINCT_REPLY_BUDGET_MS: "not-a-number" }, { logger: () => {} }))
      .rejects.toThrow('INSTINCT_REPLY_BUDGET_MS must be a whole number from 1 to 300000 milliseconds; received "not-a-number".');
    expect(existsSync(dataDir)).toBe(false);
  });

  it("fails fast on a bad configured model and tells the operator what to change", async () => {
    const root = mkdtempSync(join(tmpdir(), "instinct-bad-model-round32-"));
    try {
      await expect(boot({ INSTINCT_DATA_DIR: join(root, "state"), INSTINCT_MODEL: "not-a-provider" }, { logger: () => {} }))
        .rejects.toThrow("Update config.model.primary or set INSTINCT_MODEL to a valid provider/model-id");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts only whole reply budgets from one millisecond through five minutes", () => {
    expect(replyBudgetMsFromEnv({})).toBeUndefined();
    expect(replyBudgetMsFromEnv({ INSTINCT_REPLY_BUDGET_MS: " 40 " })).toBe(40);
    expect(replyBudgetMsFromEnv({ INSTINCT_REPLY_BUDGET_MS: String(MAX_REPLY_BUDGET_MS) })).toBe(MAX_REPLY_BUDGET_MS);
    for (const value of ["0", "-1", "0.5", "300001", "Infinity"]) {
      expect(() => replyBudgetMsFromEnv({ INSTINCT_REPLY_BUDGET_MS: value }))
        .toThrow(/INSTINCT_REPLY_BUDGET_MS must be a whole number from 1 to 300000 milliseconds/);
    }
  });

  it("names a missing API key without exposing key material or blocking alternative auth flows", () => {
    expect(() => modelApiKeyFor("groq", {})).toThrow("Missing API key for groq. Set GROQ_API_KEY.");
    expect(modelApiKeyFor("groq", { GROQ_API_KEY: " round32-test-key " })).toBe("round32-test-key");
    expect(modelApiKeyFor("anthropic", {})).toBeUndefined();
    expect(modelApiKeyFor("openai", {})).toBeUndefined();
    expect(modelApiKeyFor("openai-compatible", {})).toBeUndefined();
    expect(modelApiKeyFor("faux", {})).toBeUndefined();
  });
});
