// Copyright (c) the project owner

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_BIN = path.join(ROOT, "packages", "cli", "dist", "bin.js");
const SERVER_BOOT = path.join(ROOT, "packages", "server", "dist", "boot.js");
const FAKE_KEY = "round32-local-fake-not-a-secret";
const FAKE_MODEL_ID = "round32-fake";
const FAKE_REPLY = "Round 32 local fake answered. No memory was changed and no external action was performed.";
const QUICKSTART_MESSAGE = "remember that I like window seats";
const MAX_BODY_BYTES = 1024 * 1024;

const SAFE_PARENT_ENV = ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "SystemRoot", "WINDIR"];

export function isLoopbackAddress(address) {
  if (typeof address !== "string") return false;
  const normalized = address.toLowerCase().replace(/^::ffff:/, "");
  return normalized === "::1" || normalized === "127.0.0.1" || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(normalized);
}

/** Builds a minimal child environment so inherited service credentials never reach the CLI. */
export function makeIsolatedChildEnv(parentEnv, { dataDir, modelBaseUrl }) {
  const env = {};
  for (const key of SAFE_PARENT_ENV) {
    if (parentEnv[key]) env[key] = parentEnv[key];
  }
  Object.assign(env, {
    NO_COLOR: "1",
    CI: "1",
    INSTINCT_DATA_DIR: dataDir,
    INSTINCT_COMPUTER: "none",
    OPENAI_API_KEY: FAKE_KEY,
    OPENAI_BASE_URL: modelBaseUrl,
    INSTINCT_MODEL: `openai-compatible/${FAKE_MODEL_ID}`,
  });
  return env;
}

function pass(name, detail = "") {
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
  return true;
}

function fail(name, detail = "") {
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  return false;
}

function skip(name, detail = "") {
  console.log(`SKIP ${name}${detail ? ` — ${detail}` : ""}`);
}

function captureChild(child, maxChars = 16_000) {
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout = (stdout + chunk).slice(-maxChars); });
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr = (stderr + chunk).slice(-maxChars); });
  return { get stdout() { return stdout; }, get stderr() { return stderr; } };
}

function runOneShot(args, env, timeoutMs = 15_000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CLI_BIN, ...args], {
      cwd: ROOT,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = captureChild(child);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("error", error => {
      clearTimeout(timer);
      resolve({ code: null, signal: null, timedOut, stdout: output.stdout, stderr: error.message });
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut, stdout: output.stdout, stderr: output.stderr });
    });
  });
}

function startDev(args, env) {
  const child = spawn(process.execPath, [CLI_BIN, ...args], {
    cwd: ROOT,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = captureChild(child);
  const closed = new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal })));
  return { child, output, closed };
}

function listenLoopback(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("No local TCP address"));
      resolve(address.port);
    });
  });
}

function closeServer(server) {
  return new Promise(resolve => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

async function readRequestBody(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new Error("request body exceeded local fake limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function createFakeModelServer() {
  const observed = { requests: 0, invalid: [], prompts: [] };
  const server = http.createServer(async (req, res) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      observed.invalid.push("non-loopback connection");
      res.writeHead(403).end("loopback only");
      return;
    }
    const requestPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    if (req.method !== "POST" || !requestPath.endsWith("/chat/completions")) {
      res.writeHead(404).end("local fake exposes only chat completions");
      return;
    }
    if (req.headers.authorization !== `Bearer ${FAKE_KEY}`) {
      observed.invalid.push("unexpected local fake authorization");
      res.writeHead(401).end("fake key required");
      return;
    }

    let body;
    try {
      body = JSON.parse(await readRequestBody(req));
    } catch {
      observed.invalid.push("malformed or oversized request JSON");
      res.writeHead(400).end("invalid local fake request");
      return;
    }
    if (!body || typeof body !== "object" || !Array.isArray(body.messages)) {
      observed.invalid.push("request did not use chat-completions messages");
      res.writeHead(400).end("messages array required");
      return;
    }
    const contentText = content => {
      if (typeof content === "string") return content;
      if (Array.isArray(content)) return content.map(part => typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "").join("\n");
      return typeof content?.text === "string" ? content.text : "";
    };
    const userText = body.messages
      .filter(message => message?.role === "user")
      .map(message => contentText(message.content))
      .join("\n");
    if (!userText.includes(QUICKSTART_MESSAGE)) observed.invalid.push("expected README quickstart prompt was not present");

    observed.requests++;
    observed.prompts.push(userText.slice(0, 256));
    const created = Math.floor(Date.now() / 1000);
    const model = typeof body.model === "string" ? body.model : FAKE_MODEL_ID;
    const id = "chatcmpl-round32-local-fake";

    if (body.stream === true) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const chunks = [
        { id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { content: FAKE_REPLY }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
        { id, object: "chat.completion.chunk", created, model, choices: [], usage: { prompt_tokens: 1, completion_tokens: 12, total_tokens: 13 } },
      ];
      for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }

    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({
      id,
      object: "chat.completion",
      created,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: FAKE_REPLY }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 12, total_tokens: 13 },
    }));
  });
  return { server, observed };
}

async function waitForHealth(url, child, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("instinct dev exited before /health became ready");
    try {
      const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(750) });
      if (response.ok) {
        const body = await response.json();
        if (body?.ok === true) return body;
      }
    } catch {
      // The server may still be booting; retry only this loopback endpoint.
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error("timed out waiting for local GET /health");
}

async function stopChild(child, closed) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 5_000);
    closed.then(value => {
      clearTimeout(timer);
      resolve(value);
    });
  });
  if (result === null && child.exitCode === null) child.kill("SIGKILL");
}

async function main() {
  console.log("Round 32 quickstart walkthrough test (loopback-only fake model; no service credentials)");
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const check = (name, ok, detail = "") => {
    if (ok) {
      pass(name, detail);
      passed++;
    } else {
      fail(name, detail);
      failed++;
    }
  };

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const nodeMinor = Number(process.versions.node.split(".")[1]);
  const nodePatch = Number(process.versions.node.split(".")[2]);
  const nodeOk = nodeMajor > 22 || (nodeMajor === 22 && (nodeMinor > 19 || (nodeMinor === 19 && nodePatch >= 0)));
  check("Node 22.19+ runtime", nodeOk, process.version);
  skip("git clone / nvm / package install", "uses the existing checkout and prebuilt local dependencies; no remote clone or package download");
  skipped++;
  const buildReady = fs.existsSync(CLI_BIN) && fs.existsSync(SERVER_BOOT);
  check("local CLI and server build prerequisites", buildReady, buildReady ? "compiled entrypoints found" : "run pnpm install and pnpm run build:serial first");
  if (!nodeOk || !buildReady) {
    console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
    process.exitCode = 1;
    return;
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "oi-round32-quickstart-"));
  const fake = createFakeModelServer();
  let fakePort;
  let appPort;
  let dev;
  let cleanupOk = true;

  try {
    fakePort = await listenLoopback(fake.server);
    const modelBaseUrl = `http://127.0.0.1:${fakePort}/v1`;
    const env = makeIsolatedChildEnv(process.env, { dataDir, modelBaseUrl });
    const inheritedCredentialKeys = Object.keys(process.env).filter(key =>
      /(?:API_KEY|OAUTH_TOKEN|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key) && !SAFE_PARENT_ENV.includes(key));
    const childHasServiceCredential = Object.keys(env).some(key =>
      /^(?:ANTHROPIC|OPENAI|INKBOX|MARITIME|COMPOSIO|STRIPE|GEMINI|GOOGLE|AWS)_/.test(key) && key !== "OPENAI_API_KEY" && key !== "OPENAI_BASE_URL");
    check("isolated local-fake environment", !childHasServiceCredential,
      `${inheritedCredentialKeys.length} inherited credential-like variables were not forwarded; only the local fake model key is set`);

    const init = await runOneShot([
      "init", "--name", "Round 32 Fixture", "--phone", "+15550003232", "--email", "round32@example.invalid",
      "--handle", "round32-fake", "--model", `openai-compatible/${FAKE_MODEL_ID}`, "--skip-inkbox",
    ], env);
    let configOk = false;
    let configError = "";
    try {
      const config = JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8"));
      configOk = config.model?.primary === `openai-compatible/${FAKE_MODEL_ID}` && config.computer?.mode === "none";
    } catch (error) {
      configError = error instanceof Error ? error.message : String(error);
    }
    check("instinct init (fictional owner; no provisioning)", !init.timedOut && init.code === 0 && configOk && init.stdout.includes("No INKBOX_ADMIN_API_KEY"),
      init.code === 0 && configOk ? "saved the fake model configuration; no Inkbox identity created" : `${init.stderr || configError || "config/output mismatch"}`.trim());

    const portProbe = net.createServer();
    appPort = await listenLoopback(portProbe);
    await closeServer(portProbe);
    const baseUrl = `http://127.0.0.1:${appPort}`;
    dev = startDev(["dev", "--host", "127.0.0.1", "--port", String(appPort), "--quiet"], env);

    let healthOk = false;
    let healthError = "";
    try {
      await waitForHealth(baseUrl, dev.child);
      healthOk = true;
    } catch (error) {
      healthError = error instanceof Error ? error.message : String(error);
    }
    check("instinct dev and GET /health", healthOk,
      healthOk ? `loopback server ready at ${baseUrl}/health` : `${healthError}; ${dev.output.stderr || dev.output.stdout}`.trim());

    if (healthOk) {
      const chat = await runOneShot(["chat", QUICKSTART_MESSAGE, "--url", baseUrl], env, 20_000);
      const fakeModelOk = fake.observed.requests === 1 && fake.observed.invalid.length === 0;
      const chatOk = !chat.timedOut && chat.code === 0 && chat.stdout.includes(FAKE_REPLY) && fakeModelOk;
      check("instinct chat through the fake model", chatOk,
        chatOk ? "README prompt reached the loopback OpenAI-compatible fake; deterministic reply received" :
          `exit=${chat.code}; out=${JSON.stringify(chat.stdout.trim().slice(-240))}; err=${JSON.stringify(chat.stderr.trim().slice(-200))}; fake requests=${fake.observed.requests}; ${fake.observed.invalid.join(", ")}; prompt=${JSON.stringify(fake.observed.prompts[0] ?? "")}`.trim());
    } else {
      skipped++;
      skip("instinct chat through the fake model", "server health step failed");
    }

    const noInkboxSecrets = !fs.existsSync(path.join(dataDir, "secrets", "inkbox.json"));
    check("no real credential/provisioning side effects", noInkboxSecrets && fake.observed.requests <= 1,
      noInkboxSecrets ? `no Inkbox secret file; fake requests=${fake.observed.requests}` : "unexpected Inkbox secret file exists");
  } catch (error) {
    failed += Number(!fail("quickstart runner", error instanceof Error ? error.message : String(error)));
  } finally {
    try {
      if (dev) await stopChild(dev.child, dev.closed);
      await closeServer(fake.server);
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch (error) {
      cleanupOk = false;
      console.error(`Cleanup detail: ${error instanceof Error ? error.message : String(error)}`);
    }
    check("temporary state and local processes cleaned up", cleanupOk);
  }

  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failed > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`Quickstart health check crashed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
