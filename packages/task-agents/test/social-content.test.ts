import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { PersonalAssistant } from "@open-instinct/personal-assistant";
import { DraftOnlySocialService } from "../src/social-content.js";

const directories: string[] = [];
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "oi-social-draft-"));
  directories.push(directory);
  let now = 10_000;
  const nowMs = () => now;
  const ownerPolicy = new OwnerPolicyStore({ nowMs });
  const assistant = new PersonalAssistant({ directory, ownerId: "owner-fixture", nowMs, approvalTtlMs: 60_000 });
  const ledger = new OutcomeLedger({ nowMs, ownerPolicy });
  const service = new DraftOnlySocialService(assistant, ownerPolicy, ledger, { nowMs });
  return { assistant, ownerPolicy, ledger, service, advance: (ms: number) => { now += ms; } };
}
const draft = {
  id: "draft-ig-1",
  platform: "instagram" as const,
  calendarSlot: "Synthetic week slot one",
  workingTitle: "One verified local workflow change",
  hooks: ["What did a local fixture actually prove?", "A smaller check caught the issue first."],
  script: "Open with the question. Show only supplied evidence. End with one takeaway and a review prompt.",
};
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

it("keeps a social draft private until explicit approval, then records only a fake receipt", async () => {
  const { assistant, ledger, service } = fixture();
  service.createDraft(draft);
  const request = service.requestPostApproval("instagram", draft.id);
  expect(request).toMatchObject({ status: "pending", platform: "instagram", draftId: draft.id, policyEffect: "require_approval" });
  expect(service.fakeCalls()).toEqual([]);
  await expect(service.publishApproved(request.approvalId)).rejects.toThrow(/approval/i);
  expect(service.fakeCalls()).toEqual([]);
  expect(assistant.snapshot().approvals.find(item => item.id === request.approvalId)?.status).toBe("pending");

  service.approvePost(request.approvalId);
  const receipt = await service.publishApproved(request.approvalId) as { kind: string; idempotencyKey: string };
  expect(receipt.kind).toBe("data_share");
  expect(service.fakeReceipts()).toHaveLength(1);
  expect(service.fakeCalls()).toHaveLength(1);
  expect(service.fakeCalls()[0]?.action).toMatchObject({ kind: "data_share", recipient: `fixture:instagram:${draft.id}` });
  expect(service.fakeCalls()[0]?.action.kind === "data_share" && service.fakeCalls()[0].action.exactData).toContain(draft.script);
  expect(await service.publishApproved(request.approvalId)).toEqual(receipt);
  expect(service.fakeCalls()).toHaveLength(1);
  expect(ledger.auditRecords().some(row => "kind" in row && row.kind === "social.post.fake_receipt")).toBe(true);
  assistant.close();
});

it("honors owner-policy blocks and refuses to substitute a standing grant for approval", () => {
  const { assistant, ownerPolicy, service } = fixture();
  ownerPolicy.addScopedRule({
    ruleId: "block-fixture-post",
    label: "Block fixture publishing",
    effect: "block",
    scope: { toolName: "social-post", action: "publish", targetPrefix: "fixture:instagram:" },
    actor: "owner-fixture",
  });
  service.createDraft(draft);
  expect(() => service.requestPostApproval("instagram", draft.id)).toThrow(/blocks/);
  expect(assistant.snapshot().approvals).toEqual([]);
  assistant.close();
});

it("rejects accessor, unknown, and sparse draft fields before capturing them", () => {
  const { assistant, service } = fixture();
  let getterWasCalled = false;
  const accessorDraft = { ...draft };
  Object.defineProperty(accessorDraft, "script", { enumerable: true, configurable: true, get() { getterWasCalled = true; return "unexpected"; } });
  expect(() => service.createDraft(accessorDraft as Parameters<typeof service.createDraft>[0])).toThrow(/accessor fields/);
  expect(getterWasCalled).toBe(false);
  expect(() => service.createDraft({ ...draft, unexpected: "field" } as Parameters<typeof service.createDraft>[0])).toThrow(/unknown or accessor fields/);
  expect(() => service.createDraft({ ...draft, hooks: new Array(1) } as Parameters<typeof service.createDraft>[0])).toThrow(/plain hook options/);
  assistant.close();
});

it("does not accept a pre-existing exact grant as a replacement for an explicit post approval", () => {
  const { assistant, service } = fixture();
  service.createDraft(draft);
  const exactData = JSON.stringify({ platform: draft.platform, draftId: draft.id, calendarSlot: draft.calendarSlot,
    workingTitle: draft.workingTitle, hooks: draft.hooks, script: draft.script });
  assistant.createExactGrant({ id: "fixture-grant", label: "Fixture only", action: {
    kind: "data_share", recipient: `fixture:instagram:${draft.id}`, exactData,
  }, expiresAtMs: 50_000 });
  expect(() => service.requestPostApproval("instagram", draft.id)).toThrow(/explicit approval/);
  expect(assistant.snapshot().approvals).toEqual([]);
  assistant.close();
});
