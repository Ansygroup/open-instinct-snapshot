// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { approvalRequestDigest } from "../src/approval-binding.js";

describe("approval request fingerprint", () => {
  it("canonicalizes object keys and distinguishes changed values", () => {
    expect(approvalRequestDigest({ amountUsd: 250, recipient: "Fixture" })).toBe(
      approvalRequestDigest({ recipient: "Fixture", amountUsd: 250 }),
    );
    expect(approvalRequestDigest({ amountUsd: 250, recipient: "Fixture" })).not.toBe(
      approvalRequestDigest({ amountUsd: 251, recipient: "Fixture" }),
    );
    expect(approvalRequestDigest({ value: -0 })).not.toBe(approvalRequestDigest({ value: 0 }));
  });

  it("rejects cyclic, non-JSON, accessor, prototype-bearing, and oversized inputs", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => approvalRequestDigest(cyclic)).toThrow(/cycles/);
    expect(() => approvalRequestDigest({ value: undefined })).toThrow(/JSON values/);
    expect(() => approvalRequestDigest(new Date())).toThrow(/plain object/);
    expect(() => approvalRequestDigest(Object.defineProperty({}, "secret", { enumerable: true, get: () => "value" }))).toThrow(/data values/);
    expect(() => approvalRequestDigest({ payload: "x".repeat(70_000) })).toThrow(/too long|exceed/);
  });
});
