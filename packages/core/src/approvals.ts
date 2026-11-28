/**
 * Owner approvals. When the policy engine says "ask", the runtime creates an
 * approval, texts the owner a one-line summary with a short token, and the owner
 * replies "yes" or "no". Tokens are short and avoid look-alike characters because
 * people type them on phones.
 *
 * A reply that names the token always counts. A bare "yes" or "no" counts only when it
 * is unambiguous: exactly one approval is pending, the text is a short plain verdict,
 * and either the approval is low stakes (raised by the owner, no money), the owner used
 * an explicit verb ("approve", "deny"), or the approval text is the last thing the agent
 * said to the owner. The last rule is what stops "sure" to a weather question from
 * approving a partner's hotel booking.
 */
import { randomInt } from "node:crypto";
import { parseApprovalVerdict } from "@open-instinct/language-ux";
import type { StateDir } from "./state.js";
import type { Approval } from "./types.js";

const FILE = "approvals.json";
const CONTEXT_FILE = "approvals-context.json";
const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000;
const TOKEN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const TOKEN_LENGTH = 4;
/** A bare verdict may be at most this many words ("yes please", "no thanks"). */
const BARE_MAX_WORDS = 3;

/** Words that mean yes or no on their own. Safe to accept without a token. */
const STRICT_YES = ["yes", "y", "yep", "approve", "approved", "confirm", "confirmed", "go ahead", "do it", "book it"];
const STRICT_NO = ["no", "n", "nope", "nah", "deny", "denied", "decline", "declined", "reject", "rejected", "don't", "dont"];
/** Casual words that often answer something else. Accepted only next to a token. */
const CASUAL_YES = ["yeah", "yea", "ok", "okay", "sure", "go"];
const CASUAL_NO = ["cancel", "stop"];
/** Verbs that can only be about an approval. */
const EXPLICIT_VERBS = new Set(["approve", "approved", "confirm", "confirmed", "deny", "denied", "decline", "declined", "reject", "rejected"]);
const FILLER = new Set(["please", "pls", "thanks", "thank", "you", "ty", "thx", "that", "it", "is", "fine", "ok", "okay", "sure", "do", "go", "ahead", "book"]);

const YES_WORDS = [...STRICT_YES, ...CASUAL_YES];
const NO_WORDS = [...STRICT_NO, ...CASUAL_NO];

export interface ApprovalMatch {
  approval: Approval;
  approved: boolean;
  /** Text left over once the verdict and token are removed, for the conversation to handle. */
  remainder: string;
}

function newToken(): string {
  let t = "";
  for (let i = 0; i < TOKEN_LENGTH; i++) t += TOKEN_ALPHABET[randomInt(TOKEN_ALPHABET.length)];
  return t;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Classify a reply. The default reading takes the first word, so "yes please book it" is a
 * yes; `strict` accepts only a short plain verdict built from unambiguous words, so "go to
 * the gym", "cancel my 3pm" and "sure" are not verdicts.
 */
export function parseYesNo(text: string, opts: { strict?: boolean } = {}): boolean | undefined {
  const t = normalize(text);
  if (!t) return undefined;
  const yes = opts.strict ? STRICT_YES : YES_WORDS;
  const no = opts.strict ? STRICT_NO : NO_WORDS;
  if (yes.includes(t)) return true;
  if (no.includes(t)) return false;
  const words = t.split(" ");
  if (opts.strict) {
    if (words.length > BARE_MAX_WORDS) return undefined;
    if (!words.slice(1).every((w) => FILLER.has(w))) return undefined;
  }
  const first = words[0] ?? "";
  if (yes.includes(first)) return true;
  if (no.includes(first)) return false;
  return undefined;
}

/** True when the text uses a verb that can only refer to an approval. */
export function hasExplicitVerb(text: string): boolean {
  return normalize(text).split(" ").some((w) => EXPLICIT_VERBS.has(w));
}

/** Everything after the verdict words and filler at the start of the text, trimmed of punctuation. */
function remainderOf(text: string): string {
  const words = text.trim().split(/\s+/);
  let i = 0;
  while (i < words.length) {
    const w = normalize(words[i] ?? "");
    if (!w) {
      i++;
      continue;
    }
    if (YES_WORDS.includes(w) || NO_WORDS.includes(w) || FILLER.has(w) || w === "and") {
      i++;
      continue;
    }
    break;
  }
  return words
    .slice(i)
    .join(" ")
    .replace(/^[\s,.;:!-]+/, "")
    .trim();
}

export class ApprovalStore {
  private readonly state: StateDir;
  private readonly now: () => Date;
  private readonly ttlMs: number;

  constructor(state: StateDir, opts: { now?: () => Date; ttlMs?: number } = {}) {
    this.state = state;
    this.now = opts.now ?? (() => new Date());
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
  }

  private load(): Approval[] {
    const raw = this.state.readJson<unknown>(FILE, []);
    return Array.isArray(raw) ? (raw as Approval[]) : [];
  }

  private save(list: Approval[]): void {
    // Keep the file small: resolved and expired approvals older than a week are dropped.
    const cutoff = this.now().getTime() - 7 * 24 * 60 * 60 * 1000;
    const kept = list.filter((a) => a.status === "pending" || Date.parse(a.createdAt) >= cutoff);
    this.state.writeJson(FILE, kept);
  }

  /** Mark pending approvals past their expiry. Returns the updated list. */
  private sweep(list: Approval[]): Approval[] {
    const t = this.now().getTime();
    let changed = false;
    for (const a of list) {
      if (a.status === "pending" && Date.parse(a.expiresAt) <= t) {
        a.status = "expired";
        changed = true;
      }
    }
    if (changed) this.save(list);
    return list;
  }

  create(input: Omit<Approval, "token" | "createdAt" | "expiresAt" | "status">): Approval {
    const list = this.sweep(this.load());
    const now = this.now();
    let token = newToken();
    while (list.some((a) => a.token === token && a.status === "pending")) token = newToken();
    const approval: Approval = {
      ...input,
      token,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.ttlMs).toISOString(),
      status: "pending",
    };
    list.push(approval);
    this.save(list);
    return { ...approval };
  }

  get(token: string): Approval | undefined {
    const found = this.sweep(this.load()).find((a) => a.token === token.toUpperCase());
    return found ? { ...found } : undefined;
  }

  pending(): Approval[] {
    return this.sweep(this.load())
      .filter((a) => a.status === "pending")
      .map((a) => ({ ...a }));
  }

  /** The pending approval, if any, that matches the same conversation, tool and arguments. */
  findPending(match: { conversationKey: string; toolName?: string; argsHash?: string }): Approval | undefined {
    return this.pending().find((a) => a.conversationKey === match.conversationKey && a.toolName === match.toolName && a.argsHash === match.argsHash && a.toolName !== undefined);
  }

  resolve(token: string, approved: boolean): Approval | undefined {
    const list = this.sweep(this.load());
    const a = list.find((x) => x.token === token.toUpperCase());
    if (!a || a.status !== "pending") return a ? { ...a } : undefined;
    a.status = approved ? "approved" : "denied";
    this.save(list);
    if (this.promptedToken() === a.token) this.clearPrompted();
    return { ...a };
  }

  // -------------------------------------------------------------------------
  // Conversation context: what did the agent last say to the owner?
  // -------------------------------------------------------------------------

  /** Record that the approval text for `token` was the last message sent to the owner. */
  markPrompted(token: string): void {
    this.state.writeJson(CONTEXT_FILE, { token: token.toUpperCase(), at: this.now().toISOString() });
  }

  /** Record that the agent said something else to the owner, so a bare reply is no longer about an approval. */
  clearPrompted(): void {
    if (this.state.exists(CONTEXT_FILE)) this.state.writeJson(CONTEXT_FILE, {});
  }

  /** The token whose approval text was the last thing the agent sent to the owner, if any. */
  promptedToken(): string | undefined {
    const raw = this.state.readJson<{ token?: unknown }>(CONTEXT_FILE, {});
    return typeof raw.token === "string" && raw.token ? raw.token : undefined;
  }

  /**
   * Interpret an owner reply. "yes A7K3" or "no, A7K3" names the approval and the rest of
   * the text is returned as `remainder`. A bare "yes" or "no" is accepted only when exactly
   * one approval is pending and the reply cannot be about anything else (see the file
   * header). Returns undefined when the text is not an approval reply.
   */
  matchReply(text: string): ApprovalMatch | undefined {
    const pending = this.pending();
    if (pending.length === 0) return undefined;

    const cleanUpper = text.replace(/[\u200E\u200F\u2066-\u2069]/g, "").toUpperCase();
    const tokens: string[] =
      cleanUpper.match(/(?:^|(?<=[\s،؛؟.,!:;(\["']))[A-Z0-9]{4}(?=$|[\s،؛؟.,!:;)\]"'])/g) ?? [];
    const named = pending.find((a) => tokens.includes(a.token));

    const isMoneyApproval = (a: Approval): boolean =>
      a.capability === "purchase" ||
      a.capability === "travel.book" ||
      (a.amountUsd !== undefined && a.amountUsd > 0);
    const isCallApproval = (a: Approval): boolean => a.capability === "phone.call";

    let target: Approval | undefined;
    let verdict: boolean | undefined;
    let remainder = "";

    if (named) {
      const involvesMoney = isMoneyApproval(named);
      const involvesCall = isCallApproval(named);
      const strictParsed = parseApprovalVerdict(text, named.token, {
        involvesMoney,
        involvesCall,
        allowCasualWithTokenOnLowStakes: false,
      });

      if (strictParsed.matched && strictParsed.approved !== undefined) {
        target = named;
        verdict = strictParsed.approved;
        remainder = strictParsed.remainder;
      } else if (!involvesMoney && !involvesCall && !strictParsed.rejectedCasual) {
        // Fallback for non-money, non-call low-stakes English phrases not in the multilingual lexicon
        const rest = text.replace(new RegExp(`\\b${named.token}\\b`, "i"), " ");
        verdict = parseYesNo(rest);
        if (verdict !== undefined) {
          target = named;
          remainder = remainderOf(rest);
        }
      } else if (!involvesMoney && !involvesCall && strictParsed.rejectedCasual) {
        // Preserve legacy English low-stakes token shortcut ONLY for classic English casual tokens ("ok K7P2")
        // when neither money nor phone calls are involved; non-English casual words ("vale", "d'accord", "تمام")
        // and all money/call approvals NEVER settle on casual words.
        const rest = text.replace(new RegExp(`\\b${named.token}\\b`, "i"), " ");
        const normRest = normalize(rest);
        const firstWord = normRest.split(" ")[0] ?? "";
        if (CASUAL_YES.includes(firstWord) && /^[a-z0-9\s,.;:!'?-]+$/i.test(text) && firstWord !== "vale" && firstWord !== "dale") {
          verdict = true;
          target = named;
          remainder = remainderOf(rest);
        }
      }
    } else {
      // Bare reply (no matching pending token): only valid when exactly 1 approval is pending
      if (pending.length !== 1) return undefined;
      const only = pending[0]!;
      const involvesMoney = isMoneyApproval(only);
      const involvesCall = isCallApproval(only);

      // Try strict English parser first (preserves "reject it", "no thanks", etc.)
      verdict = parseYesNo(text, { strict: true });
      let explicitVerbUsed = hasExplicitVerb(text);

      // Delegate to multilingual strict parser (e.g. "موافق", "apruebo", "approuve", "ارفض")
      if (verdict === undefined) {
        const multi = parseApprovalVerdict(text, only.token, {
          involvesMoney,
          involvesCall,
          allowBareStrict: true,
        });
        if (multi.matched && multi.approved !== undefined) {
          verdict = multi.approved;
          explicitVerbUsed = multi.isExplicitVerb;
        }
      }

      if (verdict === undefined) return undefined;
      if (!this.bareAllowed(only, text, explicitVerbUsed)) return undefined;
      target = only;
      remainder = "";
    }

    if (!target || verdict === undefined) return undefined;

    const resolved = this.resolve(target.token, verdict);
    if (!resolved) return undefined;
    return { approval: resolved, approved: verdict, remainder };
  }

  private bareAllowed(a: Approval, text: string, explicitVerbOverride?: boolean): boolean {
    if (explicitVerbOverride || hasExplicitVerb(text)) return true;
    if (this.promptedToken() === a.token) return true;
    return a.requestedBy === "owner" && !(a.amountUsd !== undefined && a.amountUsd > 0) && a.capability !== "purchase" && a.capability !== "phone.call";
  }
}
