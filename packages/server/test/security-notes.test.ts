import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createModels, fauxProvider } from "@earendil-works/pi-ai";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { boot } from "../src/boot.js";

const SYNTHETIC_OPENAI_KEY = ["sk", "test", "round33", "openai", "synthetic", "000000000000000000000000"].join("-");
const SYNTHETIC_ANTHROPIC_KEY = ["sk", "ant", "test", "round33", "anthropic", "synthetic", "000000000000000000000000"].join("-");
const KEY_LIKE_PATTERNS = [
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\b(?:api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{12,}/i,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
];

describe("local-first security notes", () => {
  it("scans faux-model startup logs for key-like strings without using live credentials", async () => {
    expect(KEY_LIKE_PATTERNS.some(pattern => pattern.test(SYNTHETIC_OPENAI_KEY))).toBe(true);
    expect(KEY_LIKE_PATTERNS.some(pattern => pattern.test(SYNTHETIC_ANTHROPIC_KEY))).toBe(true);

    const dataDir = mkdtempSync(join(tmpdir(), "oi-security-notes-"));
    const logs: string[] = [];
    let close: (() => Promise<void>) | undefined;
    try {
      const faux = fauxProvider({ provider: "faux", models: [{ id: "faux-1" }] });
      const models = createModels();
      models.setProvider(faux.provider);
      const streamFn = models.streamSimple.bind(models) as unknown as StreamFn;
      const env: NodeJS.ProcessEnv = {
        INSTINCT_DATA_DIR: dataDir,
        INSTINCT_OWNER_NAME: "Synthetic Owner",
        INSTINCT_OWNER_PHONE: "+15555550123",
        INSTINCT_AGENT_NAME: "Security fixture",
        INSTINCT_MODEL: "faux/faux-1",
        INSTINCT_COMPUTER: "none",
        INSTINCT_SKILLS_DIR: join(dataDir, "no-skills"),
        // Deliberately fake strings exercise the scan; the faux model makes no provider call.
        OPENAI_API_KEY: SYNTHETIC_OPENAI_KEY,
        ANTHROPIC_API_KEY: SYNTHETIC_ANTHROPIC_KEY,
      };
      const fetchImpl = (async () => new Response("not found", { status: 404 })) as typeof fetch;
      const app = await boot(env, { model: faux.getModel("faux-1"), streamFn, logger: line => logs.push(line), fetchImpl });
      close = () => app.close();

      const findings = logs.flatMap((line, lineNumber) =>
        KEY_LIKE_PATTERNS.filter(pattern => pattern.test(line)).map(pattern => `${lineNumber}:${pattern}`),
      );
      expect(logs.join("\n")).not.toContain(SYNTHETIC_OPENAI_KEY);
      expect(logs.join("\n")).not.toContain(SYNTHETIC_ANTHROPIC_KEY);
      expect(findings).toEqual([]);
    } finally {
      await close?.();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
