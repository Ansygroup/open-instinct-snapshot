import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMMAND_NAMES } from "../src/cli.js";
import { run, tmpDir } from "./helpers.js";

function writeProject(root: string, nodePin = process.versions.node): void {
  fs.writeFileSync(path.join(root, ".nvmrc"), `${nodePin}\n`);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "doctor-fixture", packageManager: "pnpm@10.6.1" }));
}

describe("doctor", () => {
  it("is registered in command and grouped help", async () => {
    expect(COMMAND_NAMES).toContain("doctor");
    const help = await run(["doctor", "--help"]);
    expect(help.code, help.err).toBe(0);
    expect(help.out).toContain("Check Node/.nvmrc, pnpm");
  });

  it("reports Node, pinned pnpm, writable data dir, and a new empty memory store", async () => {
    const project = tmpDir();
    const dataDir = path.join(project, "state");
    writeProject(project);
    const result = await run(["doctor"], { INSTINCT_DATA_DIR: dataDir }, {
      cwd: project,
      doctorPnpmVersion: () => "10.6.1",
    });

    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(`Node / .nvmrc: running ${process.version}; .nvmrc pins v${process.versions.node} (match)`);
    expect(result.out).toContain("pnpm: reported 10.6.1; project package.json pins 10.6.1 (match)");
    expect(result.out).toContain(`Data directory: ${dataDir} is writable; temporary probe removed`);
    expect(result.out).toContain("no memory directory or memory files found yet");
    expect(fs.existsSync(dataDir)).toBe(true);
    expect(fs.readdirSync(dataDir).some(name => name.startsWith(".doctor-write-probe-"))).toBe(false);
  });

  it("warns on runtime or pnpm version mismatches without hiding the expected versions", async () => {
    const project = tmpDir();
    writeProject(project, "0.0.0");
    const result = await run(["doctor"], { INSTINCT_DATA_DIR: path.join(project, "state") }, {
      cwd: project,
      doctorPnpmVersion: () => "99.0.0",
    });
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain(`WARN Node / .nvmrc: running ${process.version}; .nvmrc pins v0.0.0 (mismatch)`);
    expect(result.out).toContain("WARN pnpm: reported 99.0.0; project package.json pins 10.6.1 (mismatch)");
  });

  it("checks durable and journal memory files as strict UTF-8 and reports damaged files", async () => {
    const project = tmpDir();
    const dataDir = path.join(project, "state");
    writeProject(project);
    fs.mkdirSync(path.join(dataDir, "memory", "journal"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "memory", "MEMORY.md"), "# Memory\n\nA synthetic preference.\n", "utf8");
    fs.writeFileSync(path.join(dataDir, "memory", "journal", "2026-11-27.md"), "# 2026-11-27\n\n- 09:00 Synthetic note.\n", "utf8");

    const env = { INSTINCT_DATA_DIR: dataDir };
    const extra = { cwd: project, doctorPnpmVersion: () => "10.6.1" };
    const valid = await run(["doctor"], env, extra);
    expect(valid.code, valid.err).toBe(0);
    expect(valid.out).toContain("PASS Memory files: 2 memory file(s) are readable UTF-8 text");

    fs.writeFileSync(path.join(dataDir, "memory", "MEMORY.md"), Buffer.from([0xff, 0xfe]));
    const damaged = await run(["doctor"], env, extra);
    expect(damaged.code).toBe(1);
    expect(damaged.out).toContain("FAIL Memory files: 1/2 file(s) need attention: memory/MEMORY.md could not be verified (invalid UTF-8)");
  });

  it("returns a failing status for a non-writable data path and rejects extra arguments", async () => {
    const project = tmpDir();
    writeProject(project);
    const dataPath = path.join(project, "not-a-directory");
    fs.writeFileSync(dataPath, "occupied");
    const result = await run(["doctor"], { INSTINCT_DATA_DIR: dataPath }, {
      cwd: project,
      doctorPnpmVersion: () => "10.6.1",
    });
    expect(result.code).toBe(1);
    expect(result.out).toContain("FAIL Data directory:");

    const usage = await run(["doctor", "--bogus"], { INSTINCT_DATA_DIR: path.join(project, "other") }, {
      cwd: project,
      doctorPnpmVersion: () => "10.6.1",
    });
    expect(usage.code).toBe(2);
    expect(usage.err).toContain("doctor takes no arguments");
  });
});
