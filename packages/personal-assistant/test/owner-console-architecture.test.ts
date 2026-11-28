import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));
const ALLOWED_IMPORTS = [
  /^node:(?:crypto|fs|os|path)$/,
  /^@open-instinct\/(?:memory-evolve|owner-policy|skill-lab)$/,
];
const FORBIDDEN_IMPORTS = [
  /^(?:node:)?(?:http|https|http2|net|tls|dgram|dns|child_process|undici)(?:\/|$)/i,
  /^(?:axios|got|node-fetch|cross-fetch|ws|websocket|socket\.io-client)(?:\/|$)/i,
  /^(?:openai|@openai\/|@anthropic-ai\/sdk|@google\/(?:genai|generative-ai)|@aws-sdk\/|@azure\/openai|@mistralai\/|mistralai|@cohere-ai\/|cohere-ai|groq-sdk|@huggingface\/inference|@ai-sdk\/)/i,
];

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listSourceFiles(path) : entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  }).sort();
}

function importsIn(sourceText: string, filePath: string): string[] {
  const source = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node)) {
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isModuleRequire = ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "module" && node.expression.name.text === "require";
      if (isDynamicImport || isRequire || isModuleRequire) {
        const argument = node.arguments[0];
        specifiers.push(argument && ts.isStringLiteralLike(argument) ? argument.text : "<non-literal dynamic import>");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function isAllowlistedImport(specifier: string, sourceFile: string): boolean {
  if (specifier.startsWith("./")) {
    const resolved = relative(sourceRoot, resolve(dirname(sourceFile), specifier));
    return resolved !== ".." && !resolved.startsWith(`..${sep}`) && !isAbsolute(resolved);
  }
  return ALLOWED_IMPORTS.some(pattern => pattern.test(specifier));
}

describe("personal-assistant production import allowlist", () => {
  it("keeps every source module local-only: no network, child_process, or real-provider SDK imports", () => {
    const violations: string[] = [];
    for (const filePath of listSourceFiles(sourceRoot)) {
      const modulePath = relative(sourceRoot, filePath).replaceAll("\\", "/");
      for (const specifier of importsIn(readFileSync(filePath, "utf8"), filePath)) {
        if (FORBIDDEN_IMPORTS.some(pattern => pattern.test(specifier))) {
          violations.push(`${modulePath}: forbidden import ${specifier}`);
        } else if (!isAllowlistedImport(specifier, filePath)) {
          violations.push(`${modulePath}: import is not allowlisted: ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
