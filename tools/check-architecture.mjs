#!/usr/bin/env node
// Copyright (c) the project owner

/**
 * Zero-dependency workspace architecture & package boundary verifier.
 * Inspired by declarative boundary checking in dependency-cruiser (https://github.com/sverweij/dependency-cruiser, MIT).
 *
 * Scans both `packages/<pkg>/package.json` and `packages/<pkg>/src/**` imports against
 * `ARCHITECTURE_RULES` (defined purely as data) and exits non-zero on any violation.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LAYER_GROUPS = Object.freeze({
  foundation: [
    "language-ux",
    "arabic-ux",
    "memory-evolve",
    "agent-orchestra",
    "tool-runtime",
    "audit-redaction",
    "perf",
    "eval-harness",
    "voice-telephony",
    "owner-policy",
    "outcome-ledger",
    "regret-model",
    "skill-lab",
    "plugin-skills",
    "finance-fixtures",
  ],
  kernel: ["core"],
  channels: ["inkbox", "whatsapp", "atomicmail"],
  adapters: [
    "http-adapters",
    "inkbox",
    "whatsapp",
    "atomicmail",
    "network",
    "payments",
    "computer",
    "apps",
    "ample",
    "context",
    "keenable",
  ],
  shells: ["server", "gateway", "cli", "api-mcp", "web-console", "super-cli"],
});

const ALL_NON_LEAF_FOR_LANGUAGE = [
  ...LAYER_GROUPS.foundation.filter((p) => p !== "language-ux"),
  ...LAYER_GROUPS.kernel,
  ...LAYER_GROUPS.adapters,
  ...LAYER_GROUPS.shells,
];

const ALL_NON_LEAF_FOR_MEMORY = [
  ...LAYER_GROUPS.foundation.filter((p) => p !== "memory-evolve"),
  ...LAYER_GROUPS.kernel,
  ...LAYER_GROUPS.adapters,
  ...LAYER_GROUPS.shells,
];

/**
 * Declarative forbidden-dependency rules (`from` short package names -> `forbidden` short package names).
 */
export const ARCHITECTURE_RULES = Object.freeze([
  {
    id: "no-foundation-to-core",
    description: "Layer 0 foundation packages (including audit-redaction) must never import core.",
    from: LAYER_GROUPS.foundation,
    forbidden: LAYER_GROUPS.kernel,
  },
  {
    id: "no-foundation-to-adapters-or-shells",
    description: "Layer 0 foundation packages must never import channel/capability adapters or app shells.",
    from: LAYER_GROUPS.foundation,
    forbidden: [...LAYER_GROUPS.adapters, ...LAYER_GROUPS.shells],
  },
  {
    id: "no-tool-runtime-to-channels-or-payments",
    description: "tool-runtime must never import channels (inkbox, whatsapp, atomicmail), network, or payments.",
    from: ["tool-runtime"],
    forbidden: [...LAYER_GROUPS.channels, "payments", "network"],
  },
  {
    id: "no-language-ux-internal-deps",
    description: "language-ux must remain a pure zero-workspace-dependency leaf package.",
    from: ["language-ux"],
    forbidden: ALL_NON_LEAF_FOR_LANGUAGE,
  },
  {
    id: "no-memory-evolve-internal-deps",
    description: "memory-evolve must remain a pure zero-workspace-dependency leaf package.",
    from: ["memory-evolve"],
    forbidden: ALL_NON_LEAF_FOR_MEMORY,
  },
  {
    id: "no-audit-redaction-internal-deps",
    description: "audit-redaction must remain a pure zero-workspace-dependency leaf package.",
    from: ["audit-redaction"],
    forbidden: [
      ...LAYER_GROUPS.foundation.filter((pkg) => pkg !== "audit-redaction"),
      ...LAYER_GROUPS.kernel,
      ...LAYER_GROUPS.adapters,
      ...LAYER_GROUPS.shells,
    ],
  },
  {
    id: "no-core-to-adapters-or-shells",
    description: "core must never import concrete channel/capability adapters or delivery shells.",
    from: ["core"],
    forbidden: [...LAYER_GROUPS.adapters, ...LAYER_GROUPS.shells],
  },
  {
    id: "no-adapters-to-shells",
    description: "Layer 2 adapters must never import Layer 3 shells (server, gateway, cli).",
    from: LAYER_GROUPS.adapters,
    forbidden: LAYER_GROUPS.shells,
  },
  {
    id: "no-channels-to-payments",
    description: "Channel transports (inkbox, whatsapp, atomicmail) must never import payments directly.",
    from: LAYER_GROUPS.channels,
    forbidden: ["payments"],
  },
]);

const IMPORT_SPECIFIER_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^"']*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function walkSourceFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      results.push(...walkSourceFiles(full));
    } else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

export function extractImportSpecifiers(sourceText) {
  const cleaned = stripComments(sourceText);
  const specs = [];
  let match;
  IMPORT_SPECIFIER_RE.lastIndex = 0;
  while ((match = IMPORT_SPECIFIER_RE.exec(cleaned)) !== null) {
    const spec = match[1] ?? match[2];
    if (spec) specs.push(spec);
  }
  return specs;
}

/**
 * Evaluate declarative `rules` against an explicit list of dependency edges:
 * `{ fromPkg, toPkg, location, viaRelativeBypass? }`.
 */
export function evaluateEdgesAgainstRules(edges, rules = ARCHITECTURE_RULES) {
  const violations = [];

  for (const edge of edges) {
    if (edge.viaRelativeBypass) {
      violations.push({
        ruleId: "no-cross-package-relative-imports",
        fromPkg: edge.fromPkg,
        toPkg: edge.toPkg,
        location: edge.location,
        message: `Package '${edge.fromPkg}' imports '${edge.toPkg}' via relative path (${edge.rawSpecifier}) instead of '@open-instinct/${edge.toPkg}'.`,
      });
    }

    for (const rule of rules) {
      if (rule.from.includes(edge.fromPkg) && rule.forbidden.includes(edge.toPkg)) {
        violations.push({
          ruleId: rule.id,
          fromPkg: edge.fromPkg,
          toPkg: edge.toPkg,
          location: edge.location,
          message: `[${rule.id}] Forbidden import '${edge.fromPkg}' -> '@open-instinct/${edge.toPkg}' at ${edge.location}. ${rule.description}`,
        });
      }
    }
  }

  return violations;
}

/**
 * Scan workspace packages (`packages/*`) — or only `onlyPackages` when provided for fast scoped runs —
 * and return `{ packageCount, scannedFiles, edges, violations }`.
 */
export function checkWorkspaceArchitecture(workspaceRoot, rules = ARCHITECTURE_RULES, opts = {}) {
  const packagesDir = path.join(workspaceRoot, "packages");
  const allPkgDirs = fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  const filterSet =
    Array.isArray(opts.onlyPackages) && opts.onlyPackages.length > 0
      ? new Set(opts.onlyPackages)
      : undefined;
  const pkgDirs = filterSet ? allPkgDirs.filter((p) => filterSet.has(p)) : allPkgDirs;

  const edges = [];
  let scannedFiles = 0;

  for (const shortPkg of pkgDirs) {
    const pkgRoot = path.join(packagesDir, shortPkg);
    const pkgJsonPath = path.join(pkgRoot, "package.json");
    if (fs.existsSync(pkgJsonPath)) {
      const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
      const allDeps = {
        ...(pkgJson.dependencies ?? {}),
        ...(pkgJson.devDependencies ?? {}),
        ...(pkgJson.peerDependencies ?? {}),
      };
      for (const depName of Object.keys(allDeps)) {
        if (depName.startsWith("@open-instinct/")) {
          const targetShort = depName.slice("@open-instinct/".length);
          edges.push({
            fromPkg: shortPkg,
            toPkg: targetShort,
            location: `packages/${shortPkg}/package.json`,
          });
        }
      }
    }

    const srcDir = path.join(pkgRoot, "src");
    const files = walkSourceFiles(srcDir);
    for (const filePath of files) {
      scannedFiles += 1;
      const content = fs.readFileSync(filePath, "utf8");
      const relLocation = path.relative(workspaceRoot, filePath);
      const specifiers = extractImportSpecifiers(content);

      for (const spec of specifiers) {
        if (spec.startsWith("@open-instinct/")) {
          const rest = spec.slice("@open-instinct/".length);
          const targetShort = rest.split("/")[0];
          edges.push({
            fromPkg: shortPkg,
            toPkg: targetShort,
            location: relLocation,
            rawSpecifier: spec,
          });
        } else if (spec.startsWith(".")) {
          const resolved = path.resolve(path.dirname(filePath), spec);
          if (!resolved.startsWith(pkgRoot + path.sep) && resolved !== pkgRoot) {
            // Check if it points into another workspace package
            const relToPackages = path.relative(packagesDir, resolved);
            const otherPkg = relToPackages.split(path.sep)[0];
            if (otherPkg && otherPkg !== ".." && allPkgDirs.includes(otherPkg)) {
              edges.push({
                fromPkg: shortPkg,
                toPkg: otherPkg,
                location: relLocation,
                rawSpecifier: spec,
                viaRelativeBypass: true,
              });
            }
          }
        }
      }
    }
  }

  const violations = evaluateEdgesAgainstRules(edges, rules);
  return {
    packageCount: pkgDirs.length,
    scannedFiles,
    edges,
    violations,
  };
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const pkgFlagIdx = process.argv.indexOf("--packages");
  const onlyPackages =
    pkgFlagIdx !== -1 && process.argv[pkgFlagIdx + 1]
      ? process.argv[pkgFlagIdx + 1].split(",").map((s) => s.trim()).filter(Boolean)
      : undefined;
  const report = checkWorkspaceArchitecture(root, ARCHITECTURE_RULES, { onlyPackages });
  if (report.violations.length > 0) {
    console.error(`Architecture check FAILED with ${report.violations.length} violation(s):`);
    for (const v of report.violations) {
      console.error(`  - ${v.message}`);
    }
    process.exit(1);
  }
  console.log(
    `Architecture check PASSED: ${report.packageCount} packages, ${report.scannedFiles} source files, ${report.edges.length} workspace edges verified against ${ARCHITECTURE_RULES.length} boundary rules.`,
  );
}
