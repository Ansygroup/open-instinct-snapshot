// Copyright (c) the project owner
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest, type RequestOptions as HttpsRequestOptions } from "node:https";
import { Readable } from "node:stream";
import type { ModelPort, ModelTurnRequest, ModelTurnResponse } from "@open-instinct/agent-orchestra";
import type { SttPort, TtsPort, TelephonyPort } from "@open-instinct/voice-telephony";

type Env = Readonly<Record<string, string | undefined>>;
const MAX_RESPONSE = 4 * 1024 * 1024;

/** Injectable resolver/transport seam. Production pins the checked DNS address in the TLS connection. */
export interface AdapterEgressPort {
  resolve(hostname: string): Promise<readonly string[]>;
  request(url: URL, init: RequestInit, pinnedAddress?: string): Promise<Response>;
}

function requestPinnedHttps(url: URL, init: RequestInit, address: string): Promise<Response> {
  if (url.protocol !== "https:") return Promise.reject(new Error("Pinned adapter transport requires HTTPS"));
  if (init.body !== undefined && init.body !== null && typeof init.body !== "string") {
    return Promise.reject(new TypeError("Pinned adapter transport accepts string request bodies only"));
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const lookup: NonNullable<HttpsRequestOptions["lookup"]> = (_host, options, callback) => {
    const family = isIP(address);
    if (!family) { callback(new Error("Invalid pinned egress address"), "", 0); return; }
    if (options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
  return new Promise((resolve, reject) => {
    const options: HttpsRequestOptions = {
      method: init.method ?? "GET",
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      signal: init.signal ?? undefined,
      lookup,
      ...(isIP(hostname) ? {} : { servername: hostname }),
    };
    const request = httpsRequest(url, options, response => {
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (typeof value === "string") headers.set(name, value);
          else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
        }
        const status = response.statusCode ?? 502;
        const body = status === 204 || status === 304 ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>;
        resolve(new Response(body, { status, statusText: response.statusMessage, headers }));
      } catch (error) { response.destroy(); reject(error); }
    });
    request.once("error", reject);
    request.end(typeof init.body === "string" ? init.body : undefined);
  });
}

const defaultEgressPort: AdapterEgressPort = {
  async resolve(hostname) {
    return (await dnsLookup(hostname, { all: true, verbatim: true })).map(record => record.address);
  },
  request(url, init, pinnedAddress) {
    if (url.protocol === "http:" && url.hostname === "127.0.0.1") return fetch(url, init);
    if (!pinnedAddress) return Promise.reject(new Error("No pinned public address for adapter request"));
    return requestPinnedHttps(url, init, pinnedAddress);
  },
};

const NON_PUBLIC_IPV4_CIDRS: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 16], ["192.2.0.0", 16],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.0.0", 16],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
function ipv4Number(address: string): number {
  return address.split(".").reduce((value, octet) => value * 256 + Number(octet), 0);
}
const NON_PUBLIC_IPV4_BLOCKS = NON_PUBLIC_IPV4_CIDRS.map(([network, prefix]) => {
  const blockSize = 2 ** (32 - prefix);
  return { blockSize, block: Math.floor(ipv4Number(network) / blockSize) };
});

/** Expand a validated IPv6 literal to exactly eight 16-bit segments. */
function ipv6Segments(address: string): number[] | undefined {
  if (isIP(address) !== 6) return undefined;
  let normalized = address.toLowerCase();
  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    if (lastColon < 0) return undefined;
    const ipv4 = normalized.slice(lastColon + 1);
    if (isIP(ipv4) !== 4) return undefined;
    const octets = ipv4.split(".").map(Number);
    const high = octets[0]! * 256 + octets[1]!;
    const low = octets[2]! * 256 + octets[3]!;
    normalized = `${normalized.slice(0, lastColon + 1)}${high.toString(16)}:${low.toString(16)}`;
  }

  const compression = normalized.indexOf("::");
  if (compression >= 0 && normalized.indexOf("::", compression + 2) >= 0) return undefined;
  let groups: string[];
  if (compression < 0) {
    groups = normalized.split(":");
    if (groups.length !== 8) return undefined;
  } else {
    const leftText = normalized.slice(0, compression);
    const rightText = normalized.slice(compression + 2);
    const left = leftText ? leftText.split(":") : [];
    const right = rightText ? rightText.split(":") : [];
    const zeroGroups = 8 - left.length - right.length;
    if (zeroGroups < 1) return undefined;
    groups = [...left, ...Array<string>(zeroGroups).fill("0"), ...right];
  }
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return undefined;
  return groups.map(group => Number.parseInt(group, 16));
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4Number(address);
    return !NON_PUBLIC_IPV4_BLOCKS.some(({ blockSize, block }) =>
      Math.floor(value / blockSize) === block);
  }
  if (family === 6) {
    const segments = ipv6Segments(address);
    if (!segments) return false;
    const first = segments[0]!;
    const second = segments[1]!;
    return first >= 0x2000 && first <= 0x3fff &&
      !((first === 0x2001 && (second <= 0x01ff || second === 0x0db8)) ||
        first === 0x2002 || (first === 0x3fff && second <= 0x0fff));
  }
  return false;
}

async function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try { return await Promise.race([promise, aborted]); }
  finally { signal.removeEventListener("abort", onAbort); }
}
async function pinnedAddress(endpoint: URL, egress: AdapterEgressPort, signal: AbortSignal): Promise<string | undefined> {
  if (endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1") return undefined;
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname) ? Promise.resolve([hostname]) : egress.resolve(hostname);
  const resolved = await abortable(addresses, signal);
  if (!resolved.length || resolved.some(address => !isPublicAddress(address))) {
    throw new Error("Adapter DNS resolved outside the public egress policy");
  }
  return resolved[0]!;
}

function number(env: Env, name: string, fallback: number, max: number, integer = false) {
  const raw = env[name];
  const n = raw === undefined ? fallback : Number(raw);
  if (raw?.trim() === "" || !Number.isFinite(n) || n < 0 || n > max || (integer && !Number.isInteger(n))) throw new Error(`Invalid ${name}`);
  return n;
}
function assertEgressAllowlisted(env: Env, endpoint: URL) {
  const raw = env.OI_EGRESS_ALLOWLIST;
  if (!raw) throw new Error("Missing OI_EGRESS_ALLOWLIST for remote adapter origin");
  const entries = raw.split(",").map(item => item.trim());
  if (!entries.length || entries.some(item => !item)) throw new Error("Invalid OI_EGRESS_ALLOWLIST");
  const origins = new Set<string>();
  for (const item of entries) {
    let url: URL;
    try { url = new URL(item); } catch { throw new Error("Invalid OI_EGRESS_ALLOWLIST"); }
    if (url.protocol !== "https:" || url.origin !== item || url.username || url.password || url.search || url.hash) {
      throw new Error("Invalid OI_EGRESS_ALLOWLIST: entries must be exact HTTPS origins");
    }
    origins.add(url.origin);
  }
  if (!origins.has(endpoint.origin)) throw new Error("Remote adapter origin is not in OI_EGRESS_ALLOWLIST");
}
function configured(env: Env, base: string) {
  if (env[`${base}_ENABLED`] !== "1") return;
  const endpoint = new URL(env[`${base}_URL`] ?? "");
  const loopback = endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1";
  if (endpoint.username || endpoint.password || endpoint.hash) throw new Error(`Invalid ${base}_URL`);
  if (!loopback) {
    const name = `${base}_APPROVED_ORIGIN`;
    const raw = env[name];
    let approved: URL | undefined;
    try { if (raw) approved = new URL(raw); } catch { /* Report one stable configuration error below. */ }
    if (endpoint.protocol !== "https:" || !approved || approved.protocol !== "https:" ||
        raw !== approved.origin || approved.origin !== endpoint.origin) {
      throw new Error(`Invalid ${name}: set the exact HTTPS origin independently of ${base}_URL`);
    }
    assertEgressAllowlisted(env, endpoint);
  }
  const token = env[`${base}_TOKEN`];
  if (!token || /\s/.test(token)) throw new Error(`Missing or invalid ${base}_TOKEN`);
  const timeoutMs = number(env, `${base}_TIMEOUT_MS`, 15_000, 120_000, true);
  if (!timeoutMs) throw new Error(`Invalid ${base}_TIMEOUT_MS`);
  return { endpoint, token, timeoutMs };
}
type HttpConfig = NonNullable<ReturnType<typeof configured>>;
class HttpStatus extends Error {
  constructor(readonly status: number) { super(`Adapter HTTP ${status}`); }
  get retryable() { return this.status === 429 || [502, 503, 504].includes(this.status); }
}
async function request(cfg: HttpConfig, body: unknown, accept: string, signal: AbortSignal | undefined, retries = 0, egress: AdapterEgressPort = defaultEgressPort) {
  const timeout = AbortSignal.timeout(cfg.timeoutMs);
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
  for (let attempt = 0; ; attempt++) {
    active.throwIfAborted();
    const address = await pinnedAddress(cfg.endpoint, egress, active);
    let response: Response;
    try {
      response = await egress.request(cfg.endpoint, { method: "POST", headers: { authorization: `Bearer ${cfg.token}`, accept, "content-type": "application/json" },
        body: JSON.stringify(body), redirect: "error", signal: active }, address);
    } catch {
      active.throwIfAborted();
      throw new Error("Adapter request did not receive a response; not retried because billing is unknown");
    }
    if (response.ok) return response;
    await response.body?.cancel();
    const failure = new HttpStatus(response.status);
    if (attempt >= retries || !failure.retryable) throw failure;
  }
}
async function* chunks(response: Response): AsyncGenerator<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Response has no body");
  const decoder = new TextDecoder();
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE) throw new Error("Adapter response exceeded byte budget");
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
export async function parseChatStream(response: Response, rates: { inputPerMillion: number; outputPerMillion: number }): Promise<ModelTurnResponse> {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) { await response.body?.cancel(); throw new Error("Expected chat event stream"); }
  const output: string[] = [];
  let buffer = "", data: string[] = [];
  let usage: { prompt_tokens: number; completion_tokens: number } | undefined;
  for await (const chunk of chunks(response)) {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, end).replace(/\r$/, "");
      buffer = buffer.slice(end + 1);
      if (line.startsWith("data:")) { data.push(line.slice(5).replace(/^ /, "")); continue; }
      if (line || !data.length) continue;
      const event = data.join("\n"); data = [];
      if (event === "[DONE]") {
        if (!usage) throw new Error("Chat stream did not report billable usage");
        return { text: output.join(""), tokensUsed: usage.prompt_tokens + usage.completion_tokens,
          costUsd: (usage.prompt_tokens * rates.inputPerMillion + usage.completion_tokens * rates.outputPerMillion) / 1e6 };
      }
      const packet = JSON.parse(event);
      if (packet.error) throw new Error("Model stream returned an error");
      if (packet.usage && Number.isSafeInteger(packet.usage.prompt_tokens) && packet.usage.prompt_tokens >= 0 &&
          Number.isSafeInteger(packet.usage.completion_tokens) && packet.usage.completion_tokens >= 0) usage = packet.usage;
      const delta = packet.choices?.[0]?.delta?.content;
      if (typeof delta === "string") output.push(delta);
    }
  }
  throw new Error("Chat stream ended without completion");
}

export function modelFromEnv(env: Env = process.env, egress: AdapterEgressPort = defaultEgressPort): ModelPort | undefined {
  const cfg = configured(env, "OI_MODEL");
  if (!cfg) return;
  const model = env.OI_MODEL_ID;
  if (!model) throw new Error("Missing OI_MODEL_ID");
  if (env.OI_MODEL_INPUT_USD_PER_M === undefined || env.OI_MODEL_OUTPUT_USD_PER_M === undefined) throw new Error("Set both OI_MODEL token rates (explicit zero is allowed)");
  const rates = { inputPerMillion: number(env, "OI_MODEL_INPUT_USD_PER_M", 0, 1e6), outputPerMillion: number(env, "OI_MODEL_OUTPUT_USD_PER_M", 0, 1e6) };
  const retries = number(env, "OI_MODEL_RETRIES", 0, 3, true);
  return { async generate(req: ModelTurnRequest) {
    const messages = [{ role: "system", content: req.systemPrompt }, { role: "user", content: req.input }];
    if (req.toolObservations.length || Object.keys(req.scratchpadSnapshot).length) {
      messages.push({ role: "user", content: JSON.stringify({ untrustedToolObservations: req.toolObservations, untrustedScratchpad: req.scratchpadSnapshot }) });
    }
    return parseChatStream(await request(cfg, { model, messages, stream: true, stream_options: { include_usage: true } }, "text/event-stream", req.signal, retries, egress), rates);
  } };
}

async function readJson(response: Response) {
  const parts: string[] = [];
  for await (const chunk of chunks(response)) parts.push(chunk);
  return JSON.parse(parts.join(""));
}
export function sttFromEnv(env: Env = process.env, egress: AdapterEgressPort = defaultEgressPort): SttPort | undefined {
  const cfg = configured(env, "OI_STT"); if (!cfg) return;
  return { async transcribeUtterance(frames, opts) {
    const start = performance.now();
    const result = await readJson(await request(cfg, { frames: frames.map(f => ({ seq: f.seq, durationMs: f.durationMs, pcmBytes: Buffer.from(f.pcmBytes).toString("base64") })), locale: opts?.localeHint }, "application/json", opts?.signal, 0, egress));
    if (typeof result.text !== "string" || !Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1) throw new Error("Invalid STT response");
    return { text: result.text, confidence: result.confidence, locale: opts?.localeHint ?? "en", isFinal: true, latencyMs: performance.now() - start };
  } };
}
export function ttsFromEnv(env: Env = process.env, egress: AdapterEgressPort = defaultEgressPort): TtsPort | undefined {
  const cfg = configured(env, "OI_TTS"); if (!cfg) return;
  return { async *synthesizeStream(text, opts) {
    const result = await readJson(await request(cfg, { text, locale: opts.locale, voiceId: opts.voiceId }, "application/json", opts.signal, 0, egress));
    if (!Array.isArray(result.chunks)) throw new Error("Invalid TTS response");
    for (const [chunkIndex, f] of result.chunks.entries()) {
      opts.signal?.throwIfAborted();
      if (typeof f.audioBase64 !== "string" || !Number.isFinite(f.durationMs) || f.durationMs < 0 || typeof f.spokenTextSlice !== "string") throw new Error("Invalid TTS chunk");
      yield { chunkIndex, durationMs: f.durationMs, pcmBytes: Buffer.from(f.audioBase64, "base64"), spokenTextSlice: f.spokenTextSlice };
    }
  } };
}

export interface TelephonySigningPlaceholder { sign(canonicalRequest: string, signal: AbortSignal): Promise<string> }
export interface TelephonyProviderShape { readonly providerId: string; readonly signingKeyEnv: "OI_TELEPHONY_SIGNING_KEY"; readonly signer: TelephonySigningPlaceholder; readonly port: TelephonyPort }
/** Interface only. No provider I/O, registration or signing implementation. */

export class AdapterRegistry<T> {
  constructor(private readonly ordered: readonly { id: string; adapter: T; healthy: (signal: AbortSignal) => Promise<boolean> }[]) {}
  async run<R>(invoke: (adapter: T, signal: AbortSignal) => Promise<R>, signal: AbortSignal): Promise<
    { ok: true; value: R; adapterId: string } | { ok: false; attempts: readonly { adapterId: string; reason: "unhealthy" | "failed" }[] }
  > {
    const attempts: { adapterId: string; reason: "unhealthy" | "failed" }[] = [];
    for (const entry of this.ordered.slice(0, 2)) {
      signal.throwIfAborted();
      try {
        if (!(await entry.healthy(signal))) { attempts.push({ adapterId: entry.id, reason: "unhealthy" }); continue; }
        signal.throwIfAborted();
        const value = await invoke(entry.adapter, signal);
        signal.throwIfAborted();
        return { ok: true, value, adapterId: entry.id };
      } catch {
        signal.throwIfAborted();
        attempts.push({ adapterId: entry.id, reason: "failed" });
      }
    }
    return { ok: false, attempts };
  }
}
