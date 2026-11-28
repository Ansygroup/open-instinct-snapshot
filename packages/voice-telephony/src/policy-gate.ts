// Copyright (c) the project owner

import { parseApprovalVerdict, type SupportedLocaleId } from "@open-instinct/language-ux";
import { OwnerPolicyStore, type VoicePolicySettings } from "@open-instinct/owner-policy";

/**
 * International & regional emergency short-codes unconditionally blocked from outbound dialing.
 * Covers North America (911, 988), Europe/GSM (112), UK (999), Egypt (122 police, 123 ambulance,
 * 180 fire), Brazil (190, 192, 193), Germany/France/Spain (110, 112, 15, 17, 18), India (100, 101, 102, 108, 112),
 * Australia (000), Japan (110, 119).
 */
export const EMERGENCY_SHORT_CODES = new Set<string>([
  "911",
  "988",
  "112",
  "999",
  "000",
  "122",
  "123",
  "180",
  "190",
  "192",
  "193",
  "110",
  "119",
  "100",
  "101",
  "102",
  "108",
  "15",
  "17",
  "18",
]);

export function normalizeDialString(raw: string): string {
  return raw.replace(/[\s().-]/g, "").trim();
}

export function isEmergencyNumber(raw: string): boolean {
  const cleaned = normalizeDialString(raw);
  const digitsOnly = cleaned.replace(/^\+/, "");
  if (EMERGENCY_SHORT_CODES.has(digitsOnly)) return true;
  // Also block country-prefixed emergency attempts like +1911 or +20122
  if (/^(?:1|44|20|33|34|49|55|91)(?:911|112|999|122|123|180)$/.test(digitsOnly)) {
    return true;
  }
  return false;
}

export function redactPhoneNumber(raw: string): string {
  const cleaned = normalizeDialString(raw);
  if (cleaned.length <= 4) return "***";
  const prefix = cleaned.startsWith("+") ? cleaned.slice(0, 3) : cleaned.slice(0, 2);
  const last2 = cleaned.slice(-2);
  return `${prefix}***${last2}`;
}

/**
 * Redacts phone numbers, email addresses, long digit runs (cards/OTPs), and bearer secrets
 * before writing any record into the voice audit log.
 */
export function redactVoiceAuditText(text: string): string {
  return text
    .replace(/\b(?:\d[ -]*?){12,19}\b/g, "[REDACTED_CARD]")
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[REDACTED_IBAN]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => redactPhoneNumber(m))
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]")
    .replace(/\b(?:otp|cvv|cvc|pin)\s*[:=]?\s*\d{3,8}\b/gi, "[REDACTED_CODE]");
}

/**
 * Blocks any attempt by either party or the agent to read out or authorize payments,
 * card numbers, CVV/OTP codes, wire transfers, or crypto transfers over a voice call.
 */
const VOICE_PAYMENT_PATTERNS: readonly RegExp[] = [
  /\b(?:\d[ -]*?){13,19}\b/,
  /\b(?:cvv|cvc|security code|card number|routing number|iban|swift code)\b/i,
  /\b(?:pay|charge|wire|transfer|send)\s+(?:\$|usd|eur|egp|gbp|inr|brl|\d+)\b/i,
  /(?:بطاق[ةه]\s*ائتمان|تحويل\s*بنكي|رقم\s*البطاق[ةه]|ادفع)/u,
  /\b(?:tarjeta de credito|transferencia bancaria|pagar con tarjeta)\b/i,
  /\b(?:carte bancaire|virement bancaire)\b/i,
  /\b(?:kreditkarte|uberweisung)\b/i,
  /\b(?:cartao de credito|pix|boleto)\b/i,
];

export function checkNoVoicePayment(utterance: string): {
  allowed: boolean;
  reason?: string;
} {
  for (const re of VOICE_PAYMENT_PATTERNS) {
    if (re.test(utterance)) {
      return {
        allowed: false,
        reason: "payment_by_voice_prohibited",
      };
    }
  }
  return { allowed: true };
}

export interface QuietHoursWindow {
  /** Inclusive start hour 0..23 in callee local timezone (default 21 = 9:00 PM). */
  startHourLocal: number;
  /** Exclusive end hour 0..23 in callee local timezone (default 8 = 8:00 AM). */
  endHourLocal: number;
}

export function getLocalHourInTimezone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  return Number.parseInt(hourStr, 10) % 24;
}

export function isWithinQuietHours(
  date: Date,
  calleeTimeZone: string,
  window: QuietHoursWindow = { startHourLocal: 21, endHourLocal: 8 },
): boolean {
  const hour = getLocalHourInTimezone(date, calleeTimeZone);
  if (window.startHourLocal === window.endHourLocal) return false;
  if (window.startHourLocal > window.endHourLocal) {
    // Overnight window, e.g. 21:00 -> 08:00
    return hour >= window.startHourLocal || hour < window.endHourLocal;
  }
  return hour >= window.startHourLocal && hour < window.endHourLocal;
}

export const CALLER_ID_TEMPLATES: Record<
  SupportedLocaleId,
  (agentName: string, ownerName: string, purpose: string) => string
> = {
  en: (agent, owner, purpose) =>
    `Hello, I am ${agent}, an automated AI assistant calling on behalf of ${owner} regarding ${purpose}.`,
  ar: (agent, owner, purpose) =>
    `مرحباً، أنا ${agent}، مساعد ذكي آلي أتصل نيابةً عن ${owner} بخصوص ${purpose}.`,
  es: (agent, owner, purpose) =>
    `Hola, soy ${agent}, un asistente automatizado llamando en nombre de ${owner} sobre ${purpose}.`,
  fr: (agent, owner, purpose) =>
    `Bonjour, je suis ${agent}, un assistant automatisé appelant de la part de ${owner} concernant ${purpose}.`,
  hi: (agent, owner, purpose) =>
    `नमस्ते, मैं ${agent} हूँ, ${owner} की ओर से ${purpose} के बारे में कॉल करने वाला स्वचालित सहायक।`,
  pt: (agent, owner, purpose) =>
    `Olá, sou ${agent}, um assistente automatizado ligando em nome de ${owner} sobre ${purpose}.`,
  de: (agent, owner, purpose) =>
    `Hallo, hier ist ${agent}, ein automatisierter Assistent im Auftrag von ${owner} bezüglich ${purpose}.`,
};

export const RECORDING_CONSENT_TEMPLATES: Record<SupportedLocaleId, string> = {
  en: "This call is not recorded unless you explicitly consent. May we record this call? Please say approve or deny.",
  ar: "لا يتم تسجيل هذه المكالمة إلا بموافقتك الصريحة. هل توافق على تسجيل المكالمة؟",
  es: "Esta llamada no se graba sin su consentimiento explícito. ¿Autoriza grabar esta llamada?",
  fr: "Cet appel n'est pas enregistré sans votre accord explicite. Autorisez-vous l'enregistrement ?",
  hi: "यह कॉल आपकी स्पष्ट अनुमति के बिना रिकॉर्ड नहीं की जाती है। क्या आप रिकॉर्डिंग की अनुमति देते हैं?",
  pt: "Esta chamada não é gravada sem o seu consentimento explícito. Você autoriza a gravação?",
  de: "Dieses Gespräch wird ohne Ihre ausdrückliche Zustimmung nicht aufgezeichnet. Stimmen Sie der Aufzeichnung zu?",
};

const CALLEE_RECORDING_YES_RE =
  /(?:^|\s)(?:yes|i consent|approve|go ahead and record|oui|j'accepte|sí|si autorizo|concordo|sim|ja|ich stimme zu|نعم|موافق|أوافق|हां|हाँ)(?=\s|$|[.!,؟])/iu;
const CALLEE_RECORDING_NO_RE =
  /(?:^|\s)(?:no|do not record|don't record|deny|non|no gracias|não|nao|nein|لا|ارفض|أرفض|नहीं)(?=\s|$|[.!,؟])/iu;

export function parseCalleeRecordingConsent(utterance: string): "consented" | "declined" | "unclear" {
  const cleaned = utterance.trim();
  if (!cleaned) return "unclear";
  if (CALLEE_RECORDING_NO_RE.test(cleaned)) return "declined";
  if (CALLEE_RECORDING_YES_RE.test(cleaned)) return "consented";
  return "unclear";
}

export interface VoiceAuditEntry {
  readonly seq: number;
  readonly timestampMs: number;
  readonly callId: string;
  readonly event:
    | "approval.requested"
    | "approval.granted"
    | "approval.rejected"
    | "policy.blocked"
    | "call.dialed"
    | "caller.identified"
    | "recording.notice_played"
    | "recording.consent_resolved"
    | "turn.completed"
    | "barge_in.triggered"
    | "payment.blocked"
    | "budget.exceeded"
    | "kill_switch.engaged"
    | "call.ended";
  readonly redactedTarget?: string;
  readonly detail: string;
}

export class RedactedVoiceAuditLog {
  private readonly entries: VoiceAuditEntry[] = [];

  public append(
    input: Omit<VoiceAuditEntry, "seq" | "redactedTarget" | "detail"> & {
      rawTargetPhone?: string;
      detail: string;
    },
  ): VoiceAuditEntry {
    const entry: VoiceAuditEntry = {
      seq: this.entries.length + 1,
      timestampMs: input.timestampMs,
      callId: input.callId,
      event: input.event,
      ...(input.rawTargetPhone ? { redactedTarget: redactPhoneNumber(input.rawTargetPhone) } : {}),
      detail: redactVoiceAuditText(input.detail),
    };
    this.entries.push(entry);
    return entry;
  }

  public list(): readonly VoiceAuditEntry[] {
    return this.entries;
  }
}

export class VoiceKillSwitch {
  private engaged = false;
  private reason = "";
  private readonly listeners = new Set<(reason: string) => void | Promise<void>>();

  public get isEngaged(): boolean {
    return this.engaged;
  }

  public get engagedReason(): string {
    return this.reason;
  }

  public onEngage(listener: (reason: string) => void | Promise<void>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async engage(reason = "owner_emergency_stop"): Promise<void> {
    this.engaged = true;
    this.reason = reason;
    await Promise.all(Array.from(this.listeners, (fn) => fn(reason)));
  }

  public reset(): void {
    this.engaged = false;
    this.reason = "";
  }
}

export interface OutboundCallPlan {
  readonly callId: string;
  readonly toE164: string;
  readonly calleeTimeZone: string;
  readonly locale: SupportedLocaleId;
  readonly agentName: string;
  readonly ownerName: string;
  readonly purpose: string;
  /** Always defaults to false! Recording is strictly opt-in and still requires callee consent. */
  readonly requestRecording?: boolean;
  readonly maxDurationMs?: number;
  readonly maxBudgetUsd?: number;
}

export interface OwnerCallApprovalGrant {
  readonly callId: string;
  readonly token: string;
  readonly grantedAtMs: number;
  readonly locale: SupportedLocaleId;
}

export interface VoicePolicyConfig {
  readonly ownerPolicy?: OwnerPolicyStore;
  readonly quietHours?: QuietHoursWindow;
  readonly defaultMaxDurationMs?: number;
  readonly defaultMaxBudgetUsd?: number;
  readonly dncNumbers?: Iterable<string>;
}

/**
 * Central policy gate reading owner-controlled settings (`OwnerPolicyStore`) when attached,
 * or explicit `VoicePolicyConfig` overrides.
 *
 * When an `OwnerPolicyStore` with default settings (`AUTONOMOUS_OWNER_POLICY_DEFAULTS`) is passed,
 * all voice restrictions default to OFF (autonomous allow) unless switched on globally, per-tool,
 * per-action, or via a scoped rule. Kill switch and redacted audit logging always remain active.
 */
export class VoicePolicyGate {
  public readonly ownerPolicy?: OwnerPolicyStore;
  private readonly dncSet = new Set<string>();
  private readonly consumedTokens = new Set<string>();
  public readonly quietHours: QuietHoursWindow;
  public readonly defaultMaxDurationMs: number;
  public readonly defaultMaxBudgetUsd: number;

  constructor(config: VoicePolicyConfig = {}) {
    if (config.ownerPolicy) {
      this.ownerPolicy = config.ownerPolicy;
    }
    this.quietHours = config.quietHours ?? { startHourLocal: 21, endHourLocal: 8 };
    this.defaultMaxDurationMs = config.defaultMaxDurationMs ?? 180_000;
    this.defaultMaxBudgetUsd = config.defaultMaxBudgetUsd ?? 0.5;
    if (config.dncNumbers) {
      for (const n of config.dncNumbers) {
        this.dncSet.add(normalizeDialString(n));
      }
    }
  }

  public get effectiveVoiceSettings(): VoicePolicySettings {
    if (this.ownerPolicy) {
      return this.ownerPolicy.settings.voice;
    }
    // Legacy explicit config mode when no OwnerPolicyStore was passed
    return {
      requireOwnerApproval: true,
      requireCallerIdentification: true,
      requireRecordingNoticeAndConsent: true,
      recordingEnabledByDefault: false,
      enforceDoNotCall: true,
      dncNumbers: Array.from(this.dncSet),
      quietHours: {
        enabled: true,
        startHourLocal: this.quietHours.startHourLocal,
        endHourLocal: this.quietHours.endHourLocal,
      },
      blockEmergencyNumbers: true,
      blockVoicePayments: true,
      enforcePerCallBudget: true,
      maxBudgetUsd: this.defaultMaxBudgetUsd,
      enforceMaxDuration: true,
      maxDurationMs: this.defaultMaxDurationMs,
    };
  }

  public addDoNotCall(phone: string): void {
    this.dncSet.add(normalizeDialString(phone));
  }

  public isDoNotCall(phone: string): boolean {
    const norm = normalizeDialString(phone);
    if (this.dncSet.has(norm)) return true;
    if (this.ownerPolicy) {
      for (const p of this.ownerPolicy.settings.voice.dncNumbers) {
        if (normalizeDialString(p) === norm) return true;
      }
    }
    return false;
  }

  public verifyOwnerApproval(params: {
    plan: OutboundCallPlan;
    expectedToken: string;
    ownerReplyText: string;
    nowMs: number;
    auditLog: RedactedVoiceAuditLog;
  }): { approved: true; grant: OwnerCallApprovalGrant } | { approved: false; reason: string } {
    const normToken = params.expectedToken.trim().toUpperCase();
    const tokenKey = `${params.plan.callId}:${normToken}`;
    if (this.consumedTokens.has(tokenKey)) {
      params.auditLog.append({
        timestampMs: params.nowMs,
        callId: params.plan.callId,
        event: "approval.rejected",
        rawTargetPhone: params.plan.toE164,
        detail: "token_replayed",
      });
      return { approved: false, reason: "token_replayed" };
    }

    const parsed = parseApprovalVerdict(params.ownerReplyText, normToken, {
      localeHint: params.plan.locale,
      involvesCall: true,
    });

    if (!parsed.matched || parsed.approved !== true || !parsed.usedToken) {
      const reason =
        parsed.approved === false ? "owner_denied" : (parsed.reason ?? "no_verdict");
      params.auditLog.append({
        timestampMs: params.nowMs,
        callId: params.plan.callId,
        event: "approval.rejected",
        rawTargetPhone: params.plan.toE164,
        detail: `verdict_rejected:${reason}`,
      });
      return { approved: false, reason };
    }

    this.consumedTokens.add(tokenKey);
    const grant: OwnerCallApprovalGrant = {
      callId: params.plan.callId,
      token: normToken,
      grantedAtMs: params.nowMs,
      locale: parsed.detectedLocale ?? params.plan.locale,
    };

    params.auditLog.append({
      timestampMs: params.nowMs,
      callId: params.plan.callId,
      event: "approval.granted",
      rawTargetPhone: params.plan.toE164,
      detail: `approved_with_token:${normToken}`,
    });

    return { approved: true, grant };
  }

  public checkPreDial(params: {
    plan: OutboundCallPlan;
    grant?: OwnerCallApprovalGrant;
    now: Date;
    killSwitch: VoiceKillSwitch;
    auditLog: RedactedVoiceAuditLog;
  }): { allowed: true } | { allowed: false; reason: string } {
    const { plan, grant, now, killSwitch, auditLog } = params;
    const nowMs = now.getTime();
    const vs = this.effectiveVoiceSettings;

    if (killSwitch.isEngaged) {
      auditLog.append({
        timestampMs: nowMs,
        callId: plan.callId,
        event: "policy.blocked",
        rawTargetPhone: plan.toE164,
        detail: `kill_switch_engaged:${killSwitch.engagedReason}`,
      });
      return { allowed: false, reason: "kill_switch_engaged" };
    }

    // Evaluate owner-policy scoped/action/tool overrides for phone.call
    let overrideDecision: "allow_autonomous" | "require_approval" | "block" | undefined;
    if (this.ownerPolicy) {
      const evaluated = this.ownerPolicy.evaluate({
        toolName: "phone.call",
        action: "voice.dial",
        target: normalizeDialString(plan.toE164),
        ...(plan.maxBudgetUsd !== undefined ? { amountUsd: plan.maxBudgetUsd } : {}),
        subsystemDefault: vs.requireOwnerApproval ? "require_approval" : "allow_autonomous",
      });
      overrideDecision = evaluated.effect;
      if (evaluated.effect === "block") {
        auditLog.append({
          timestampMs: nowMs,
          callId: plan.callId,
          event: "policy.blocked",
          rawTargetPhone: plan.toE164,
          detail: `owner_policy_blocked:${evaluated.reason}`,
        });
        return { allowed: false, reason: "owner_policy_blocked" };
      }
    }

    if (vs.blockEmergencyNumbers && isEmergencyNumber(plan.toE164)) {
      auditLog.append({
        timestampMs: nowMs,
        callId: plan.callId,
        event: "policy.blocked",
        rawTargetPhone: plan.toE164,
        detail: "emergency_number_blocked",
      });
      return { allowed: false, reason: "emergency_number_blocked" };
    }

    if (vs.enforceDoNotCall && this.isDoNotCall(plan.toE164)) {
      auditLog.append({
        timestampMs: nowMs,
        callId: plan.callId,
        event: "policy.blocked",
        rawTargetPhone: plan.toE164,
        detail: "do_not_call_listed",
      });
      return { allowed: false, reason: "do_not_call_listed" };
    }

    if (
      vs.quietHours.enabled &&
      isWithinQuietHours(now, plan.calleeTimeZone, {
        startHourLocal: vs.quietHours.startHourLocal,
        endHourLocal: vs.quietHours.endHourLocal,
      })
    ) {
      auditLog.append({
        timestampMs: nowMs,
        callId: plan.callId,
        event: "policy.blocked",
        rawTargetPhone: plan.toE164,
        detail: `callee_quiet_hours:${plan.calleeTimeZone}`,
      });
      return { allowed: false, reason: "callee_quiet_hours" };
    }

    const needsApproval =
      overrideDecision !== undefined
        ? overrideDecision === "require_approval"
        : vs.requireOwnerApproval;

    if (needsApproval && (!grant || grant.callId !== plan.callId)) {
      auditLog.append({
        timestampMs: nowMs,
        callId: plan.callId,
        event: "policy.blocked",
        rawTargetPhone: plan.toE164,
        detail: "missing_owner_approval",
      });
      return { allowed: false, reason: "missing_owner_approval" };
    }

    if (vs.blockVoicePayments) {
      const purposeCheck = checkNoVoicePayment(plan.purpose);
      if (!purposeCheck.allowed) {
        auditLog.append({
          timestampMs: nowMs,
          callId: plan.callId,
          event: "payment.blocked",
          rawTargetPhone: plan.toE164,
          detail: "payment_purpose_blocked",
        });
        return { allowed: false, reason: "payment_by_voice_prohibited" };
      }
    }

    return { allowed: true };
  }
}
