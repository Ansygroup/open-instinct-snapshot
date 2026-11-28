import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { loadSkillPlugin, runPluginFixture, skillSignaturePayload } from "../src/index.js";
const sample = (ver: string) => fileURLToPath(new URL(`../samples/meeting-notes/${ver}`, import.meta.url));
function signed(dir: string, ver: string, key: KeyObject) {
  cpSync(sample(ver), dir, { recursive: true });
  const path = join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.signature = { algorithm: "ed25519", publisher: "fixture-publisher", keyId: "test-key", value: null };
  manifest.signature.value = sign(null, skillSignaturePayload(manifest, readFileSync(join(dir, "entry.json"), "utf8"), readFileSync(join(dir, "tests.json"), "utf8")), key).toString("base64url");
  writeFileSync(path, JSON.stringify(manifest));
}
it("requires owner approval and detects modified manifests and swapped entry bytes", () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-signature-"));
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    signed(root, "1.0.0", privateKey);
    const policy = new OwnerPolicyStore();
    expect(() => loadSkillPlugin(root, { ownerPolicy: policy })).toThrow(/Untrusted/);
    policy.approvePluginPublisherKey("fixture-publisher", "test-key", publicKey.export({ type: "spki", format: "pem" }).toString());
    expect(loadSkillPlugin(root, { mode: "trusted", ownerPolicy: policy }).manifest.version).toBe("1.0.0");
    const path = join(root, "manifest.json"), original = readFileSync(path, "utf8");
    writeFileSync(path, original.replace("fixture.read", "fixture.other"));
    expect(() => loadSkillPlugin(root, { ownerPolicy: policy })).toThrow(/verification failed/);
    writeFileSync(path, original);
    writeFileSync(join(root, "entry.json"), readFileSync(join(sample("1.1.0"), "entry.json")));
    expect(() => loadSkillPlugin(root, { ownerPolicy: policy })).toThrow(/verification failed/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("replays version high-water marks, rejects signed downgrades and enforces revocation after load", () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-replay-"));
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const a = join(root, "a"), b = join(root, "b");
    signed(a, "1.0.0", privateKey); signed(b, "1.1.0", privateKey);
    const policy = new OwnerPolicyStore();
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    policy.approvePluginPublisherKey("fixture-publisher", "test-key", pem);
    loadSkillPlugin(a, { ownerPolicy: policy }); loadSkillPlugin(b, { ownerPolicy: policy });
    const restored = new OwnerPolicyStore({ replayAudit: policy.getAuditLog() });
    expect(() => loadSkillPlugin(a, { ownerPolicy: restored })).toThrow(/rollback/);
    const plugin = loadSkillPlugin(b, { ownerPolicy: restored });
    restored.revokePluginPublisherKey("fixture-publisher", "test-key");
    expect(() => runPluginFixture(plugin, plugin.tests[0]!, new Set(["fixture.read"]))).toThrow(/revoked/);
    expect(() => restored.approvePluginPublisherKey("fixture-publisher", "alias", pem)).toThrow(/revoked/);
    expect(() => loadSkillPlugin(b, { ownerPolicy: new OwnerPolicyStore({ replayAudit: restored.getAuditLog() }) })).toThrow(/revoked/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
it("permits unsigned fixture packages only while the owner allows them", () => {
  const ownerPolicy = new OwnerPolicyStore();
  expect(loadSkillPlugin(sample("1.0.0"), { mode: "fixture", ownerPolicy })).toBeTruthy();
  expect(() => loadSkillPlugin(sample("1.0.0"), { mode: "trusted", ownerPolicy })).toThrow(/Unsigned/);
  ownerPolicy.setPluginSignaturesRequired(true);
  expect(() => loadSkillPlugin(sample("1.0.0"), { ownerPolicy })).toThrow(/Unsigned/);
});
