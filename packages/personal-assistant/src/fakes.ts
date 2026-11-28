// Copyright (c) the project owner
import type { ExactExternalAction } from "@open-instinct/owner-policy";
import type { FakeChannel, FakeEvent } from "./types.js";
import type { PersonalAssistant } from "./runtime.js";

export interface FakeExternalReceipt {
  readonly idempotencyKey: string;
  readonly recordedAtMs: number;
  readonly kind: ExactExternalAction["kind"];
}

/** Idempotent fake receiver. It records no real message, data share, or payment. */
export class FakeExternalSender {
  readonly calls: { readonly idempotencyKey: string; readonly action: ExactExternalAction }[] = [];
  readonly #receipts = new Map<string, FakeExternalReceipt>();
  #failBefore = 0;
  #failAfter = 0;
  constructor(private readonly nowMs: () => number = () => Date.now()) {}

  failNextBeforeEffect(count = 1): void { this.#failBefore += count; }
  failNextAfterEffect(count = 1): void { this.#failAfter += count; }

  send(action: ExactExternalAction, idempotencyKey: string): FakeExternalReceipt {
    const existing = this.#receipts.get(idempotencyKey);
    if (existing) return structuredClone(existing);
    if (this.#failBefore > 0) { this.#failBefore -= 1; throw new Error("fake receiver unavailable before effect"); }
    const receipt: FakeExternalReceipt = Object.freeze({ idempotencyKey, recordedAtMs: this.nowMs(), kind: action.kind });
    this.#receipts.set(idempotencyKey, receipt);
    this.calls.push(Object.freeze({ idempotencyKey, action: structuredClone(action) }));
    if (this.#failAfter > 0) { this.#failAfter -= 1; throw new Error("fake receiver interrupted after idempotent effect"); }
    return structuredClone(receipt);
  }

  get receipts(): readonly FakeExternalReceipt[] { return [...this.#receipts.values()].map(receipt => structuredClone(receipt)); }
}

export interface FakeChannelDelivery {
  readonly channel: FakeChannel;
  readonly route: string;
  readonly text: string;
}

/** Loopback-only channel facade: adapters share one PersonalAssistant and keep route metadata per inbound. */
export class FakeChannelAdapters {
  readonly #assistant: PersonalAssistant;
  readonly deliveries: FakeChannelDelivery[] = [];
  constructor(assistant: PersonalAssistant) { this.#assistant = assistant; }

  receive(input: { readonly channel: FakeChannel; readonly messageId: string; readonly text: string; readonly atMs?: number }) {
    return this.#assistant.receiveInbound({
      channel: input.channel,
      messageId: input.messageId,
      text: input.text,
      atMs: input.atMs,
      replyRoute: `fake:${input.channel}:${input.messageId}`,
    });
  }

  async replyTo(messageId: string, text: string, channel?: FakeChannel): Promise<void> {
    await this.#assistant.replyToInbound(messageId, text, (route, body) => {
      const channel = route.split(":")[1] as FakeChannel | undefined;
      if (!channel) throw new Error("Unknown fake reply route");
      this.deliveries.push(Object.freeze({ channel, route, text: body }));
    }, undefined, channel);
  }
}

/** Explicit synthetic event source. It never opens a listener or contacts a provider. */
export class FakeEventSource {
  constructor(private readonly assistant: PersonalAssistant) {}
  publish(input: { readonly id: string; readonly name: string; readonly payload?: FakeEvent["payload"]; readonly atMs?: number }) {
    return this.assistant.publishFakeEvent(input);
  }
}

export class FakeOwnerNotifier {
  readonly notifications: { readonly wakeId: string; readonly text: string; readonly idempotencyKey: string }[] = [];
  readonly #keys = new Set<string>();
  notify(wakeId: string, text: string, idempotencyKey: string): { readonly delivered: boolean; readonly idempotencyKey: string } {
    if (this.#keys.has(idempotencyKey)) return Object.freeze({ delivered: false, idempotencyKey });
    this.#keys.add(idempotencyKey);
    this.notifications.push(Object.freeze({ wakeId, text, idempotencyKey }));
    return Object.freeze({ delivered: true, idempotencyKey });
  }
}
