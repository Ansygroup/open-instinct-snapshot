import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { OwnerPolicyStore, type OwnerPolicyAuditEntry } from "@open-instinct/owner-policy";
import { JsonlOutcomeJournal, OutcomeLedger } from "../src/index.js";

it("restores settings, scoped expiry, revoke, overrides and waivers from snapshot plus audit tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "policy-snap-"));
  try {
    const journal = new JsonlOutcomeJournal(dir);
    let now = 10;
    const sink = (entry: OwnerPolicyAuditEntry) => journal.append([{ kind: "audit", entry }]);
    const policy = new OwnerPolicyStore({ nowMs: () => now, auditSink: sink });
    policy.updateSettings({ regretModel: { vetoThreshold: .41 } });
    policy.setToolOverride("fixture", "require_approval");
    const rule = policy.addScopedRule({ label: "A fixture rule", effect: "block", ttlMs: 50, scope: { action: "fixture" } });
    const ledger = new OutcomeLedger({ journal });
    ledger.openTask({ taskId: "task", ownerId: "owner", requestText: "fixture" });
    journal.writeSnapshot();
    now += 1;
    policy.revokeRule(rule.ruleId);
    policy.setTaskVerificationRequired("task", false);
    policy.setApiNetworkExposure(true);
    policy.setActionOverride("different", "block");
    const restartedLedger = new OutcomeLedger({ journal: new JsonlOutcomeJournal(dir) });
    const history = restartedLedger.auditRecords().filter((e): e is OwnerPolicyAuditEntry => "changeKind" in e);
    const restarted = new OwnerPolicyStore({ replayAudit: history, auditSink: sink, nowMs: () => now });
    expect(restarted.getAuditLog()).toEqual(policy.getAuditLog());
    expect(restarted.settings).toEqual(policy.settings);
    expect(restarted.listRules()).toEqual(policy.listRules());
    expect(restarted.requiresTaskVerification("task")).toBe(false);
    expect(restarted.allowsApiNetworkExposure()).toBe(true);
    expect(restartedLedger.getTask("task")?.requestText).toBe("fixture");
    expect(restarted.addScopedRule({ label: "New rule", effect: "block", scope: {} }).ruleId).not.toBe(rule.ruleId);
  } finally { rmSync(dir, { force: true, recursive: true }); }
});

it("full replay checksums every snapshot, including prefixes skipped by the latest checkpoint", () => {
  const dir = mkdtempSync(join(tmpdir(), "all-snap-checksums-"));
  try {
    const journal = new JsonlOutcomeJournal(dir);
    const ledger = new OutcomeLedger({ journal });
    const task = ledger.openTask({ ownerId: "owner", requestText: "checksum fixture" }).task;
    journal.writeSnapshot();
    ledger.addEvidence(task.taskId, { kind: "test_output", summary: "tail" });
    journal.writeSnapshot();
    const first = join(dir, "snapshot-000000000001.json");
    writeFileSync(first, readFileSync(first, "utf8").replace("checksum fixture", "tampered fixture"));
    expect(() => [...journal.replay()]).not.toThrow();
    expect(() => [...journal.replay({ full: true })]).toThrow(/snapshot digest mismatch/);
  } finally { rmSync(dir, { force: true, recursive: true }); }
});

it("detects valid-JSON tampering in both the snapshot and checksummed tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "damage-snap-"));
  try {
    const journal = new JsonlOutcomeJournal(dir);
    const ledger = new OutcomeLedger({ journal });
    const task = ledger.openTask({ ownerId: "owner", requestText: "original" }).task;
    journal.writeSnapshot();
    ledger.addEvidence(task.taskId, { kind: "test_output", summary: "original" });
    const tail = join(dir, "000000000002.jsonl");
    const contents = readFileSync(tail, "utf8");
    writeFileSync(tail, contents.replace("original", "tampered"));
    expect(() => [...journal.replay()]).toThrow(/segment digest/);
    writeFileSync(tail, contents);
    const snapshot = join(dir, "snapshot-000000000001.json");
    writeFileSync(snapshot, readFileSync(snapshot, "utf8").replace("original", "tampered"));
    expect(() => [...journal.replay()]).toThrow(/snapshot digest/);
    expect(() => [...journal.replay({ full: true })]).toThrow(/snapshot digest/);
  } finally { rmSync(dir, { force: true, recursive: true }); }
});
