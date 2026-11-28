#!/usr/bin/env node
// Copyright (c) the project owner
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const outputDir = path.join(root, "exports");

function git(args, options = {}) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", ...options });
  if (result.error) throw new Error(`git ${args[0]} failed to start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed (${result.status ?? result.signal}): ${(result.stderr ?? "").trim()}`);
  return (result.stdout ?? "").trim();
}

const currentBranch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
if (!/^super\/round-[A-Za-z0-9-]+$/.test(currentBranch)) throw new Error(`Refusing export from unexpected branch '${currentBranch}'`);
const dirty = git(["status", "--porcelain", "--untracked-files=all"]);
if (dirty) throw new Error("Export requires a clean working tree; commit or remove the listed changes first.");

const baseRef = process.env.OI_EXPORT_BASE_REF ?? "main";
if (!baseRef.trim() || baseRef.startsWith("refs/remotes/") || baseRef.includes("..")) throw new Error("Export base must be a local branch or commit, never a remote ref");
const symbolicBase = git(["rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", baseRef]);
if (symbolicBase.startsWith("refs/remotes/")) throw new Error("Export base must be a local branch or commit, never a remote-tracking ref");
const baseCommit = git(["rev-parse", "--verify", "--end-of-options", `${baseRef}^{commit}`]);
const refs = git(["for-each-ref", "--format=%(refname)", "refs/heads/super/round-*"])
  .split(/\r?\n/).filter(Boolean);
const currentRef = `refs/heads/${currentBranch}`;
if (!refs.includes(currentRef)) refs.push(currentRef);
refs.sort();
for (const ref of refs) {
  const check = spawnSync("git", ["merge-base", "--is-ancestor", baseCommit, ref], { cwd: root, stdio: "ignore" });
  if (check.status !== 0) throw new Error(`Export base ${baseCommit.slice(0, 12)} is not an ancestor of ${ref}`);
}

mkdirSync(outputDir, { recursive: true });
const round = currentBranch.slice("super/".length);
const bundlePath = path.join(outputDir, "open-instinct-super-rounds.bundle");
const archivePath = path.join(outputDir, `open-instinct-super-${round}.tar.gz`);
const checksumPath = path.join(outputDir, "CHECKSUMS.txt");
rmSync(bundlePath, { force: true });
rmSync(archivePath, { force: true });

const bundleArgs = ["bundle", "create", bundlePath, ...refs, `^${baseCommit}`];
git(bundleArgs);
const bundleVerification = git(["bundle", "verify", bundlePath]);
git(["archive", "--format=tar.gz", "--prefix=open-instinct/", `--output=${archivePath}`, currentRef]);
const files = [bundlePath, archivePath];
const checksumLines = files.map((file) => `${createHash("sha256").update(readFileSync(file)).digest("hex")}  ${path.basename(file)}`);
writeFileSync(checksumPath, `${checksumLines.join("\n")}\n`, { mode: 0o600 });
const recordedChecksums = readFileSync(checksumPath, "utf8").trimEnd().split(/\r?\n/);
const checksumsMatch = recordedChecksums.length === files.length && recordedChecksums.every((line, index) => {
  const expected = checksumLines[index];
  return line === expected && createHash("sha256").update(readFileSync(files[index])).digest("hex") === line.slice(0, 64);
});
if (!checksumsMatch) throw new Error("Checksum verification failed after export creation");

console.log(`Local export generated; no remote or push was used.`);
console.log(`Branch: ${currentBranch}`);
console.log(`Included local round refs: ${refs.map((ref) => ref.replace("refs/heads/", "")).join(", ")}`);
console.log(`Base prerequisite: ${baseCommit} (${baseRef})`);
console.log(`Bundle: ${path.relative(root, bundlePath)}`);
console.log(`Source archive: ${path.relative(root, archivePath)}`);
console.log(`Checksums: ${path.relative(root, checksumPath)}`);
console.log(bundleVerification.split("\n").slice(0, 3).join("\n"));
console.log("SHA-256 checksums verified.");
