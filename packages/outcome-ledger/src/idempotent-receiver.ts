// Copyright (c) the project owner
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { OutcomeLedger } from "./ledger.js";
import type { WakeEffectRecord } from "./wake-effects.js";

const maxBytes = 32 * 1024;
const keyPattern = /^[a-zA-Z0-9._:-]{1,160}$/;
const authorizationDigest = (header: string) => createHash("sha256").update(header).digest();
function bearerHeader(token: string) {
  if (typeof token !== "string" || !/^[!-~]{16,512}$/.test(token)) throw new Error("Configure an explicit effect receiver bearer");
  return `Bearer ${token}`;
}
const auditKind = "idempotency.receipt.v1";
type Json = null | boolean | number | string | Json[] | { [name: string]: Json };
function canonical(input: unknown, depth = 0): Json {
  if (depth > 24) throw new Error("Effect exceeds nesting limit");
  if (input === null || typeof input === "string" || typeof input === "boolean" || (typeof input === "number" && Number.isFinite(input))) return input;
  if (Array.isArray(input)) return input.map(value => canonical(value, depth + 1));
  if (typeof input === "object" && input && [Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    return Object.fromEntries(Object.entries(input).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, value]) => [name, canonical(value, depth + 1)]));
  }
  throw new Error("Effect must be JSON data");
}
function encode(input: unknown) {
  const body = JSON.stringify(canonical(input));
  if (Buffer.byteLength(body) > maxBytes) throw new Error("Effect body too large");
  return body;
}
const hash = (body: string) => createHash("sha256").update(body).digest("hex");
export class EffectKeyConflict extends Error { constructor() { super("Idempotency key already binds a different effect"); } }
export interface ReceiverReceipt { readonly key: string; readonly digest: string; readonly replayed: boolean }

/** Single-writer reference: the durable journal record is the effect and deduplication receipt in one commit. */
export class JournalEffectReceiver {
  readonly #receipts = new Map<string, string>();
  constructor(private readonly ledger: OutcomeLedger, private readonly now: () => number = Date.now) {
    for (const entry of ledger.auditRecords()) {
      if (!("kind" in entry) || entry.kind !== auditKind) continue;
      const { key, digest, payload } = entry.details;
      if (typeof key !== "string" || !keyPattern.test(key) || digest !== hash(encode(payload)) || this.#receipts.has(key)) throw new Error("Invalid effect receipt replay");
      this.#receipts.set(key, digest as string);
    }
  }
  accept(key: string, payload: unknown): ReceiverReceipt {
    if (typeof key !== "string" || !keyPattern.test(key)) throw new Error("Invalid idempotency key");
    const body = encode(payload), digest = hash(body), previous = this.#receipts.get(key);
    if (previous && previous !== digest) throw new EffectKeyConflict();
    if (!previous) {
      this.ledger.recordAudit({ kind: auditKind, atMs: this.now(), actor: "effect-receiver", details: { key, digest, payload: JSON.parse(body) } });
      this.#receipts.set(key, digest);
    }
    return { key, digest, replayed: Boolean(previous) };
  }
}
async function receive(req: IncomingMessage): Promise<unknown> {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const next of req) {
    const chunk = Buffer.from(next);
    bytes += chunk.length;
    if (bytes > maxBytes) throw new Error("Effect exceeds byte limit");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
/** Deliberately loopback-only test/reference adapter, not a hosted endpoint. */
export function listenEffectReceiver(receiver: JournalEffectReceiver, port: number, options: { bearer: string; before?: () => boolean; after?: (receipt: ReceiverReceipt) => boolean }) {
  const expected = authorizationDigest(bearerHeader(options?.bearer));
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, async (req, res) => {
    if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== `127.0.0.1:${req.socket.localPort}` || req.headers.origin !== undefined) { res.writeHead(403).end(); return; }
    if (req.method !== "POST" || req.url !== "/effects") { res.writeHead(404).end(); return; }
    if (!timingSafeEqual(expected, authorizationDigest(req.headers.authorization ?? ""))) {
      res.writeHead(401, { connection: "close", "cache-control": "no-store" }).end(); return;
    }
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !keyPattern.test(key)) { res.writeHead(400).end(); return; }
    let payload: unknown;
    try { payload = await receive(req); } catch { res.writeHead(400).end(); return; }
    if (options.before?.()) { res.writeHead(503).end(); return; }
    try {
      const receipt = receiver.accept(key, payload);
      if (options.after?.(receipt)) { res.destroy(); return; }
      res.writeHead(receipt.replayed ? 200 : 201, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(receipt));
    } catch (error) { res.writeHead(error instanceof EffectKeyConflict ? 409 : 503).end(); }
  });
  return server.listen(port, "127.0.0.1");
}
export interface RetryClock { sleep(ms: number, signal: AbortSignal): Promise<void> }
export function loopbackEffectClient(origin: string, options: { bearer: string; clock: RetryClock; random?: () => number; retries?: number; initialDelayMs?: number; timeoutMs?: number }) {
  const url = new URL(origin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port || url.origin !== origin) throw new Error("Expected an exact loopback origin with a port");
  const authorization = bearerHeader(options.bearer);
  const retries = options.retries ?? 2, base = options.initialDelayMs ?? 20, timeout = options.timeoutMs ?? 2000;
  if (!Number.isInteger(retries) || retries < 0 || retries > 5 || !Number.isInteger(base) || base < 1 || base > 1000 || !Number.isInteger(timeout) || timeout < 1 || timeout > 30_000) throw new Error("Invalid effect retry limits");
  const random = options.random ?? Math.random;
  async function send(key: string, payload: unknown, signal: AbortSignal = new AbortController().signal): Promise<ReceiverReceipt> {
    if (!keyPattern.test(key)) throw new Error("Invalid idempotency key");
    const body = encode(payload), expected = hash(body);
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      try {
        const response = await fetch(`${origin}/effects`, { method: "POST", headers: { authorization, "content-type": "application/json", "idempotency-key": key },
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]), body, redirect: "error" });
        if (response.status === 409) { await response.body?.cancel(); throw new EffectKeyConflict(); }
        if (response.status === 200 || response.status === 201) {
          const receipt = await response.json() as ReceiverReceipt;
          if (receipt.key !== key || receipt.digest !== expected || receipt.replayed !== (response.status === 200)) throw new PermanentEffectError("Invalid effect receipt");
          return receipt;
        }
        await response.body?.cancel();
        if (![429, 502, 503, 504].includes(response.status)) throw new PermanentEffectError(`Effect receiver status ${response.status}`);
        throw new Error("Temporary effect receiver failure");
      } catch (error) {
        if (error instanceof EffectKeyConflict || error instanceof PermanentEffectError || attempt >= retries) throw error;
        signal.throwIfAborted();
        const jitter = random();
        if (!Number.isFinite(jitter) || jitter < 0 || jitter >= 1) throw new Error("Invalid jitter fraction");
        await options.clock.sleep(Math.floor(base * 2 ** attempt * (0.5 + jitter)), signal);
      }
    }
  }
  return { send, async applyOnce(effect: WakeEffectRecord): Promise<void> { await send(effect.key, { kind: effect.kind, payload: effect.payload }); } };
}
class PermanentEffectError extends Error {}
