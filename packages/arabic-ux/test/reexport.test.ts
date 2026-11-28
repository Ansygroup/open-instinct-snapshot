// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  detectDialect,
  EGYPTIAN_STYLE_PRESETS,
  isolateBidi,
  LRI,
  parseApprovalVerdict,
  parseArabicDateTime,
  PDI,
  renderStyleGuidePrompt,
} from "../src/index.js";

describe("@open-instinct/arabic-ux thin re-export contract", () => {
  it("re-exports detectDialect, parseArabicDateTime, isolateBidi, parseApprovalVerdict, and EGYPTIAN_STYLE_PRESETS cleanly", () => {
    expect(detectDialect("إزيك يا باشا عامل إيه النهارده؟").dialect).toBe("egyptian");

    const dt = parseArabicDateTime(
      "كلمني بكرة الساعة ٧ بالليل",
      new Date("2026-11-03T12:00:00.000Z"),
      "Africa/Cairo",
    );
    expect(dt.resolved?.localIso).toBe("2026-11-04T19:00:00");

    expect(isolateBidi("الكود K7P2")).toContain(`${LRI}K7P2${PDI}`);
    expect(parseApprovalVerdict("موافق K7P2", "K7P2", { involvesMoney: true }).approved).toBe(true);
    expect(parseApprovalVerdict("تمام K7P2", "K7P2", { involvesMoney: true }).matched).toBe(false);
    expect(EGYPTIAN_STYLE_PRESETS.concise.id).toBe("concise");
    expect(renderStyleGuidePrompt("warm").length).toBeGreaterThan(20);
  });
});
