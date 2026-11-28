// Copyright (c) the project owner
import { createHash } from "node:crypto";
import type { OutcomeLedger } from "./ledger.js";
import { WakeScheduler, type DueWake } from "./wake-scheduler.js";

export interface WakeEffect { readonly kind: string; readonly payload: Readonly<Record<string, unknown>> }
export interface WakeEffectRecord extends WakeEffect {
  readonly key: string;
  readonly taskId: string;
  readonly wakeId: string;
  readonly state: "planned" | "applied";
}
export function wakeIdempotencyKey(taskId: string, wakeId: string): string {
  return `wake-v1:${createHash("sha256").update(JSON.stringify([taskId, wakeId])).digest("hex")}`;
}
export interface IdempotentWakeReceiver {
  /** Must commit the effect AND remember the supplied key atomically, including across its own restarts. */
  applyOnce(effect: WakeEffectRecord): Promise<void>;
}

/** Plans are pure; do not do I/O in the planner. Without an external receiver, the applied record is the local effect. */
export function createEffectWakeScheduler(ledger: OutcomeLedger, options: {
  plan: (item: DueWake, key: string) => WakeEffect;
  receiver?: IdempotentWakeReceiver;
  fault?: (boundary: "planned" | "applied", key: string) => void;
}): WakeScheduler {
  return new WakeScheduler(ledger, async item => {
    const key = wakeIdempotencyKey(item.taskId, item.wake.wakeId);
    let record = ledger.getWakeEffect(key);
    if (!record) {
      const effect = options.plan(item, key);
      record = ledger.planWakeEffect({ ...effect, key, taskId: item.taskId, wakeId: item.wake.wakeId, state: "planned" });
      options.fault?.("planned", key);
    }
    if (record.state === "planned") {
      await options.receiver?.applyOnce(record);
      // For an external receiver this is deliberately before the local receipt, simulating a lost response/ack.
      if (options.receiver) options.fault?.("applied", key);
      ledger.markWakeEffectApplied(key);
      if (!options.receiver) options.fault?.("applied", key);
    }
    // WakeScheduler acks only after this returns successfully.
  });
}
