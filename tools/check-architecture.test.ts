// Copyright (c) the project owner

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ARCHITECTURE_RULES,
  checkWorkspaceArchitecture,
  evaluateEdgesAgainstRules,
  extractImportSpecifiers,
} from "../tools/check-architecture.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("Architecture boundary guard (tools/check-architecture.mjs)", () => {
  it("passes cleanly across all real workspace packages in open-instinct", () => {
    const report = checkWorkspaceArchitecture(REPO_ROOT);
    expect(report.packageCount).toBeGreaterThanOrEqual(19);
    expect(report.scannedFiles).toBeGreaterThan(30);
    expect(report.violations).toEqual([]);
  });

  it("blocks language-ux and memory-evolve from importing core", () => {
    const violations = evaluateEdgesAgainstRules([
      { fromPkg: "language-ux", toPkg: "core", location: "packages/language-ux/src/index.ts" },
      { fromPkg: "memory-evolve", toPkg: "core", location: "packages/memory-evolve/src/store.ts" },
    ]);
    expect(violations.map((v) => v.ruleId)).toContain("no-foundation-to-core");
    expect(violations.map((v) => v.ruleId)).toContain("no-language-ux-internal-deps");
    expect(violations.map((v) => v.ruleId)).toContain("no-memory-evolve-internal-deps");
  });

  it("blocks tool-runtime from importing channels (whatsapp, inkbox) or payments", () => {
    const violations = evaluateEdgesAgainstRules([
      { fromPkg: "tool-runtime", toPkg: "whatsapp", location: "packages/tool-runtime/src/runtime.ts" },
      { fromPkg: "tool-runtime", toPkg: "payments", location: "packages/tool-runtime/src/runtime.ts" },
    ]);
    const ruleIds = violations.map((v) => v.ruleId);
    expect(ruleIds).toContain("no-tool-runtime-to-channels-or-payments");
    expect(ruleIds).toContain("no-foundation-to-adapters-or-shells");
  });

  it("scans audit-redaction and keeps it a zero-workspace-dependency leaf", () => {
    const report = checkWorkspaceArchitecture(REPO_ROOT, ARCHITECTURE_RULES, { onlyPackages: ["audit-redaction"] });
    expect(report.packageCount).toBe(1);
    expect(report.scannedFiles).toBeGreaterThanOrEqual(1);
    expect(report.edges).toEqual([]);
    expect(report.violations).toEqual([]);
    const violations = evaluateEdgesAgainstRules([
      { fromPkg: "audit-redaction", toPkg: "tool-runtime", location: "packages/audit-redaction/src/index.ts" },
    ]);
    expect(violations.map((v) => v.ruleId)).toContain("no-audit-redaction-internal-deps");
  });

  it("blocks core from importing concrete adapters or shells, and channels from importing payments", () => {
    const violations = evaluateEdgesAgainstRules([
      { fromPkg: "core", toPkg: "server", location: "packages/core/src/index.ts" },
      { fromPkg: "whatsapp", toPkg: "payments", location: "packages/whatsapp/src/index.ts" },
    ]);
    expect(violations.map((v) => v.ruleId)).toEqual([
      "no-core-to-adapters-or-shells",
      "no-channels-to-payments",
    ]);
  });

  it("detects sneaky relative cross-package imports bypassing package exports in a synthetic workspace", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "arch-guard-test-"));
    try {
      const langSrc = path.join(tmpRoot, "packages", "language-ux", "src");
      const coreSrc = path.join(tmpRoot, "packages", "core", "src");
      fs.mkdirSync(langSrc, { recursive: true });
      fs.mkdirSync(coreSrc, { recursive: true });

      fs.writeFileSync(
        path.join(tmpRoot, "packages", "language-ux", "package.json"),
        JSON.stringify({ name: "@open-instinct/language-ux" }),
      );
      fs.writeFileSync(
        path.join(tmpRoot, "packages", "core", "package.json"),
        JSON.stringify({ name: "@open-instinct/core" }),
      );
      fs.writeFileSync(path.join(coreSrc, "secret.ts"), "export const x = 1;\n");
      fs.writeFileSync(
        path.join(langSrc, "bad.ts"),
        'import { x } from "../../core/src/secret.js";\nexport const y = x;\n',
      );

      const report = checkWorkspaceArchitecture(tmpRoot, ARCHITECTURE_RULES);
      expect(report.violations.length).toBeGreaterThanOrEqual(2);
      expect(report.violations.map((v) => v.ruleId)).toContain("no-cross-package-relative-imports");
      expect(report.violations.map((v) => v.ruleId)).toContain("no-foundation-to-core");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("ignores commented-out imports when extracting specifiers", () => {
    const specs = extractImportSpecifiers(`
      // import { bad } from "@open-instinct/payments";
      /* import { worse } from "@open-instinct/server"; */
      import type { LocalePack } from "@open-instinct/language-ux";
    `);
    expect(specs).toEqual(["@open-instinct/language-ux"]);
  });
});
