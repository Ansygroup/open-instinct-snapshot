// Copyright (c) the project owner
// Loopback-only HTTP helper for synthetic OHLCV fixtures; the server never binds a non-loopback host.

import { createServer, type Server } from "node:http";
import { getFinanceFixture } from "./fixtures.js";
import { FINANCE_FIXTURE_PROVENANCE, FINANCE_FIXTURE_UNIT } from "./types.js";
import type { OhlcvFixture } from "./types.js";

const LOOPBACK = "127.0.0.1";
const FIXTURE_ID = /^[a-z0-9-]{3,64}$/;
const MAX_RESPONSE_BYTES = 1_048_576;
const FIXTURE_FIELDS = new Set(["format", "id", "kind", "title", "purpose", "provenance", "unit", "timeBasis", "seriesId", "bars"]);
const BAR_FIELDS = new Set(["step", "open", "high", "low", "close", "volume"]);

export interface LoopbackMarketDataServer {
  readonly origin: string;
  close(): Promise<void>;
}

function sendJson(response: import("node:http").ServerResponse, status: number, body: unknown): void {
  const serialized = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(serialized),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "null",
  });
  response.end(serialized);
}

/** Starts an ephemeral server bound only to IPv4 loopback and serving the built-in fake OHLCV rows. */
export async function startLoopbackMarketDataServer(): Promise<LoopbackMarketDataServer> {
  const server: Server = createServer({ requestTimeout: 5_000, headersTimeout: 5_000, maxHeaderSize: 8_192 }, (request, response) => {
    if (request.socket.remoteAddress !== LOOPBACK && request.socket.remoteAddress !== `::ffff:${LOOPBACK}`) {
      sendJson(response, 403, { error: "loopback only" });
      return;
    }
    if (request.method !== "GET" || typeof request.url !== "string" || request.url.length > 256) {
      sendJson(response, 405, { error: "GET only" });
      return;
    }
    let url: URL;
    try { url = new URL(request.url, `http://${LOOPBACK}`); }
    catch { sendJson(response, 400, { error: "invalid path" }); return; }
    const match = /^\/v1\/fixtures\/([a-z0-9-]{3,64})$/.exec(url.pathname);
    if (!match || url.search || url.hash) { sendJson(response, 404, { error: "not found" }); return; }
    const fixture = getFinanceFixture(match[1]!);
    if (!fixture || fixture.kind !== "ohlcv") { sendJson(response, 404, { error: "unknown synthetic OHLCV fixture" }); return; }
    sendJson(response, 200, fixture);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string" || address.address !== LOOPBACK) {
    await new Promise<void>(resolve => server.close(() => resolve()));
    throw new Error("Market-data fixture server did not bind to IPv4 loopback");
  }
  let closed = false;
  return Object.freeze({
    origin: `http://${LOOPBACK}:${address.port}`,
    close: async () => {
      if (closed) return;
      closed = true;
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  });
}

function validateOrigin(origin: string): URL {
  if (typeof origin !== "string") throw new TypeError("Loopback origin must be a string");
  let parsed: URL;
  try { parsed = new URL(origin); } catch { throw new TypeError("Invalid loopback origin"); }
  if (parsed.protocol !== "http:" || parsed.hostname !== LOOPBACK || parsed.port === "" || parsed.origin !== origin ||
      parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash ||
      !Number.isSafeInteger(Number(parsed.port)) || Number(parsed.port) < 1 || Number(parsed.port) > 65_535) {
    throw new TypeError("Expected an exact http://127.0.0.1:<port> loopback origin");
  }
  return parsed;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null && (!/^(0|[1-9][0-9]*)$/.test(declaredLength) ||
      !Number.isSafeInteger(Number(declaredLength)) || Number(declaredLength) > MAX_RESPONSE_BYTES)) {
    throw new RangeError("Loopback response exceeds the 1 MiB fixture limit");
  }
  if (!response.body) throw new TypeError("Loopback response must contain a JSON body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new RangeError("Loopback response exceeds the 1 MiB fixture limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new TypeError("Loopback response must be UTF-8 JSON"); }
  try { return JSON.parse(text); }
  catch { throw new TypeError("Loopback response must be valid JSON"); }
}

function validateResponse(value: unknown, expectedId: string): OhlcvFixture {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid loopback fixture response");
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !FIXTURE_FIELDS.has(key)) || row.format !== "oi-finance-fixture-v1" || row.kind !== "ohlcv" || row.id !== expectedId ||
      row.provenance !== FINANCE_FIXTURE_PROVENANCE || row.unit !== FINANCE_FIXTURE_UNIT || row.timeBasis !== "relative-step" ||
      (row.seriesId !== "SIM-ALPHA" && row.seriesId !== "SIM-BETA") || !Array.isArray(row.bars) || row.bars.length < 2 || row.bars.length > 1_000_000 ||
      typeof row.title !== "string" || row.title.length < 1 || row.title.length > 200 ||
      typeof row.purpose !== "string" || row.purpose.length < 1 || row.purpose.length > 2_000) {
    throw new TypeError("Invalid loopback fixture response");
  }
  let previous = -1;
  const bars = row.bars as unknown[];
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (!bar || typeof bar !== "object" || Array.isArray(bar)) throw new TypeError("Invalid loopback fixture bar");
    const item = bar as Record<string, unknown>;
    if (Object.keys(item).some(key => !BAR_FIELDS.has(key)) || !Number.isSafeInteger(item.step) || Number(item.step) < 0 || Number(item.step) <= previous ||
        ![item.open, item.high, item.low, item.close, item.volume].every(part => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 1e12) ||
        Number(item.open) <= 0 || Number(item.close) <= 0 || Number(item.low) <= 0 || Number(item.volume) < 0 ||
        Number(item.high) < Math.max(Number(item.open), Number(item.close), Number(item.low)) ||
        Number(item.low) > Math.min(Number(item.open), Number(item.close), Number(item.high))) throw new TypeError("Invalid loopback fixture bar");
    previous = Number(item.step);
  }
  return Object.freeze({ ...(row as unknown as OhlcvFixture), bars: Object.freeze(bars.map(bar => Object.freeze({ ...(bar as OhlcvFixture["bars"][number]) }))) });
}

/**
 * Read one local fixture through an exact IPv4 loopback origin. Redirects, credentials, hostnames,
 * HTTPS, alternate IPs, query strings and missing ports are refused before a request is sent.
 */
export async function readLoopbackMarketData(
  origin: string,
  fixtureId: string,
  request: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<OhlcvFixture> {
  validateOrigin(origin);
  if (typeof fixtureId !== "string" || !FIXTURE_ID.test(fixtureId)) throw new TypeError("Invalid fixture ID");
  if (typeof request !== "function") throw new TypeError("A fetch-compatible loopback transport is required");
  const url = `${origin}/v1/fixtures/${encodeURIComponent(fixtureId)}`;
  const response = await request(url, { method: "GET", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Loopback market-data request failed (${response.status})`);
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) throw new TypeError("Loopback response must be JSON");
  return validateResponse(await readBoundedJson(response), fixtureId);
}
