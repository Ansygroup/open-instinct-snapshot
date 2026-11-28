// Copyright (c) the project owner
import { createHash, createPublicKey, verify } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { OrchestraEventLog } from "@open-instinct/agent-orchestra";
import { Checkers } from "@open-instinct/eval-harness";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { SkillLab } from "@open-instinct/skill-lab";

type RecordRow = Readonly<Record<string, string>>;
export interface PluginFixture { readonly id: string; readonly tools: Readonly<Record<string, readonly RecordRow[]>>; readonly expectContains: readonly string[] }
type Section = { readonly heading: string; readonly tool: string; readonly fields: readonly string[]; readonly limit: number; readonly where?: { readonly field: string; readonly equals: string } };
type PluginSignature = { readonly algorithm: "placeholder"; readonly keyId: "UNSIGNED_LOCAL_FIXTURE"; readonly value: null } |
  { readonly algorithm: "ed25519"; readonly publisher: string; readonly keyId: string; readonly value: string };
export interface LoadedSkillPlugin {
  readonly manifest: { readonly format: "oi-skill-v1"; readonly id: string; readonly version: string; readonly entry: "entry.json"; readonly tests: "tests.json";
    readonly needs: { readonly tools: readonly string[]; readonly policy: readonly string[] };
    readonly signature: PluginSignature };
  readonly entry: { readonly format: "oi-skill-entry-v1"; readonly title: string; readonly sections: readonly Section[] };
  readonly tests: readonly PluginFixture[];
  readonly contentHash: string;
}
export interface Round17SkillIndexEntry {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly summary: string;
  readonly repository: string;
  readonly commit: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
  readonly license: "MIT" | "Apache-2.0";
  readonly retainedPath: string;
  readonly licenseFile: string;
  readonly samplePath: string;
}
export interface Round19SkillIndexEntry extends Round17SkillIndexEntry {
  /** Digest of the locally retained source snapshot, which may be a rewritten adaptation. */
  readonly snapshotSha256: string;
}
export interface Round20SkillIndexEntry extends Omit<Round17SkillIndexEntry, "license"> {
  readonly license: "MIT" | "Apache-2.0" | "BSD-3-Clause";
  /** Digest of the locally retained, verbatim upstream snapshot. */
  readonly snapshotSha256: string;
}
export type SkillSearchEntry = Round17SkillIndexEntry | Round19SkillIndexEntry | Round20SkillIndexEntry;
const skillId = /^[a-z][a-z0-9-]{1,63}$/;
const fixtureKey = /^fixture\.[a-z][a-z0-9.-]{1,80}$/;
const fieldKey = /^[a-z][a-z0-9_]{0,30}$/;
const version = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;
const MAX_FILE = 64 * 1024;
const loaded = new WeakMap<object, { policy?: OwnerPolicyStore }>();
const verifyKeys = new Map<string, ReturnType<typeof createPublicKey>>();
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
/** v1 signing payload. File text binds exact UTF-8 bytes, while manifest object keys are sorted recursively. */
export function skillSignaturePayload(manifest: Record<string, unknown>, entryText: string, testText: string): Buffer {
  const sig = record(manifest.signature, "signature");
  const { value: _excluded, ...metadata } = sig;
  return Buffer.from(canonical(["open-instinct-skill-signature-v1", { ...manifest, signature: metadata }, entryText, testText]), "utf8");
}
function assertUsable(plugin: LoadedSkillPlugin) {
  const binding = loaded.get(plugin);
  if (!binding) throw new Error("Unvalidated plugin package");
  const sig = plugin.manifest.signature;
  if (sig.algorithm === "ed25519") {
    if (!binding.policy?.pluginPublisherKey(sig.publisher, sig.keyId)) throw new Error("Untrusted or revoked plugin publisher key");
    binding.policy.assertPluginVersion(sig.publisher, plugin.manifest.id, plugin.manifest.version, plugin.contentHash);
  } else if (binding.policy?.requiresPluginSignatures()) throw new Error("Owner requires plugin signatures");
}
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, pattern?: RegExp): string {
  if (typeof value !== "string" || !value.trim() || value.length > 2000 || (pattern && !pattern.test(value))) throw new Error(`Invalid ${label}`);
  return value;
}
function array(value: unknown, label: string, min = 1, max = 30): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(`Invalid ${label}`);
  return value;
}
function uniqueKeys(value: unknown, label: string, pattern: RegExp, min = 1) {
  const items = array(value, label, min).map(item => text(item, label, pattern));
  if (new Set(items).size !== items.length) throw new Error(`Duplicate ${label}`);
  return items;
}
function read(dir: string, basename: string) {
  const fd = openSync(join(dir, basename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.size > MAX_FILE) throw new Error(`Invalid or oversized ${basename}`);
    const body = readFileSync(fd);
    if (body.byteLength > MAX_FILE) throw new Error(`Oversized ${basename}`);
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
  } finally { closeSync(fd); }
}

/** Read the pinned Round 17 data-only sample index bundled with this package. */
export function listRound17SkillIndex(): readonly Round17SkillIndexEntry[] {
  const bytes = readFileSync(new URL("../samples/round-17-index.json", import.meta.url));
  if (bytes.byteLength > 64 * 1024) throw new Error("Oversized Round 17 skill index");
  const root = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), "Round 17 skill index");
  if (root.format !== "oi-plugin-skill-fixture-index-v1" || root.round !== 17 || root.version !== "1.0.0" || root.mode !== "data-only-synthetic-fixtures") {
    throw new Error("Unsupported Round 17 skill index");
  }
  const skills = array(root.skills, "Round 17 skill index entries", 8, 8).map((value): Round17SkillIndexEntry => {
    const row = record(value, "Round 17 skill index entry");
    const id = text(row.id, "indexed skill ID", skillId);
    const item: Round17SkillIndexEntry = {
      id,
      version: text(row.version, "indexed skill version", version),
      title: text(row.title, "indexed skill title"),
      summary: text(row.summary, "indexed skill summary"),
      repository: text(row.repository, "indexed repository", /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
      commit: text(row.commit, "indexed commit", /^[a-f0-9]{40}$/),
      sourcePath: text(row.source_path, "indexed source path", /^[A-Za-z0-9._/-]+$/),
      sourceSha256: text(row.source_sha256, "indexed source hash", /^[a-f0-9]{64}$/),
      license: text(row.license, "indexed license", /^(MIT|Apache-2\.0)$/) as Round17SkillIndexEntry["license"],
      retainedPath: text(row.retained_path, "indexed retained path", /^third_party\/[A-Za-z0-9._/-]+$/),
      licenseFile: text(row.license_file, "indexed license file", /^third_party\/[A-Za-z0-9._/-]+$/),
      samplePath: text(row.sample_path, "indexed sample path", /^[a-z][a-z0-9-]{1,63}\/1\.0\.0$/),
    };
    if (item.version !== "1.0.0" || item.samplePath !== `${id}/1.0.0` || item.sourcePath.includes("..") || item.retainedPath.includes("..") || item.licenseFile.includes("..")) {
      throw new Error("Invalid Round 17 skill index path or version");
    }
    return item;
  });
  if (new Set(skills.map(skill => skill.id)).size !== skills.length) throw new Error("Duplicate Round 17 skill index ID");
  return freeze(skills);
}

/** Read the pinned Round 19 skill adaptations and their exact local snapshot digests. */
export function listRound19SkillIndex(): readonly Round19SkillIndexEntry[] {
  const bytes = readFileSync(new URL("../samples/round-19-index.json", import.meta.url));
  if (bytes.byteLength > 64 * 1024) throw new Error("Oversized Round 19 skill index");
  const root = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), "Round 19 skill index");
  if (root.format !== "oi-plugin-skill-fixture-index-v1" || root.round !== 19 || root.version !== "1.0.0" || root.mode !== "data-only-synthetic-fixtures") {
    throw new Error("Unsupported Round 19 skill index");
  }
  const safePath = (value: string, prefix?: string) => {
    if ((prefix && !value.startsWith(prefix)) || value.startsWith("/") || value.includes("\\")) return false;
    return value.split("/").every(part => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..");
  };
  const skills = array(root.skills, "Round 19 skill index entries", 15, 15).map((value): Round19SkillIndexEntry => {
    const row = record(value, "Round 19 skill index entry");
    const id = text(row.id, "indexed skill ID", skillId);
    const repository = text(row.repository, "indexed repository");
    const repoParts = repository.split("/");
    if (repoParts.length !== 2 || repoParts.some(part => !/^[A-Za-z0-9_.-]+$/.test(part))) throw new Error("Invalid indexed repository");
    const sourcePath = text(row.source_path, "indexed source path");
    const retainedPath = text(row.retained_path, "indexed retained path");
    const licenseFile = text(row.license_file, "indexed license file");
    const samplePath = text(row.sample_path, "indexed sample path");
    if (!safePath(sourcePath) || !safePath(retainedPath, "third_party/") || !safePath(licenseFile, "third_party/") || samplePath !== `${id}/1.0.0`) {
      throw new Error("Invalid Round 19 skill index path or version");
    }
    const item: Round19SkillIndexEntry = {
      id,
      version: text(row.version, "indexed skill version", version),
      title: text(row.title, "indexed skill title"),
      summary: text(row.summary, "indexed skill summary"),
      repository,
      commit: text(row.commit, "indexed commit", /^[a-f0-9]{40}$/),
      sourcePath,
      sourceSha256: text(row.source_sha256, "indexed source hash", /^[a-f0-9]{64}$/),
      snapshotSha256: text(row.snapshot_sha256, "retained snapshot hash", /^[a-f0-9]{64}$/),
      license: text(row.license, "indexed license", /^(MIT|Apache-2\.0)$/) as Round19SkillIndexEntry["license"],
      retainedPath,
      licenseFile,
      samplePath,
    };
    if (item.version !== "1.0.0") throw new Error("Invalid Round 19 skill version");
    return item;
  });
  if (new Set(skills.map(skill => skill.id)).size !== skills.length) throw new Error("Duplicate Round 19 skill index ID");
  return freeze(skills);
}

/** Read Round 20 source adaptations with exact pinned revisions, license family, and snapshot digests. */
export function listRound20SkillIndex(): readonly Round20SkillIndexEntry[] {
  const bytes = readFileSync(new URL("../samples/round-20-index.json", import.meta.url));
  if (bytes.byteLength > 64 * 1024) throw new Error("Oversized Round 20 skill index");
  const root = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), "Round 20 skill index");
  if (root.format !== "oi-plugin-skill-fixture-index-v1" || root.round !== 20 || root.version !== "1.0.0" || root.mode !== "data-only-synthetic-fixtures") {
    throw new Error("Unsupported Round 20 skill index");
  }
  const safePath = (value: string, prefix?: string) => {
    if ((prefix && !value.startsWith(prefix)) || value.startsWith("/") || value.includes("\\")) return false;
    return value.split("/").every(part => /^[A-Za-z0-9._-]+$/.test(part) && part !== "." && part !== "..");
  };
  const skills = array(root.skills, "Round 20 skill index entries", 1, 20).map((value): Round20SkillIndexEntry => {
    const row = record(value, "Round 20 skill index entry");
    const id = text(row.id, "indexed skill ID", skillId);
    const repository = text(row.repository, "indexed repository");
    const repoParts = repository.split("/");
    if (repoParts.length !== 2 || repoParts.some(part => !/^[A-Za-z0-9_.-]+$/.test(part))) throw new Error("Invalid indexed repository");
    const sourcePath = text(row.source_path, "indexed source path");
    const retainedPath = text(row.retained_path, "indexed retained path");
    const licenseFile = text(row.license_file, "indexed license file");
    const samplePath = text(row.sample_path, "indexed sample path");
    if (!safePath(sourcePath) || !safePath(retainedPath, "third_party/") || !safePath(licenseFile, "third_party/") || samplePath !== `${id}/1.0.0`) {
      throw new Error("Invalid Round 20 skill index path or version");
    }
    const item: Round20SkillIndexEntry = {
      id,
      version: text(row.version, "indexed skill version", version),
      title: text(row.title, "indexed skill title"),
      summary: text(row.summary, "indexed skill summary"),
      repository,
      commit: text(row.commit, "indexed commit", /^[a-f0-9]{40}$/),
      sourcePath,
      sourceSha256: text(row.source_sha256, "indexed source hash", /^[a-f0-9]{64}$/),
      snapshotSha256: text(row.snapshot_sha256, "retained snapshot hash", /^[a-f0-9]{64}$/),
      license: text(row.license, "indexed license", /^(MIT|Apache-2[.]0|BSD-3-Clause)$/) as Round20SkillIndexEntry["license"],
      retainedPath,
      licenseFile,
      samplePath,
    };
    if (item.version !== "1.0.0") throw new Error("Invalid Round 20 skill version");
    return item;
  });
  if (new Set(skills.map(skill => skill.id)).size !== skills.length) throw new Error("Duplicate Round 20 skill index ID");
  return freeze(skills);
}

/** Search only the built-in, version-pinned, data-only skill catalogs. */
export function searchPluginSkills(query: string): readonly SkillSearchEntry[] {
  if (typeof query !== "string" || query.length > 300) throw new TypeError("Invalid skill search query");
  const entries: SkillSearchEntry[] = [...listRound17SkillIndex(), ...listRound19SkillIndex(), ...listRound20SkillIndex()];
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return freeze(entries);
  return freeze(entries.filter(skill => {
    const searchable = `${skill.id} ${skill.title} ${skill.summary} ${skill.repository}`.toLowerCase();
    return terms.every(term => searchable.includes(term));
  }));
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function rows(value: unknown): RecordRow[] {
  return array(value, "fixture rows", 0, 500).map(input => Object.fromEntries(Object.entries(record(input, "fixture row")).map(([field, value]) => [text(field, "field", fieldKey), text(value, "field value")])));
}
function fixture(input: unknown): PluginFixture {
  const f = record(input, "fixture test");
  return { id: text(f.id, "test ID", skillId), tools: Object.fromEntries(Object.entries(record(f.tools, "tool fixtures")).map(([key, value]) => [text(key, "tool fixture name", fixtureKey), rows(value)])),
    expectContains: array(f.expectContains, "expected snippets").map(value => text(value, "expected snippet")) };
}

/** Three inert JSON files. No dynamic imports, executable entries, templated expressions or network/tool dispatch. */
export function loadSkillPlugin(directory: string, options: { mode?: "fixture" | "trusted"; ownerPolicy?: OwnerPolicyStore } = {}): LoadedSkillPlugin {
  const dir = realpathSync(directory);
  const contents = [read(dir, "manifest.json"), read(dir, "entry.json"), read(dir, "tests.json")] as const;
  const m = record(JSON.parse(contents[0]), "manifest");
  const policy = record(m.needs, "declared needs");
  const signature = record(m.signature, "signature placeholder");
  if (m.format !== "oi-skill-v1" || m.entry !== "entry.json" || m.tests !== "tests.json") throw new Error("Unsupported skill package format");
  const id = text(m.id, "skill ID", skillId), ver = text(m.version, "version", version);
  const digest = `sha256:${createHash("sha256").update(JSON.stringify(contents)).digest("hex")}`;
  const owner = options.ownerPolicy;
  let checkedSignature: PluginSignature;
  if (signature.algorithm === "ed25519") {
    const publisher = text(signature.publisher, "publisher", /^[a-zA-Z0-9._-]{1,100}$/);
    const keyId = text(signature.keyId, "publisher key ID", /^[a-zA-Z0-9._-]{1,100}$/);
    const value = text(signature.value, "Ed25519 signature", /^[A-Za-z0-9_-]{86}$/);
    const raw = Buffer.from(value, "base64url");
    if (raw.length !== 64 || raw.toString("base64url") !== value) throw new Error("Invalid Ed25519 signature encoding");
    const pem = owner?.pluginPublisherKey(publisher, keyId);
    if (!pem || !owner) throw new Error("Untrusted or revoked plugin publisher key");
    let key = verifyKeys.get(pem);
    if (!key) { key = createPublicKey(pem); if (verifyKeys.size >= 64) verifyKeys.clear(); verifyKeys.set(pem, key); }
    if (!verify(null, skillSignaturePayload(m, contents[1], contents[2]), key, raw)) throw new Error("Plugin signature verification failed");
    owner.assertPluginVersion(publisher, id, ver, digest);
    checkedSignature = { algorithm: "ed25519", publisher, keyId, value };
  } else {
    if (signature.algorithm !== "placeholder" || signature.keyId !== "UNSIGNED_LOCAL_FIXTURE" || signature.value !== null) throw new Error("Invalid signature or unsigned fixture placeholder");
    if ((options.mode ?? "fixture") !== "fixture" || owner?.requiresPluginSignatures()) throw new Error("Unsigned plugins are permitted only in fixture mode when owner signatures are optional");
    checkedSignature = { algorithm: "placeholder", keyId: "UNSIGNED_LOCAL_FIXTURE", value: null };
  }
  const declared = { tools: uniqueKeys(policy.tools, "tool need", fixtureKey), policy: uniqueKeys(policy.policy, "policy need", fixtureKey, 0) };
  const e = record(JSON.parse(contents[1]), "entry");
  if (e.format !== "oi-skill-entry-v1") throw new Error("Unsupported skill entry format");
  const sections = array(e.sections, "entry sections", 1, 12).map(input => {
    const s = record(input, "section");
    const tool = text(s.tool, "entry tool", fixtureKey);
    if (!declared.tools.includes(tool)) throw new Error("Undeclared fixture tool");
    if (!Number.isSafeInteger(s.limit) || Number(s.limit) < 1 || Number(s.limit) > 100) throw new Error("Invalid section limit");
    const where = s.where === undefined ? undefined : record(s.where, "section filter");
    return { heading: text(s.heading, "section heading"), tool, fields: uniqueKeys(s.fields, "render field", fieldKey), limit: Number(s.limit),
      ...(where ? { where: { field: text(where.field, "filter field", fieldKey), equals: text(where.equals, "filter value") } } : {}) };
  });
  const tests = array(JSON.parse(contents[2]), "plugin tests").map(fixture);
  if (new Set(tests.map(t => t.id)).size !== tests.length) throw new Error("Duplicate fixture test ID");
  for (const test of tests) if (Object.keys(test.tools).some(name => !declared.tools.includes(name))) throw new Error("Undeclared tool in plugin tests");
  const plugin: LoadedSkillPlugin = freeze({ manifest: { format: "oi-skill-v1", id, version: ver, entry: "entry.json", tests: "tests.json", needs: declared,
    signature: checkedSignature },
    entry: { format: "oi-skill-entry-v1", title: text(e.title, "entry title"), sections }, tests,
    contentHash: digest });
  if (checkedSignature.algorithm === "ed25519") owner!.acceptPluginVersion(checkedSignature.publisher, id, ver, digest);
  loaded.set(plugin, { policy: owner });
  return plugin;
}

export class PluginSkillRegistry {
  readonly #plugins = new Map<string, LoadedSkillPlugin>();
  register(plugin: LoadedSkillPlugin) {
    assertUsable(plugin);
    const key = `${plugin.manifest.id}@${plugin.manifest.version}`;
    if (this.#plugins.has(key)) throw new Error("Plugin version already registered");
    this.#plugins.set(key, plugin);
  }
  get(id: string, version: string): LoadedSkillPlugin | undefined { const item = this.#plugins.get(`${id}@${version}`); if (item) assertUsable(item); return item; }
  list(): readonly LoadedSkillPlugin[] { return [...this.#plugins.values()]; }
}

export function runPluginFixture(plugin: LoadedSkillPlugin, data: PluginFixture, enabledPolicies: ReadonlySet<string>) {
  assertUsable(plugin);
  if (plugin.manifest.needs.policy.some(key => !enabledPolicies.has(key))) throw new Error("Missing declared fixture policy");
  const cache = new Map<string, RecordRow[]>();
  const result = [plugin.entry.title];
  let fixtureSteps = 0;
  for (const section of plugin.entry.sections) {
    let source = cache.get(section.tool);
    if (!source) {
      if (!Object.hasOwn(data.tools, section.tool)) throw new Error(`Missing fixture for ${section.tool}`);
      source = rows(data.tools[section.tool]); cache.set(section.tool, source);
    }
    const selected = section.where ? source.filter(row => Object.hasOwn(row, section.where!.field) && row[section.where!.field] === section.where!.equals) : source;
    const lines = selected.slice(0, section.limit).map(row => section.fields.map(field => Object.hasOwn(row, field) ? row[field] : "").filter(Boolean).join(" — ")).filter(Boolean);
    result.push(`\n${section.heading}`, ...lines.map(line => `- ${line}`));
    fixtureSteps += 1 + lines.length;
  }
  return { text: result.join("\n"), fixtureSteps };
}

export function comparePluginVersions(lab: SkillLab, baseline: LoadedSkillPlugin, candidate: LoadedSkillPlugin,
  episodes: readonly PluginFixture[], enabledPolicies: ReadonlySet<string>) {
  if (baseline.manifest.id !== candidate.manifest.id || baseline.manifest.version === candidate.manifest.version) throw new Error("Compare distinct versions of one skill");
  const arm = (plugin: LoadedSkillPlugin, ep: PluginFixture) => {
    const log = new OrchestraEventLog(`${plugin.manifest.id}@${plugin.manifest.version}:${ep.id}`);
    log.append({ kind: "run.started", timestampMs: 0, payload: { initialAgentId: "plugin-fixture" } });
    try {
      const { text, fixtureSteps } = runPluginFixture(plugin, ep, enabledPolicies);
      log.append({ kind: "run.completed", timestampMs: fixtureSteps, payload: { wallTimeMs: fixtureSteps, finalOutput: text } });
    } catch { log.append({ kind: "run.failed", timestampMs: 0, payload: { reason: "Fixture requirements not met" } }); }
    return log.events();
  };
  return lab.compareSkillVersions(`${baseline.manifest.id}@${baseline.manifest.version}`, `${candidate.manifest.id}@${candidate.manifest.version}`,
    episodes.map(ep => ({ episodeId: ep.id, baselineEvents: arm(baseline, ep), candidateEvents: arm(candidate, ep),
      checkers: [Checkers.completedStatus(), ...ep.expectContains.map(Checkers.outputIncludes)] })));
}
