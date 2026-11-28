import { expect, it, vi } from "vitest";
import { OrchestraEventLog } from "../src/event-stream.js";

it("keeps event evidence independent of callers, listeners and projections", () => {
  const log = new OrchestraEventLog("fixture");
  const laterListener = vi.fn();
  log.subscribe(event => {
    (event.payload.attributes as Record<string, unknown>).proof = "observer";
    throw new Error("fixture observer failure");
  });
  log.subscribe(laterListener);
  const event = log.append({ kind: "span.started", spanId: "s", timestampMs: 1, payload: { attributes: { proof: "original" } } });
  expect(laterListener).toHaveBeenCalledWith(expect.objectContaining({ payload: { attributes: { proof: "original" } } }));
  (event.payload.attributes as Record<string, unknown>).proof = "return";
  const snapshot = log.events();
  (snapshot[0]!.payload.attributes as Record<string, unknown>).proof = "snapshot";
  (snapshot as unknown[]).pop();
  log.project().spans.s!.attributes!.proof = "projection";
  expect(log.lastSeq()).toBe(1);
  expect(log.project().spans.s!.attributes!.proof).toBe("original");
});

it("treats record keys as data, not inherited properties", () => {
  const log = new OrchestraEventLog("fixture");
  log.append({ kind: "scratchpad.updated", timestampMs: 1, payload: { key: "__proto__", value: { fixture: true } } });
  const state = log.project();
  expect(Object.hasOwn(state.scratchpad, "__proto__")).toBe(true);
  expect(state.scratchpad.__proto__).toEqual({ fixture: true });
});

it("retains a bounded recent event window while keeping global sequence numbers", () => {
  const log = new OrchestraEventLog("retention-fixture", [], { maxEvents: 64 });
  for (let i = 0; i < 10_000; i++) log.append({ timestampMs: i, kind: "tool.called", payload: { fixture: i } });
  const events = log.events();
  expect(events).toHaveLength(64);
  expect(events[0]?.seq).toBe(9_937);
  expect(events.at(-1)?.seq).toBe(10_000);
  expect(log.lastSeq()).toBe(10_000);
  expect(log.project()).toMatchObject({ lastSeq: 10_000, eventsTruncated: true });
});
