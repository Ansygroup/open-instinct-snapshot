// Copyright (c) the project owner
import type { OutcomeLedger } from "./ledger.js";

export interface WakeClock { sleep(ms: number, signal: AbortSignal): Promise<void> }
export type DueWake = ReturnType<OutcomeLedger["pendingWakes"]>[number];

/** Executes overdue wakes on the first tick, including after replay. Callbacks must dedupe by wakeId. */
export class WakeScheduler {
  #active?: Promise<void>;
  constructor(private readonly ledger: OutcomeLedger, private readonly deliver: (wake: DueWake) => Promise<void>) {}
  tick(): Promise<void> {
    if (!this.#active) this.#active = this.#drain().finally(() => { this.#active = undefined; });
    return this.#active;
  }
  async #drain() {
    const errors: unknown[] = [];
    for (const item of this.ledger.pendingWakes()) {
      try { await this.deliver(item); this.ledger.acknowledgeWake(item.taskId, item.wake.wakeId); }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, "One or more wakes remain unacknowledged");
  }
  async run(clock: WakeClock, signal: AbortSignal, intervalMs: number, onError: (error: unknown) => void): Promise<void> {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error("Invalid wake scheduler interval");
    while (!signal.aborted) {
      try { await this.tick(); } catch (error) { onError(error); }
      if (signal.aborted) return;
      try { await clock.sleep(intervalMs, signal); } catch (error) { if (!signal.aborted) throw error; }
    }
  }
}
