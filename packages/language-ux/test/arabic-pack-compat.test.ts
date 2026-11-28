// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  detectDialect,
  EGYPTIAN_STYLE_PRESETS,
  isolateBidi,
  LRI,
  parseArabicCompatApprovalVerdict as parseApprovalVerdict,
  parseArabicDateTime,
  PDI,
  renderStyleGuidePrompt,
  stripBidiIsolates,
  type DetectedDialect,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Relocated Round 2 @open-instinct/arabic-ux suite (all 82 assertions preserved)
// ---------------------------------------------------------------------------

const LABELED_SENTENCES: ReadonlyArray<{ text: string; expected: DetectedDialect; note: string }> = [
  // Egyptian (10)
  { text: "إزيك يا باشا عامل إيه النهارده؟", expected: "egyptian", note: "classic Egyptian greeting" },
  { text: "عايز أحجز ترابيزة في مطعم على النيل بكرة بالليل", expected: "egyptian", note: "عايز + بكرة + بالليل" },
  { text: "فكرني دلوقتي أبعت الإيميل بتاع الشغل", expected: "egyptian", note: "فكرني + دلوقتي + بتاع" },
  { text: "مفيش مواعيد فاضية إمبارح خالص معلش", expected: "egyptian", note: "مفيش + إمبارح + خالص + معلش" },
  { text: "هاتلي ملخص الحاجات اللي ورايا الأسبوع الجاي", expected: "egyptian", note: "هاتلي + الجاي" },
  { text: "إزاي أغير الباسورد بتاعي عشان مش شغال؟", expected: "egyptian", note: "إزاي + بتاعي + عشان + مش" },
  { text: "أنا مبحبش القهوة بلبن، خليها سادة أوي", expected: "egyptian", note: "مبحبش + أوي" },
  { text: "معرفش هو مجاش ليه النهارده", expected: "egyptian", note: "morphological مـ..ـش + ليه + النهارده" },
  { text: "هكلمك أول ما أخلص وهبعتلك الملف يا فندم", expected: "egyptian", note: "morphological هـ prefix + يا فندم" },
  { text: "شوفلي فين أقرب صيدلية فاتحة دلوقتي", expected: "egyptian", note: "شوفلي + فين + دلوقتي" },

  // Egyptian Arabizi (5)
  { text: "ezayak ya basha 3amel eh elnaharda", expected: "egyptian", note: "Arabizi Egyptian greeting" },
  { text: "ana 3ayez 7aga daroory delwa2ty", expected: "egyptian", note: "3ayez + 7aga + delwa2ty" },
  { text: "mafeesh moshkela keda bokra", expected: "egyptian", note: "mafeesh + keda + bokra" },
  { text: "eb3at el report 3ashan ne5alas ba2a", expected: "egyptian", note: "eb3at + 3ashan + ba2a" },
  { text: "btetkalem 3araby kwayes?", expected: "egyptian", note: "3araby Arabizi cue" },

  // Gulf (8)
  { text: "شلونك طال عمرك وش الأخبار اليوم؟", expected: "gulf", note: "شلونك + طال عمرك + وش" },
  { text: "أبغى أحجز رحلة للرياض باجر الصبح لاهنت", expected: "gulf", note: "أبغى + باجر + لاهنت" },
  { text: "الجو الحين وايد زين في دبي", expected: "gulf", note: "الحين + وايد + زين" },
  { text: "أبي أشوف جدول مواعيدي ذلحين ما قصرت", expected: "gulf", note: "أبي + ذلحين + ما قصرت" },
  { text: "يبيله قهوة عربية، قواك الله يا خوي", expected: "gulf", note: "يبيله + قواك الله" },
  { text: "عيل ويش السالفة في الاجتماع؟", expected: "gulf", note: "عيل + ويش + السالفة" },
  { text: "أبشر فديتك دحين أرسلها لك", expected: "gulf", note: "أبشر + فديتك + دحين" },
  { text: "shlonak al7een abgha a7jez wayed", expected: "gulf", note: "Gulf Arabizi" },

  // Levantine (8)
  { text: "كيفك شو أخبارك اليوم؟ طمني عنك", expected: "levantine", note: "كيفك + شو أخبارك" },
  { text: "بدي أحجز طاولة لعشا بكرا المساء كرمال العيلة", expected: "levantine", note: "بدي + بكرا + كرمال" },
  { text: "هلق عم بشتغل عالتقرير، الوضع كتير منيح", expected: "levantine", note: "هلق + عم + كتير + منيح" },
  { text: "ليش ما خبرتني مبارح يا زلمة عنجد؟", expected: "levantine", note: "ليش + مبارح + زلمة + عنجد" },
  { text: "تكرم عينك يسلمو إيديك مشان المساعدة", expected: "levantine", note: "تكرم عينك + يسلمو + مشان" },
  { text: "وين صارت الورقة؟ ما في شي هون هلأ", expected: "levantine", note: "وين + ما في + هلأ" },
  { text: "kifak halla2 baddi shee mnee7 kteer", expected: "levantine", note: "Levantine Arabizi" },
  { text: "بدك نروح عالسوق بكرا؟", expected: "levantine", note: "بدك + بكرا" },

  // MSA (6)
  { text: "أريد جدولة اجتماع غداً صباحاً من فضلك", expected: "msa", note: "أريد + غداً + صباحاً + من فضلك" },
  { text: "يرجى إرسال التقرير المالي الآن حيث انتهت المراجعة", expected: "msa", note: "يرجى + التقرير + الآن + حيث" },
  { text: "هل يمكنك تذكيري بالموعد القادم وكذلك إرسال الملخص؟", expected: "msa", note: "هل يمكنك + القادم + وكذلك" },
  { text: "سوف أسافر إلى القاهرة غداً مساءً", expected: "msa", note: "سوف + غداً + مساءً" },
  { text: "لماذا تأخر البريد الإلكتروني وماذا حدث؟", expected: "msa", note: "لماذا + ماذا" },
  { text: "الرجاء مراجعة الملف المرفق", expected: "msa", note: "الرجاء" },

  // Mixed / Code-switching (4)
  { text: "Please schedule the meeting tomorrow and check my calendar دلوقتي", expected: "mixed", note: "heavy English + Egyptian cue" },
  { text: "Can you send the flight itinerary to my email من فضلك", expected: "mixed", note: "heavy English + MSA cue" },
  { text: "شلونك طال عمرك بس بصراحة مش عارف إزاي أعمل كده دلوقتي", expected: "mixed", note: "strong Gulf + strong Egyptian clash" },
  { text: "Please check my calendar and book the hotel في القاهرة", expected: "mixed", note: "English sentence with neutral Arabic phrase" },

  // English (4)
  { text: "Please book a window seat on tomorrow's flight to London.", expected: "english", note: "pure English" },
  { text: "Remind me to call the dentist at 3pm today.", expected: "english", note: "pure English reminder" },
  { text: "What did you agree with SyntheticName005's agent this week?", expected: "english", note: "pure English question" },
  { text: "Check my calendar for Friday morning.", expected: "english", note: "pure English calendar" },
];

describe("Arabic pack compatibility: detectDialect across 45 labeled sentences", () => {
  it.each(LABELED_SENTENCES)("classifies [$expected] ($note): $text", ({ text, expected }) => {
    const res = detectDialect(text);
    expect(res.dialect).toBe(expected);
    expect(res.confidence).toBeGreaterThanOrEqual(0.5);
    expect(res.confidence).toBeLessThanOrEqual(1.0);
    expect(res.matchedCues.length).toBeGreaterThan(0);
  });

  it("exposes scriptMix flags for code-switching and Arabizi", () => {
    const arabizi = detectDialect("ana 3ayez 7aga delwa2ty");
    expect(arabizi.scriptMix.hasArabizi).toBe(true);
    expect(arabizi.scriptMix.hasArabicScript).toBe(false);

    const codeSwitched = detectDialect("عايز أراجع الـ roadmap والـ slides دلوقتي");
    expect(codeSwitched.dialect).toBe("egyptian");
    expect(codeSwitched.scriptMix.isCodeSwitched).toBe(true);
  });
});

describe("Arabic pack compatibility: parseArabicDateTime", () => {
  const CAIRO_TUE_AFTERNOON = new Date("2026-11-03T12:00:00.000Z");

  it("parses 'بكرة الساعة ٧ بالليل' unambiguously in Africa/Cairo with Arabic-Indic digits", () => {
    const res = parseArabicDateTime("كلمني بكرة الساعة ٧ بالليل", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(false);
    expect(res.resolved?.localIso).toBe("2026-11-04T19:00:00");
    expect(res.resolved?.isoUtc).toBe("2026-11-04T17:00:00.000Z");
  });

  it("parses 'بعد بكرة الساعة ١٠ ونص الصبح' in Asia/Riyadh (UTC+3)", () => {
    const res = parseArabicDateTime("عندي اجتماع بعد بكرة الساعة ١٠ ونص الصبح", CAIRO_TUE_AFTERNOON, "Asia/Riyadh");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(false);
    expect(res.resolved?.localIso).toBe("2026-11-05T10:30:00");
    expect(res.resolved?.isoUtc).toBe("2026-11-05T07:30:00.000Z");
  });

  it("parses 'الخميس الجاي الصبح' from Tuesday 2026-11-03 -> Thursday 2026-11-05 09:00", () => {
    const res = parseArabicDateTime("فكرني الخميس الجاي الصبح", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(false);
    expect(res.resolved?.localIso).toBe("2026-11-05T09:00:00");
  });

  it("parses 'آخر الشهر' accurately for 30-day November and 28-day February", () => {
    const nov = parseArabicDateTime("ادفع الفاتورة آخر الشهر", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(nov.ambiguous).toBe(false);
    expect(nov.resolved?.localIso).toBe("2026-11-30T09:00:00");

    const febRef = new Date("2026-02-10T10:00:00.000Z");
    const feb = parseArabicDateTime("آخر الشهر الساعة ٥ مساءً", febRef, "Africa/Cairo");
    expect(feb.ambiguous).toBe(false);
    expect(feb.resolved?.localIso).toBe("2026-02-28T17:00:00");
  });

  it("handles Friday-Saturday weekend ('الويك إند الجاي') by returning Friday and Saturday candidates", () => {
    const res = parseArabicDateTime("نتقابل في الويك إند الجاي الساعة ٨ بالليل", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(true);
    expect(res.resolved).toBeUndefined();
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates[0]!.localIso).toBe("2026-11-06T20:00:00");
    expect(res.candidates[1]!.localIso).toBe("2026-11-07T20:00:00");
  });

  it("NEVER silently guesses when hour has no صباحاً/مساءً ('بكرة الساعة ٧') -> returns AM & PM candidates", () => {
    const res = parseArabicDateTime("احجزلي بكرة الساعة ٧", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(true);
    expect(res.resolved).toBeUndefined();
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates.map((c) => c.localIso)).toEqual([
      "2026-11-04T07:00:00",
      "2026-11-04T19:00:00",
    ]);
  });

  it("NEVER silently guesses when 'بكرة' is spoken after midnight (01:30 Cairo time)", () => {
    const afterMidnightUtc = new Date("2026-11-03T23:30:00.000Z");
    const res = parseArabicDateTime("صحيني بكرة الساعة ٩ الصبح", afterMidnightUtc, "Africa/Cairo");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(true);
    expect(res.resolved).toBeUndefined();
    expect(res.candidates.map((c) => c.localIso)).toEqual([
      "2026-11-04T09:00:00",
      "2026-11-05T09:00:00",
    ]);
  });

  it("handles 24-hour clock ('بكرة الساعة ١٩:١٥') without ambiguity", () => {
    const res = parseArabicDateTime("بكرة الساعة ١٩:١٥", CAIRO_TUE_AFTERNOON, "Asia/Riyadh");
    expect(res.ambiguous).toBe(false);
    expect(res.resolved?.localIso).toBe("2026-11-04T19:15:00");
  });

  it("returns matched: false on plain text with no date/time cues", () => {
    const res = parseArabicDateTime("أنا بحب القهوة السادة", CAIRO_TUE_AFTERNOON, "Africa/Cairo");
    expect(res.matched).toBe(false);
    expect(res.candidates).toHaveLength(0);
  });
});

describe("Arabic pack compatibility: isolateBidi", () => {
  it("wraps international phone numbers, @handles, URLs, and 4-char codes in LRI..PDI", () => {
    const raw = "كلم @syntheticname005-instinct على +100000000000 أو افتح https://instinct.example/pay، واكتب الكود K7P2.";
    const isolated = isolateBidi(raw);

    expect(isolated).toContain(`${LRI}@syntheticname005-instinct${PDI}`);
    expect(isolated).toContain(`${LRI}+100000000000${PDI}`);
    expect(isolated).toContain(`${LRI}https://instinct.example/pay${PDI}،`);
    expect(isolated).toContain(`${LRI}K7P2${PDI}.`);
    expect(stripBidiIsolates(isolated)).toBe(raw);
  });

  it("wraps email addresses and pairing codes (ABCD-EFGH) and is idempotent when called twice", () => {
    const raw = "ابعت الإيميل لـ maria@example.com ودخل رمز الربط ABCD-EFGH";
    const once = isolateBidi(raw);
    const twice = isolateBidi(once);

    expect(once).toContain(`${LRI}maria@example.com${PDI}`);
    expect(once).toContain(`${LRI}ABCD-EFGH${PDI}`);
    expect(twice).toBe(once);
  });
});

describe("Arabic pack compatibility: parseApprovalVerdict (table-driven safety suite)", () => {
  const CASES: ReadonlyArray<{
    label: string;
    text: string;
    token: string;
    involvesMoney?: boolean;
    involvesCall?: boolean;
    allowBareStrict?: boolean;
    expectedMatched: boolean;
    expectedApproved?: boolean;
    expectedRemainder?: string;
  }> = [
    { label: "Arabic strict approve + token on money", text: "موافق K7P2", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: true, expectedRemainder: "" },
    { label: "Arabic strict approve + lowercase token + remainder", text: "موافق k7p2 وفكرني أكلم ماما", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: true, expectedRemainder: "وفكرني أكلم ماما" },
    { label: "Arabic strict deny + token on call", text: "ارفض K7P2", token: "K7P2", involvesCall: true, expectedMatched: true, expectedApproved: false, expectedRemainder: "" },
    { label: "English strict approve + token on money", text: "yes K7P2", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: true, expectedRemainder: "" },
    { label: "English strict deny + token", text: "deny K7P2", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: false, expectedRemainder: "" },
    { label: "Arabic اعتمد + token on money", text: "اعتمد K7P2 لو سمحت", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: true, expectedRemainder: "" },
    { label: "Arabic أيوة + token on call", text: "أيوة K7P2", token: "K7P2", involvesCall: true, expectedMatched: true, expectedApproved: true, expectedRemainder: "" },

    { label: "Casual تمام + token BLOCKED on money", text: "تمام K7P2", token: "K7P2", involvesMoney: true, expectedMatched: false },
    { label: "Casual ماشي + token BLOCKED on money", text: "ماشي K7P2", token: "K7P2", involvesMoney: true, expectedMatched: false },
    { label: "Casual اوكي + token BLOCKED on call", text: "اوكي K7P2", token: "K7P2", involvesCall: true, expectedMatched: false },
    { label: "Casual طيب + token BLOCKED on call", text: "طيب K7P2", token: "K7P2", involvesCall: true, expectedMatched: false },
    { label: "Casual ok + token BLOCKED on money", text: "ok K7P2", token: "K7P2", involvesMoney: true, expectedMatched: false },
    { label: "Casual sure + token BLOCKED on call", text: "sure K7P2", token: "K7P2", involvesCall: true, expectedMatched: false },

    { label: "Bare تمام without token rejected", text: "تمام", token: "K7P2", allowBareStrict: true, expectedMatched: false },
    { label: "Bare ماشي without token rejected", text: "ماشي", token: "K7P2", allowBareStrict: true, expectedMatched: false },
    { label: "Bare طيب without token rejected", text: "طيب", token: "K7P2", allowBareStrict: true, expectedMatched: false },
    { label: "Bare ok without token rejected", text: "ok", token: "K7P2", allowBareStrict: true, expectedMatched: false },
    { label: "Bare sure without token rejected", text: "sure", token: "K7P2", allowBareStrict: true, expectedMatched: false },

    { label: "Casual تمام + token allowed on low-stakes non-money/non-call", text: "تمام K7P2", token: "K7P2", involvesMoney: false, involvesCall: false, expectedMatched: true, expectedApproved: true },

    { label: "طيب ارفض K7P2 denies cleanly", text: "طيب ارفض K7P2", token: "K7P2", involvesMoney: true, expectedMatched: true, expectedApproved: false },
    { label: "Mismatched token rejected", text: "موافق Z9M4", token: "K7P2", involvesMoney: false, expectedMatched: false },

    { label: "Bare موافق rejected when allowBareStrict=false", text: "موافق", token: "K7P2", allowBareStrict: false, expectedMatched: false },
    { label: "Bare موافق accepted when allowBareStrict=true", text: "موافق يا باشا", token: "K7P2", allowBareStrict: true, expectedMatched: true, expectedApproved: true },
    { label: "Bare لا accepted when allowBareStrict=true", text: "لا شكراً", token: "K7P2", allowBareStrict: true, expectedMatched: true, expectedApproved: false },
  ];

  it.each(CASES)("$label ($text)", (c) => {
    const res = parseApprovalVerdict(c.text, c.token, {
      involvesMoney: c.involvesMoney,
      involvesCall: c.involvesCall,
      allowBareStrict: c.allowBareStrict,
    });
    expect(res.matched).toBe(c.expectedMatched);
    if (c.expectedMatched) {
      expect(res.approved).toBe(c.expectedApproved);
      if (c.expectedRemainder !== undefined) {
        expect(res.remainder).toBe(c.expectedRemainder);
      }
    }
  });
});

describe("Arabic pack compatibility: Egyptian-friendly style guide presets", () => {
  it("provides concise, warm, and formal presets with guidelines and prompt renderer", () => {
    expect(Object.keys(EGYPTIAN_STYLE_PRESETS)).toEqual(["concise", "warm", "formal"]);
    for (const preset of Object.values(EGYPTIAN_STYLE_PRESETS)) {
      expect(preset.guidelines.length).toBeGreaterThanOrEqual(3);
      expect(preset.sampleConfirmations.length).toBeGreaterThanOrEqual(2);
      expect(preset.antiPatterns.length).toBeGreaterThanOrEqual(2);
    }

    const rendered = renderStyleGuidePrompt("concise");
    expect(rendered).toContain("مختصر وعملي");
    expect(rendered).toContain("القواعد:");
    expect(rendered).toContain("تجنب:");
  });
});
