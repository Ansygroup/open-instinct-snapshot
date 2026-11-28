// Copyright (c) the project owner
import { createHash } from "node:crypto";
import { FakeExternalSender } from "@open-instinct/personal-assistant";
import type { PersonalAssistant } from "@open-instinct/personal-assistant";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { exactExternalActionHash } from "@open-instinct/owner-policy";

export type SocialPlatform = "instagram" | "youtube";
export interface SocialDraft {
  readonly id: string;
  readonly platform: SocialPlatform;
  readonly calendarSlot: string;
  readonly workingTitle: string;
  readonly hooks: readonly string[];
  readonly script: string;
}
export interface PostApprovalRequest {
  readonly approvalId: string;
  readonly status: "pending";
  readonly platform: SocialPlatform;
  readonly draftId: string;
  readonly contentSha256: string;
  readonly policyEffect: "allow_autonomous" | "require_approval";
}
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,70}$/;
function text(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || /\0/.test(value)) throw new TypeError(`Invalid ${label}`);
  return value.trim();
}
function normalizeDraft(input: SocialDraft): SocialDraft {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) throw new TypeError("Invalid social draft");
  const allowed = new Set(["id", "platform", "calendarSlot", "workingTitle", "hooks", "script"]);
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = typeof key === "string" ? Object.getOwnPropertyDescriptor(input, key) : undefined;
    if (typeof key !== "string" || !allowed.has(key) || !descriptor || !descriptor.enumerable || !("value" in descriptor)) {
      throw new TypeError("Social draft contains unknown or accessor fields");
    }
  }
  if (input.platform !== "instagram" && input.platform !== "youtube") throw new TypeError("Unsupported draft platform");
  const id = text(input.id, "draft ID", 71);
  if (!ID.test(id)) throw new TypeError("Invalid draft ID");
  if (!Array.isArray(input.hooks) || Object.getPrototypeOf(input.hooks) !== Array.prototype || input.hooks.length < 1 || input.hooks.length > 5 ||
      Reflect.ownKeys(input.hooks).length !== input.hooks.length + 1) throw new TypeError("A draft needs one to five plain hook options");
  const hooks = Array.from({ length: input.hooks.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input.hooks, String(index));
    if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) throw new TypeError("Hook options must be plain values");
    return text(descriptor.value, `hook ${index + 1}`, 500);
  });
  const draft = Object.freeze({
    id,
    platform: input.platform,
    calendarSlot: text(input.calendarSlot, "calendar slot", 200),
    workingTitle: text(input.workingTitle, "working title", 200),
    hooks: Object.freeze(hooks),
    script: text(input.script, "script", 12_000),
  });
  const serialized = JSON.stringify(draft);
  if (serialized.length > 28_000) throw new TypeError("Social draft exceeds the fake approval payload ceiling");
  return draft;
}

/**
 * Local draft and approval wrapper. Its only effect adapter is a private in-memory fake receiver;
 * the code has no platform client, account reader, scheduler, or network call path.
 */
export class DraftOnlySocialService {
  readonly #drafts = new Map<string, SocialDraft>();
  readonly #approvalToDraft = new Map<string, string>();
  readonly #fakeSender: FakeExternalSender;
  constructor(
    private readonly assistant: PersonalAssistant,
    private readonly ownerPolicy: OwnerPolicyStore,
    private readonly ledger: OutcomeLedger,
    options: { readonly nowMs?: () => number } = {},
  ) {
    this.#clock = options.nowMs;
    this.#fakeSender = new FakeExternalSender(options.nowMs);
  }

  createDraft(input: SocialDraft): SocialDraft {
    const draft = normalizeDraft(input);
    const key = `${draft.platform}:${draft.id}`;
    if (this.#drafts.has(key)) throw new Error("Social draft already exists");
    this.#drafts.set(key, draft);
    const digest = createHash("sha256").update(JSON.stringify(draft)).digest("hex");
    this.ledger.recordAudit({
      kind: "social.draft.created",
      atMs: this.#now(),
      actor: this.assistant.snapshot().ownerId,
      details: { platform: draft.platform, draftId: draft.id, contentSha256: digest, status: "draft-only" },
    });
    return structuredClone(draft);
  }

  requestPostApproval(platform: SocialPlatform, draftId: string): PostApprovalRequest {
    const key = `${platform}:${text(draftId, "draft ID", 71)}`;
    const draft = this.#drafts.get(key);
    if (!draft) throw new Error("Unknown local draft");
    const ownerId = this.assistant.snapshot().ownerId;
    const recipient = `fixture:${platform}:${draft.id}`;
    const policy = this.ownerPolicy.evaluate({
      toolName: "social-post",
      action: "publish",
      principalId: ownerId,
      target: recipient,
      subsystemDefault: "require_approval",
    });
    if (policy.effect === "block") throw new Error("Owner policy blocks this draft effect");
    const exactData = JSON.stringify({ platform: draft.platform, draftId: draft.id, calendarSlot: draft.calendarSlot,
      workingTitle: draft.workingTitle, hooks: draft.hooks, script: draft.script });
    const exactAction = { kind: "data_share" as const, recipient, exactData };
    const actionHash = exactExternalActionHash(exactAction);
    const hasActiveGrant = this.assistant.snapshot().grants.some(grant => grant.actionHash === actionHash &&
      grant.revokedAtMs === undefined && this.#now() < grant.expiresAtMs);
    if (hasActiveGrant) throw new Error("Draft publication requires explicit approval; standing grants are not accepted");
    const approval = this.assistant.requestExternalAction(
      exactAction,
      { id: `social-${draft.platform}-${draft.id}` },
    );
    if (approval.status !== "pending" || approval.authorization !== "explicit") throw new Error("Social posting requires a fresh explicit owner approval");
    this.#approvalToDraft.set(approval.id, key);
    const digest = createHash("sha256").update(exactData).digest("hex");
    this.ledger.recordAudit({
      kind: "social.post.approval_requested",
      atMs: this.#now(),
      actor: ownerId,
      details: { approvalId: approval.id, platform, draftId: draft.id, contentSha256: digest, policyEffect: policy.effect },
    });
    return Object.freeze({ approvalId: approval.id, status: "pending", platform, draftId: draft.id,
      contentSha256: digest, policyEffect: policy.effect });
  }

  approvePost(approvalId: string) {
    const id = text(approvalId, "approval ID", 96);
    if (!this.#approvalToDraft.has(id)) throw new Error("Unknown local social approval");
    return this.assistant.approveAction(id);
  }

  async publishApproved(approvalId: string): Promise<unknown> {
    const id = text(approvalId, "approval ID", 96);
    const key = this.#approvalToDraft.get(id);
    if (!key) throw new Error("Unknown local social approval");
    const draft = this.#drafts.get(key);
    const approval = this.assistant.snapshot().approvals.find(row => row.id === id);
    const expectedData = draft ? JSON.stringify({ platform: draft.platform, draftId: draft.id, calendarSlot: draft.calendarSlot,
      workingTitle: draft.workingTitle, hooks: draft.hooks, script: draft.script }) : "";
    if (!draft || !approval || approval.action.kind !== "data_share" || approval.action.recipient !== `fixture:${draft.platform}:${draft.id}` || approval.action.exactData !== expectedData) {
      throw new Error("Approval does not match the exact local draft");
    }
    const policy = this.ownerPolicy.evaluate({
      toolName: "social-post",
      action: "publish",
      principalId: this.assistant.snapshot().ownerId,
      target: approval.action.recipient,
      subsystemDefault: "require_approval",
    });
    if (policy.effect === "block") throw new Error("Owner policy blocks this draft effect");
    const receipt = await this.assistant.executeApprovedAction(id, this.#fakeSender);
    this.ledger.recordAudit({
      kind: "social.post.fake_receipt",
      atMs: this.#now(),
      actor: this.assistant.snapshot().ownerId,
      details: { approvalId: id, platform: draft.platform, draftId: draft.id, receiptRecorded: true },
    });
    return receipt;
  }

  fakeReceipts() { return this.#fakeSender.receipts; }
  fakeCalls() { return this.#fakeSender.calls; }

  #now(): number {
    const atMs = this.#nowMs();
    if (!Number.isSafeInteger(atMs) || atMs < 0) throw new TypeError("Invalid social workflow timestamp");
    return atMs;
  }
  #nowMs(): number { return this.#clock?.() ?? Date.now(); }
  readonly #clock?: () => number;
}
