// Copyright (c) the project owner
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderLocaleHtmlDocument, renderLocaleStyleGuide, resolveLocaleDirection } from "../src/index.js";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trimEnd();
}

describe("Round 27 opt-in Arabic RTL rendering", () => {
  it("keeps generated briefs and Arabic HTML LTR by default", () => {
    expect(resolveLocaleDirection("en")).toBe("ltr");
    expect(resolveLocaleDirection("ar")).toBe("ltr");
    expect(renderLocaleStyleGuide("en", "concise")).toContain('Text direction: ltr; use dir="ltr"');
    expect(renderLocaleStyleGuide("ar", "warm")).toContain('Text direction: ltr; use dir="ltr"');
    expect(renderLocaleHtmlDocument("ar", "ملخص اليوم")).toBe(fixture("arabic-default-ltr.html"));
  });

  it("propagates the explicit Arabic RTL option into generated briefs and HTML fixtures", () => {
    const options = { rtlArabicSupport: true } as const;
    expect(resolveLocaleDirection("ar", options)).toBe("rtl");
    expect(resolveLocaleDirection("en", options)).toBe("ltr");
    expect(renderLocaleStyleGuide("ar", "warm", options)).toContain('Text direction: rtl; use dir="rtl"');
    expect(renderLocaleHtmlDocument("ar", "ملخص اليوم", options)).toBe(fixture("arabic-opt-in-rtl.html"));
  });

  it("escapes generated HTML body text", () => {
    expect(renderLocaleHtmlDocument("en", `<b>brief</b> & 'safe'`)).toContain("<main>&lt;b&gt;brief&lt;/b&gt; &amp; &#39;safe&#39;</main>");
  });
});
