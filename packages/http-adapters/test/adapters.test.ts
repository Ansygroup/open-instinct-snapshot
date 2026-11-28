import { createServer, type RequestListener, type Server } from "node:http";
import { once } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { AdapterRegistry, modelFromEnv, sttFromEnv, ttsFromEnv, type AdapterEgressPort } from "../src/index.js";
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }
});
async function loopback(handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  servers.push(server); await once(server, "listening");
  const addr = server.address(); if (!addr || typeof addr === "string") throw new Error("missing loopback address");
  return `http://127.0.0.1:${addr.port}`;
}
const turn = { runId: "fixture", agentId: "fixture", input: "fixture", systemPrompt: "fixture", scratchpadSnapshot: {}, toolObservations: [], signal: new AbortController().signal };
const env = (url: string) => ({ OI_MODEL_ENABLED: "1", OI_MODEL_URL: url, OI_MODEL_TOKEN: "PLACEHOLDER", OI_MODEL_ID: "fixture", OI_MODEL_INPUT_USD_PER_M: "2", OI_MODEL_OUTPUT_USD_PER_M: "4" });

it("opts in explicitly and never calls a disabled adapter", () => {
  expect(modelFromEnv({})).toBeUndefined();
  expect(sttFromEnv({})).toBeUndefined();
  expect(ttsFromEnv({})).toBeUndefined();
  expect(() => modelFromEnv({ OI_MODEL_ENABLED: "1" })).toThrow();
});
it("streams a split fixture response, retries one 503 and accounts for usage", async () => {
  let calls = 0;
  let authorization: string | undefined;
  const url = await loopback((req, res) => {
    req.resume(); authorization = req.headers.authorization;
    if (++calls === 1) { res.writeHead(503).end(); return; }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"hé');
    setImmediate(() => res.end('llo"}}]}\r\n\r\ndata: {"usage":{"prompt_tokens":100,"completion_tokens":50}}\n\ndata: [DONE]\n\n'));
  });
  const model = modelFromEnv({ ...env(url), OI_MODEL_RETRIES: "1" })!;
  expect(await model.generate(turn)).toEqual({ text: "héllo", tokensUsed: 150, costUsd: 0.0004 });
  expect(authorization).toBe("Bearer PLACEHOLDER"); expect(calls).toBe(2);
});
it("times out a stalled body and does not retry an interrupted stream", async () => {
  let calls = 0;
  const url = await loopback((req, res) => { req.resume(); calls++; res.writeHead(200, { "content-type": "text/event-stream" }); res.write("data: "); });
  await expect(modelFromEnv({ ...env(url), OI_MODEL_TIMEOUT_MS: "500", OI_MODEL_RETRIES: "2" })!.generate(turn)).rejects.toThrow();
  expect(calls).toBe(1);
});
it("transcribes and synthesizes only through a loopback speech fixture", async () => {
  const url = await loopback((req, res) => {
    req.resume(); res.end(JSON.stringify(req.url === "/stt" ? { text: "fixture", confidence: 1 } :
      { chunks: [{ audioBase64: "AQ==", durationMs: 10, spokenTextSlice: "fixture" }] }));
  });
  const stt = sttFromEnv({ OI_STT_ENABLED: "1", OI_STT_URL: `${url}/stt`, OI_STT_TOKEN: "PLACEHOLDER" })!;
  const tts = ttsFromEnv({ OI_TTS_ENABLED: "1", OI_TTS_URL: `${url}/tts`, OI_TTS_TOKEN: "PLACEHOLDER" })!;
  expect((await stt.transcribeUtterance([{ seq: 0, durationMs: 10, pcmBytes: Uint8Array.of(1) }])).text).toBe("fixture");
  for await (const chunk of tts.synthesizeStream("fixture", { locale: "en" })) expect([...chunk.pcmBytes]).toEqual([1]);
});
it("checks ordered health and stops after one fallback", async () => {
  const checked: string[] = [];
  const registry = new AdapterRegistry(["first", "alt", "never"].map((id, index) => ({ id, adapter: id, healthy: async () => { checked.push(id); return index !== 0; } })));
  expect(await registry.run(async () => { throw new Error("fixture"); }, turn.signal)).toEqual({ ok: false, attempts: [{ adapterId: "first", reason: "unhealthy" }, { adapterId: "alt", reason: "failed" }] });
  expect(checked).toEqual(["first", "alt"]);
});

it("requires an exact HTTPS approval and an independent egress allowlist without network access", () => {
  const endpoint = "https://api.example.invalid/v1/chat/completions";
  const secureEnv = env(endpoint);
  const approved = { ...secureEnv, OI_MODEL_APPROVED_ORIGIN: "https://api.example.invalid" };
  expect(() => modelFromEnv(secureEnv)).toThrow(/APPROVED_ORIGIN/);
  expect(() => modelFromEnv({ ...secureEnv, OI_MODEL_APPROVED_ORIGIN: "https://other.example.invalid" })).toThrow(/APPROVED_ORIGIN/);
  expect(() => modelFromEnv({ ...secureEnv, OI_MODEL_APPROVED_ORIGIN: "https://api.example.invalid/" })).toThrow(/APPROVED_ORIGIN/);
  expect(() => modelFromEnv({ ...secureEnv, OI_MODEL_APPROVED_ORIGIN: "http://api.example.invalid" })).toThrow(/APPROVED_ORIGIN/);
  expect(() => modelFromEnv(approved)).toThrow(/EGRESS_ALLOWLIST/);
  expect(() => modelFromEnv({ ...approved, OI_EGRESS_ALLOWLIST: "https://other.example.invalid" })).toThrow(/EGRESS_ALLOWLIST/);
  expect(modelFromEnv({ ...approved, OI_EGRESS_ALLOWLIST: "https://api.example.invalid" })).toBeDefined();
});

it("rejects private DNS answers and pins the checked public address with faked egress", async () => {
  const endpoint = "https://api.example.invalid/v1/chat/completions";
  const secureEnv = { ...env(endpoint), OI_MODEL_APPROVED_ORIGIN: "https://api.example.invalid", OI_EGRESS_ALLOWLIST: "https://api.example.invalid" };
  let transportCalls = 0;
  const rebound: AdapterEgressPort = {
    resolve: async () => ["8.8.8.8", "127.0.0.1"],
    request: async () => { transportCalls++; return new Response("unexpected"); },
  };
  await expect(modelFromEnv(secureEnv, rebound)!.generate(turn)).rejects.toThrow(/public egress/);
  expect(transportCalls).toBe(0);

  let resolvedHost = "";
  let pinnedAddress: string | undefined;
  const responseBody = 'data: {"choices":[{"delta":{"content":"fixture"}}]}\n\ndata: {"usage":{"prompt_tokens":1,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
  const publicEgress: AdapterEgressPort = {
    resolve: async hostname => { resolvedHost = hostname; return ["8.8.8.8"]; },
    request: async (_url, _init, address) => { pinnedAddress = address; return new Response(responseBody, { headers: { "content-type": "text/event-stream" } }); },
  };
  const result = await modelFromEnv(secureEnv, publicEgress)!.generate(turn);
  expect(result.text).toBe("fixture");
  expect(resolvedHost).toBe("api.example.invalid");
  expect(pinnedAddress).toBe("8.8.8.8");
});

it("fails closed across IPv4 special-use and IPv6 non-global DNS ranges", async () => {
  const endpoint = "https://api.example.invalid/v1/chat/completions";
  const secureEnv = { ...env(endpoint), OI_MODEL_APPROVED_ORIGIN: "https://api.example.invalid", OI_EGRESS_ALLOWLIST: "https://api.example.invalid" };
  const nonPublic = [
    // IPv4: unspecified, private, carrier-grade NAT, loopback, link-local, documentation,
    // protocol assignments, benchmarking, multicast and reserved space.
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "100.127.255.254", "127.0.0.1",
    "169.254.10.20", "172.16.0.1", "172.31.255.254", "192.0.2.1", "192.2.1.1",
    "192.88.99.1", "192.168.1.1", "198.18.0.1", "198.19.255.254", "198.51.100.1",
    "203.0.113.1", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255",
    // IPv6: unspecified, loopback, IPv4-embedded, ULA, link-local, multicast, reserved,
    // documentation, 6to4 and the compressed-leading-zero regression from review.
    "::", "::1", "::ffff:8.8.8.8", "::ffff:192.0.2.1", "fc00::1", "fd12:3456::1",
    "fe80::1", "ff02::1", "100::1", "2001::1", "2001:db8::1", "2002::1",
    "3fff::1", "3fff:f::1", "3fff:10::1", "3fff:100::1", "3fff:fff::1", "::2000:0:0:1",
  ];
  for (const address of nonPublic) {
    let transportCalls = 0;
    const fake: AdapterEgressPort = {
      resolve: async () => [address],
      request: async () => { transportCalls++; return new Response("unexpected"); },
    };
    await expect(modelFromEnv(secureEnv, fake)!.generate(turn), `DNS answer ${address}`).rejects.toThrow(/public egress/);
    expect(transportCalls, `DNS answer ${address}`).toBe(0);
  }
});

it("accepts representative public IPv4 and IPv6 DNS answers", async () => {
  const endpoint = "https://api.example.invalid/v1/chat/completions";
  const secureEnv = { ...env(endpoint), OI_MODEL_APPROVED_ORIGIN: "https://api.example.invalid", OI_EGRESS_ALLOWLIST: "https://api.example.invalid" };
  const body = 'data: {"choices":[{"delta":{"content":"fixture"}}]}\n\ndata: {"usage":{"prompt_tokens":1,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
  for (const address of ["1.1.1.1", "8.8.8.8", "2001:4860:4860::8888", "2606:4700:4700::1111", "3fff:1000::1"]) {
    let pinned: string | undefined;
    const fake: AdapterEgressPort = {
      resolve: async () => [address],
      request: async (_url, _init, pin) => { pinned = pin; return new Response(body, { headers: { "content-type": "text/event-stream" } }); },
    };
    const result = await modelFromEnv(secureEnv, fake)!.generate(turn);
    expect(result.text, `DNS answer ${address}`).toBe("fixture");
    expect(pinned, `DNS answer ${address}`).toBe(address);
  }
});
