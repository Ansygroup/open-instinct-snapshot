// Copyright (c) the project owner
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { OutcomeLedger } from "@open-instinct/outcome-ledger";
import type { CatalogResponse } from "./index.js";

export const PLACEHOLDER_OWNER_TOKEN = "LOCAL_OWNER_TOKEN_PLACEHOLDER";
export type OwnerChoice = "approve" | "reject";
export type OwnerTarget = { type: "approval"; id: string } | { type: "skill"; id: string; taskId: string };
export interface OwnerDecisionOptions {
  readonly ledger: OutcomeLedger;
  readonly ownerId: string;
  readonly getPending: (type: OwnerTarget["type"], id: string) => OwnerTarget | undefined;
  readonly commitSkill?: (target: Extract<OwnerTarget, { type: "skill" }>, choice: OwnerChoice, ownerId: string) => void;
  readonly nowMs?: () => number;
  readonly ttlMs?: number;
}
const digest = (value: string) => createHash("sha256").update(value).digest();
const identity = (target: Pick<OwnerTarget, "type" | "id">) => JSON.stringify([target.type, target.id]);
const bound = (target: OwnerTarget) => JSON.stringify([identity(target), target.type === "skill" ? target.taskId : null]);
const reject = (status: number, error: string): CatalogResponse => ({ status, body: { error } });

/** Local single-owner decision boundary. Challenges are short-lived and never restored; accepted approvals are replayed. */
export class OwnerDecisionService {
  readonly #expected: Buffer;
  readonly #challenges = new Map<string, { binding: string; choice: OwnerChoice; expiry: number }>();
  readonly #decisions = new Map<string, OwnerChoice>();
  readonly #now: () => number;
  readonly #ttl: number;
  constructor(token: string, private readonly options: OwnerDecisionOptions) {
    if (!token || /\s/.test(token) || !options.ownerId.trim()) throw new Error("Invalid owner authentication configuration");
    this.#expected = digest(token);
    this.#now = options.nowMs ?? Date.now;
    this.#ttl = options.ttlMs ?? 30_000;
    if (!Number.isSafeInteger(this.#ttl) || this.#ttl < 1 || this.#ttl > 60_000) throw new Error("Invalid owner nonce TTL");
    for (const entry of options.ledger.auditRecords()) {
      if (!("kind" in entry) || entry.actor !== options.ownerId) continue;
      if (entry.kind === "owner.decision" && typeof entry.details.id === "string" &&
          (entry.details.choice === "approve" || entry.details.choice === "reject")) {
        this.#decisions.set(identity({ type: "approval", id: entry.details.id }), entry.details.choice);
      }
      if (entry.kind === "skill.owner_decision" && typeof entry.details.proposalId === "string") {
        this.#decisions.set(identity({ type: "skill", id: entry.details.proposalId }), entry.details.decision === "promote" ? "approve" : "reject");
      }
    }
  }

  getDecision(type: OwnerTarget["type"], id: string): OwnerChoice | undefined { return this.#decisions.get(identity({ type, id })); }

  handle(mode: "challenge" | "decision", ownerToken: string | undefined, input: unknown): CatalogResponse {
    if (!timingSafeEqual(digest(ownerToken ?? ""), this.#expected)) return reject(401, "Owner authentication required");
    if (!input || typeof input !== "object" || Array.isArray(input)) return reject(400, "Invalid decision request");
    const { type, id, choice, nonce } = input as Record<string, unknown>;
    if ((type !== "approval" && type !== "skill") || typeof id !== "string" || !id || id.length > 200 ||
      (choice !== "approve" && choice !== "reject")) return reject(400, "Invalid decision request");
    const target = this.options.getPending(type, id);
    if (this.getDecision(type, id)) return reject(409, "Decision already recorded");
    if (!target || target.type !== type || target.id !== id || (type === "skill" && !this.options.commitSkill)) return reject(404, "Pending decision not found");
    const now = this.#now();
    if (mode === "challenge") {
      for (const [key, value] of this.#challenges) if (value.expiry <= now) this.#challenges.delete(key);
      if (this.#challenges.size >= 512) return reject(429, "Too many outstanding owner challenges");
      const nonce = randomBytes(24).toString("base64url");
      const expiresAtMs = now + this.#ttl;
      this.#challenges.set(nonce, { binding: bound(target), choice, expiry: expiresAtMs });
      return { status: 200, body: { nonce, expiresAtMs } };
    }
    if (typeof nonce !== "string" || !/^[\w-]{32}$/.test(nonce)) return reject(400, "Owner challenge required");
    const challenge = this.#challenges.get(nonce);
    if (!challenge) return reject(409, "Unknown or consumed owner challenge");
    if (now >= challenge.expiry) { this.#challenges.delete(nonce); return reject(410, "Owner challenge expired"); }
    if (challenge.binding !== bound(target) || challenge.choice !== choice) return reject(409, "Challenge does not match this decision");
    this.#challenges.delete(nonce);
    try {
      const details = { type, id, choice, nonceDigest: digest(nonce).toString("hex"), expiresAtMs: challenge.expiry };
      this.options.ledger.recordAudit({ kind: type === "skill" ? "owner.skill_authorized" : "owner.decision", atMs: now, actor: this.options.ownerId, details });
      if (target.type === "skill") this.options.commitSkill!(target, choice, this.options.ownerId);
      this.#decisions.set(identity(target), choice);
      return { status: 200, body: { ok: true } };
    } catch { return reject(409, "Decision could not be committed; refresh before retrying"); }
  }
}
