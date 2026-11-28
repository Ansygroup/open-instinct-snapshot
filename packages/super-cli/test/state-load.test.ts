import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { PLACEHOLDER_BEARER } from "@open-instinct/api-mcp";
import { JsonlOutcomeJournal, OutcomeLedger } from "@open-instinct/outcome-ledger";
import { startFixtureServer } from "../src/index.js";

const servers: ReturnType<typeof startFixtureServer>[] = [];
const directories: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "super-state-load-")); directories.push(directory);
  const server = startFixtureServer({ directory, port: 0, env: {} }); servers.push(server);
  return { directory, server };
}

it("uses one held journal lease as the only cross-process writer lock", async () => {
  const { directory, server } = fixture();
  await once(server, "listening");
  expect(existsSync(join(directory, ".journal-writer"))).toBe(true);
  expect(existsSync(join(directory, ".writer-lock"))).toBe(false);
  expect(() => startFixtureServer({ directory, port: 0, env: {} })).toThrow(/Journal writer lock is held/);
});

it("replays the journal once when opening writable fixture state", async () => {
  const replay = vi.spyOn(JsonlOutcomeJournal.prototype, "replay");
  const { server } = fixture();
  await once(server, "listening");
  expect(replay).toHaveBeenCalledTimes(1);
});

it("does not rescan the full audit history on unchanged console snapshots", async () => {
  const { server } = fixture();
  await once(server, "listening");
  const auditRecords = vi.spyOn(OutcomeLedger.prototype, "auditRecords").mockClear();
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected loopback server address");
  const url = `http://127.0.0.1:${address.port}/console/state`;
  const headers = { authorization: `Bearer ${PLACEHOLDER_BEARER}` };
  expect((await fetch(url, { headers })).status).toBe(200);
  expect((await fetch(url, { headers })).status).toBe(200);
  expect(auditRecords).toHaveBeenCalledTimes(1);
});
