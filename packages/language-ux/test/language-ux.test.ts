// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import {
  detectLanguage,
  formatSafeNumber,
  getLocalePack,
  isolateBidi,
  listLocalePacks,
  LRI,
  normalizeLocaleDigits,
  parseApprovalVerdict,
  parseDateTime,
  parseSafeNumber,
  PDI,
  renderLocaleStyleGuide,
  type LocaleDialect,
  type SupportedLocaleId,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// 1(a) Locale Pack Registry & Contract
// ---------------------------------------------------------------------------

describe("1(a) Locale pack interface and registry", () => {
  it("registers all 7 global locale packs with complete lexicon, digit systems, style presets, and bidi config", () => {
    const packs = listLocalePacks();
    expect(packs.map((p) => p.id)).toEqual(["en", "ar", "es", "fr", "hi", "pt", "de"]);

    for (const pack of packs) {
      expect(["ltr", "rtl"]).toContain(pack.direction);
      expect(pack.cues.length).toBeGreaterThanOrEqual(5);
      expect(pack.digitSystems.length).toBeGreaterThanOrEqual(1);
      expect(pack.approvals.affirm.length).toBeGreaterThanOrEqual(3);
      expect(pack.approvals.deny.length).toBeGreaterThanOrEqual(3);
      expect(pack.approvals.casualNeverApprove.length).toBeGreaterThanOrEqual(4);
      expect(Object.keys(pack.stylePresets)).toEqual(["concise", "warm", "formal"]);
      expect(typeof pack.parseDateTime).toBe("function");
    }

    expect(getLocalePack("ar").direction).toBe("rtl");
    expect(getLocalePack("en").direction).toBe("ltr");
  });
});

// ---------------------------------------------------------------------------
// 1(b) detectLanguage across 48 labeled sentences (en, ar[4], es, fr, hi[2], pt, de, mixed)
// ---------------------------------------------------------------------------

const GLOBAL_SENTENCES: ReadonlyArray<{
  text: string;
  expectedLang: SupportedLocaleId | "mixed";
  expectedDialect?: LocaleDialect;
  note: string;
}> = [
  // English (6)
  { text: "Please book a window seat on tomorrow's flight to New York.", expectedLang: "en", note: "English flight booking" },
  { text: "Remind me at 7pm to review the quarterly budget spreadsheet.", expectedLang: "en", note: "English reminder" },
  { text: "Could you check my calendar for next Friday morning?", expectedLang: "en", note: "English calendar" },
  { text: "Send the summary to Sarah and cancel the afternoon meeting.", expectedLang: "en", note: "English action" },
  { text: "What did we decide during yesterday's product sync?", expectedLang: "en", note: "English question" },
  { text: "Schedule a 30-minute call in 3 days.", expectedLang: "en", note: "English relative date" },

  // Arabic — Egyptian, Gulf, Levantine, MSA (8)
  { text: "إزيك يا باشا عامل إيه النهارده؟ فكرني بالاجتماع", expectedLang: "ar", expectedDialect: "egyptian", note: "Arabic Egyptian" },
  { text: "عايز أحجز تذكرة سفر بكرة الصبح عشان الشغل", expectedLang: "ar", expectedDialect: "egyptian", note: "Arabic Egyptian travel" },
  { text: "شلونك طال عمرك؟ أبغى أشوف المواعيد الحين لاهنت", expectedLang: "ar", expectedDialect: "gulf", note: "Arabic Gulf" },
  { text: "الجو وايد زين اليوم في الرياض ما قصرت", expectedLang: "ar", expectedDialect: "gulf", note: "Arabic Gulf weather" },
  { text: "كيفك شو أخبارك؟ بدي أرتب اجتماع هلق كرمال المشروع", expectedLang: "ar", expectedDialect: "levantine", note: "Arabic Levantine" },
  { text: "تكرم عينك الوضع كتير منيح يسلمو", expectedLang: "ar", expectedDialect: "levantine", note: "Arabic Levantine thanks" },
  { text: "يرجى إرسال التقرير المالي غداً صباحاً من فضلك", expectedLang: "ar", expectedDialect: "msa", note: "Arabic MSA formal" },
  { text: "هل يمكنك تذكيري بالموعد القادم وكذلك مراجعة العقد؟", expectedLang: "ar", expectedDialect: "msa", note: "Arabic MSA question" },

  // Spanish (6)
  { text: "Hola, por favor reserva una mesa para mañana por la noche.", expectedLang: "es", note: "Spanish dinner booking" },
  { text: "¿Puedes revisar mi calendario para el próximo viernes?", expectedLang: "es", note: "Spanish calendar question" },
  { text: "Necesito enviar este correo ahora mismo, muchas gracias.", expectedLang: "es", note: "Spanish email" },
  { text: "Recuérdame pagar la factura a fin de mes.", expectedLang: "es", note: "Spanish end of month" },
  { text: "Buenos días, quiero cambiar el vuelo de pasado mañana.", expectedLang: "es", note: "Spanish flight change" },
  { text: "Todavía tenemos una reunión pendiente esta tarde.", expectedLang: "es", note: "Spanish afternoon meeting" },

  // French (6)
  { text: "Bonjour, pouvez-vous vérifier mon agenda pour demain matin s'il vous plaît ?", expectedLang: "fr", note: "French calendar" },
  { text: "Je voudrais réserver un billet de train pour vendredi prochain.", expectedLang: "fr", note: "French train booking" },
  { text: "Merci beaucoup, envoyez le rapport aujourd'hui.", expectedLang: "fr", note: "French report" },
  { text: "Rappelle-moi la réunion après-demain soir.", expectedLang: "fr", note: "French reminder" },
  { text: "Nous avons besoin d'un résumé avant la fin du mois.", expectedLang: "fr", note: "French end of month" },
  { text: "Est-ce que le rendez-vous de maintenant est confirmé ?", expectedLang: "fr", note: "French confirmation" },

  // Hindi — Devanagari & Hinglish romanized (8)
  { text: "नमस्ते कृपया कल सुबह की मीटिंग बुक करें धन्यवाद", expectedLang: "hi", expectedDialect: "devanagari", note: "Hindi Devanagari polite" },
  { text: "मुझे आज शाम तक रिपोर्ट चाहिए क्या आप भेज सकते हैं", expectedLang: "hi", expectedDialect: "devanagari", note: "Hindi Devanagari request" },
  { text: "अभी मेरा कैलेंडर देखो और कल याद दिलाना", expectedLang: "hi", expectedDialect: "devanagari", note: "Hindi Devanagari reminder" },
  { text: "bhai kal subah jaldi meeting book karo aur bhejo", expectedLang: "hi", expectedDialect: "hinglish", note: "Hinglish romanized action" },
  { text: "yaar mujhe aaj shaam tak batao kya hua", expectedLang: "hi", expectedDialect: "hinglish", note: "Hinglish romanized question" },
  { text: "namaste kripya abhi mera Paisa aur bill dekho dhanyavad", expectedLang: "hi", expectedDialect: "hinglish", note: "Hinglish formal romanized" },
  { text: "abhi chalo kal milte hain bhai shukriya", expectedLang: "hi", expectedDialect: "hinglish", note: "Hinglish casual" },
  { text: "kya tum parso tak ticket kar sakte ho yaar", expectedLang: "hi", expectedDialect: "hinglish", note: "Hinglish ticket" },

  // Portuguese (5)
  { text: "Bom dia, por favor você pode verificar minha reunião de amanhã?", expectedLang: "pt", note: "Portuguese calendar" },
  { text: "Preciso reservar um hotel hoje à noite, muito obrigado.", expectedLang: "pt", note: "Portuguese hotel" },
  { text: "Não tenho horários livres na próxima semana ainda.", expectedLang: "pt", note: "Portuguese availability" },
  { text: "Boa tarde, quero cancelar a assinatura agora mesmo.", expectedLang: "pt", note: "Portuguese cancellation" },
  { text: "Lembre-me de enviar o relatório amanhã cedo, obrigada.", expectedLang: "pt", note: "Portuguese reminder" },

  // German (5)
  { text: "Guten Morgen, bitte überprüfe meinen Kalender für morgen früh.", expectedLang: "de", note: "German calendar" },
  { text: "Ich möchte einen Flug für nächste Woche buchen, vielen Dank.", expectedLang: "de", note: "German flight" },
  { text: "Kannst du mir heute Abend eine kurze Zusammenfassung schicken?", expectedLang: "de", note: "German summary" },
  { text: "Wir haben übermorgen ein wichtiges Treffen im Büro.", expectedLang: "de", note: "German meeting" },
  { text: "Bitte erinnere mich jetzt sofort an die Rechnung.", expectedLang: "de", note: "German reminder" },

  // Code-switching / Mixed (4)
  { text: "Please check my calendar tomorrow morning دلوقتي يا باشا", expectedLang: "mixed", note: "English + Egyptian code-switch" },
  { text: "Can you schedule the team call tomorrow por favor muchas gracias", expectedLang: "mixed", note: "English + Spanish code-switch" },
  { text: "Please send the slides today भाई कल सुबह देखते हैं", expectedLang: "mixed", note: "English + Hindi code-switch" },
  { text: "Could you review the contract tomorrow s'il vous plaît merci beaucoup", expectedLang: "mixed", note: "English + French code-switch" },
];

describe("1(b) detectLanguage across 48 global sentences and code-switching", () => {
  it.each(GLOBAL_SENTENCES)(
    "detects [$expectedLang${expectedDialect ? ':' + expectedDialect : ''}] ($note): $text",
    ({ text, expectedLang, expectedDialect }) => {
      const res = detectLanguage(text);
      expect(res.language).toBe(expectedLang);
      if (expectedDialect) {
        expect(res.dialect).toBe(expectedDialect);
      }
      expect(res.confidence).toBeGreaterThan(0.5);
      expect(res.confidence).toBeLessThanOrEqual(1);
      expect(res.matchedCues.length).toBeGreaterThan(0);
    },
  );
});

// ---------------------------------------------------------------------------
// 1(c) parseDateTime across English, Spanish, French, and Arabic + Ambiguity
// ---------------------------------------------------------------------------

describe("1(c) parseDateTime (English-first + Spanish + French + Arabic + Timezones + Ambiguity)", () => {
  // Reference instant: Tuesday 2026-11-03 14:00:00 UTC
  // In America/New_York (EST, UTC-5 in Nov after Nov 1 DST fallback): 2026-11-03 09:00:00 Tue
  // In Europe/Madrid & Europe/Paris (CET, UTC+1 in Nov): 2026-11-03 15:00:00 Tue
  const REF_UTC = new Date("2026-11-03T14:00:00.000Z");

  it("parses English 'tomorrow at 7pm' with timezone conversion (America/New_York)", () => {
    const res = parseDateTime("Schedule dinner tomorrow at 7pm", REF_UTC, "America/New_York", "en");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(false);
    expect(res.localeUsed).toBe("en");
    expect(res.resolved?.localIso).toBe("2026-11-04T19:00:00");
    // 19:00 EST (UTC-5) = 00:00Z on Nov 5
    expect(res.resolved?.isoUtc).toBe("2026-11-05T00:00:00.000Z");
  });

  it("parses English 'next Friday morning', 'end of month', and 'in 3 days'", () => {
    const fri = parseDateTime("Let's sync next Friday morning", REF_UTC, "UTC", "en");
    expect(fri.ambiguous).toBe(false);
    expect(fri.resolved?.localIso).toBe("2026-11-06T09:00:00");

    const eom = parseDateTime("Pay rent at end of month at 5pm", REF_UTC, "UTC", "en");
    expect(eom.ambiguous).toBe(false);
    expect(eom.resolved?.localIso).toBe("2026-11-30T17:00:00");

    const in3 = parseDateTime("Follow up in 3 days at 2:30pm", REF_UTC, "UTC", "en");
    expect(in3.ambiguous).toBe(false);
    expect(in3.resolved?.localIso).toBe("2026-11-06T14:30:00");
  });

  it("returns explicit AM/PM candidates on ambiguous English 'tomorrow at 7' (never silently guesses)", () => {
    const res = parseDateTime("Call SyntheticName001 tomorrow at 7", REF_UTC, "America/Los_Angeles", "en");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(true);
    expect(res.resolved).toBeUndefined();
    expect(res.candidates.map((c) => c.localIso)).toEqual([
      "2026-11-04T07:00:00",
      "2026-11-04T19:00:00",
    ]);
  });

  it("returns Saturday and Sunday candidates on English 'next weekend'", () => {
    const res = parseDateTime("Let's hike next weekend", REF_UTC, "UTC", "en");
    expect(res.matched).toBe(true);
    expect(res.ambiguous).toBe(true);
    expect(res.candidates.map((c) => c.localIso)).toEqual([
      "2026-11-07T09:00:00",
      "2026-11-08T09:00:00",
    ]);
  });

  it("parses Spanish basics ('mañana a las 7 de la tarde', 'próximo viernes', 'fin de mes', 'en 3 días')", () => {
    const manana = parseDateTime("Reserva mesa mañana a las 7 de la tarde", REF_UTC, "Europe/Madrid", "es");
    expect(manana.matched).toBe(true);
    expect(manana.ambiguous).toBe(false);
    expect(manana.localeUsed).toBe("es");
    expect(manana.resolved?.localIso).toBe("2026-11-04T19:00:00");

    const viernes = parseDateTime("Reunión el próximo viernes por la mañana", REF_UTC, "Europe/Madrid", "es");
    expect(viernes.resolved?.localIso).toBe("2026-11-06T09:00:00");

    const finMes = parseDateTime("Pagar factura a fin de mes", REF_UTC, "Europe/Madrid", "es");
    expect(finMes.resolved?.localIso).toBe("2026-11-30T09:00:00");

    const enTres = parseDateTime("Revisar contrato en 3 días a las 16:30", REF_UTC, "Europe/Madrid", "es");
    expect(enTres.resolved?.localIso).toBe("2026-11-06T16:30:00");

    const ambigEs = parseDateTime("Llámame mañana a las 7", REF_UTC, "Europe/Madrid", "es");
    expect(ambigEs.ambiguous).toBe(true);
    expect(ambigEs.candidates).toHaveLength(2);
  });

  it("parses French basics ('demain à 19h', 'vendredi prochain matin', 'fin du mois', 'dans 3 jours')", () => {
    const demain = parseDateTime("Dîner demain à 19h30", REF_UTC, "Europe/Paris", "fr");
    expect(demain.matched).toBe(true);
    expect(demain.ambiguous).toBe(false);
    expect(demain.localeUsed).toBe("fr");
    expect(demain.resolved?.localIso).toBe("2026-11-04T19:30:00");

    const vendredi = parseDateTime("Point d'équipe vendredi prochain matin", REF_UTC, "Europe/Paris", "fr");
    expect(vendredi.resolved?.localIso).toBe("2026-11-06T09:00:00");

    const finMois = parseDateTime("Envoyer le bilan à la fin du mois", REF_UTC, "Europe/Paris", "fr");
    expect(finMois.resolved?.localIso).toBe("2026-11-30T09:00:00");

    const dansTrois = parseDateTime("Rappel dans 3 jours à 8h du soir", REF_UTC, "Europe/Paris", "fr");
    expect(dansTrois.resolved?.localIso).toBe("2026-11-06T20:00:00");
  });

  it("auto-delegates to Arabic pack without explicit localeHint", () => {
    const ar = parseDateTime("كلمني بكرة الساعة ٧ بالليل", REF_UTC, "Africa/Cairo");
    expect(ar.matched).toBe(true);
    expect(ar.localeUsed).toBe("ar");
    expect(ar.resolved?.localIso).toBe("2026-11-04T19:00:00");
  });
});

// ---------------------------------------------------------------------------
// 1(d) Strict Multilingual parseApprovalVerdict (Table-Driven Across All 7 Packs)
// ---------------------------------------------------------------------------

describe("1(d) Strict multilingual parseApprovalVerdict", () => {
  const VALID_TOKEN_VERDICTS: ReadonlyArray<{
    pack: SupportedLocaleId;
    text: string;
    expectedApproved: boolean;
  }> = [
    { pack: "en", text: "approve K7P2", expectedApproved: true },
    { pack: "en", text: "yes K7P2", expectedApproved: true },
    { pack: "en", text: "reject K7P2", expectedApproved: false },
    { pack: "es", text: "apruebo K7P2", expectedApproved: true },
    { pack: "es", text: "rechazar K7P2", expectedApproved: false },
    { pack: "fr", text: "approuve K7P2", expectedApproved: true },
    { pack: "fr", text: "refuser K7P2", expectedApproved: false },
    { pack: "ar", text: "موافق K7P2", expectedApproved: true },
    { pack: "ar", text: "ارفض K7P2", expectedApproved: false },
    { pack: "hi", text: "haan K7P2", expectedApproved: true },
    { pack: "hi", text: "स्वीकार K7P2", expectedApproved: true },
    { pack: "hi", text: "अस्वीकार K7P2", expectedApproved: false },
    { pack: "pt", text: "aprovo K7P2", expectedApproved: true },
    { pack: "pt", text: "rejeitar K7P2", expectedApproved: false },
    { pack: "de", text: "genehmigen K7P2", expectedApproved: true },
    { pack: "de", text: "ablehnen K7P2", expectedApproved: false },
  ];

  it.each(VALID_TOKEN_VERDICTS)(
    "accepts strict [$pack] verdict '$text' -> approved=$expectedApproved",
    ({ pack, text, expectedApproved }) => {
      const res = parseApprovalVerdict(text, "K7P2", {
        localeHint: pack,
        involvesMoney: true,
        involvesCall: true,
      });
      expect(res.matched).toBe(true);
      expect(res.approved).toBe(expectedApproved);
      expect(res.usedToken).toBe(true);
    },
  );

  const CASUAL_NEVER_APPROVE_CASES: ReadonlyArray<{ pack: SupportedLocaleId; phrase: string }> = [
    { pack: "en", phrase: "ok" },
    { pack: "en", phrase: "sure" },
    { pack: "en", phrase: "sounds good" },
    { pack: "es", phrase: "vale" },
    { pack: "es", phrase: "dale" },
    { pack: "es", phrase: "bueno" },
    { pack: "fr", phrase: "d'accord" },
    { pack: "fr", phrase: "ça marche" },
    { pack: "ar", phrase: "ماشي" },
    { pack: "ar", phrase: "تمام" },
    { pack: "ar", phrase: "طيب" },
    { pack: "hi", phrase: "thik hai" },
    { pack: "hi", phrase: "अच्छा" },
    { pack: "pt", phrase: "beleza" },
    { pack: "pt", phrase: "tá bom" },
    { pack: "de", phrase: "alles klar" },
    { pack: "de", phrase: "passt" },
  ];

  it.each(CASUAL_NEVER_APPROVE_CASES)(
    "NEVER approves casual [$pack] phrase '$phrase' (neither bare nor with token)",
    ({ pack, phrase }) => {
      const bare = parseApprovalVerdict(phrase, "K7P2", {
        localeHint: pack,
        allowBareStrict: true,
      });
      expect(bare.matched).toBe(false);
      expect(bare.rejectedCasual).toBe(true);

      const withTokenStrict = parseApprovalVerdict(`${phrase} K7P2`, "K7P2", pack);
      expect(withTokenStrict.matched).toBe(false);
      expect(withTokenStrict.rejectedCasual).toBe(true);

      const withTokenMoney = parseApprovalVerdict(`${phrase} K7P2`, "K7P2", {
        localeHint: pack,
        involvesMoney: true,
        allowCasualWithTokenOnLowStakes: true,
      });
      expect(withTokenMoney.matched).toBe(false);
      expect(withTokenMoney.rejectedCasual).toBe(true);
    },
  );
});

// ---------------------------------------------------------------------------
// 1(e) BiDi Isolation, Safe Numbers, and Style Guide Renderer
// ---------------------------------------------------------------------------

describe("1(e) Safe number helpers, BiDi isolation, and locale style guides", () => {
  it("normalizes Arabic-Indic, Eastern Arabic, and Devanagari digits and parses locale numbers safely", () => {
    expect(normalizeLocaleDigits("١٢٣٤ - ۱۲۳۴ - १२३४")).toBe("1234 - 1234 - 1234");
    expect(parseSafeNumber("١,٢٥٠.٧٥", "ar")).toBe(1250.75);
    expect(parseSafeNumber("1.250,75", "de")).toBe(1250.75);
    expect(parseSafeNumber("1 250,50", "fr")).toBe(1250.5);
    expect(parseSafeNumber("१२५०.५०", "hi")).toBe(1250.5);
  });

  it("formats safe numbers and wraps formatted values in LRI..PDI for RTL locales", () => {
    const rtlFormatted = formatSafeNumber(1250.5, "ar", { minimumFractionDigits: 2 });
    expect(rtlFormatted.startsWith(LRI)).toBe(true);
    expect(rtlFormatted.endsWith(PDI)).toBe(true);
    expect(rtlFormatted).toContain("1,250.50");

    const ltrFormatted = formatSafeNumber(1250.5, "en", { minimumFractionDigits: 2 });
    expect(ltrFormatted).toBe("1,250.50");

    const rtlSentence = isolateBidi("ادفع لـ @vendor-bot على https://pay.example/inv واكتب K7P2");
    expect(rtlSentence).toContain(`${LRI}@vendor-bot${PDI}`);
    expect(rtlSentence).toContain(`${LRI}https://pay.example/inv${PDI}`);
    expect(rtlSentence).toContain(`${LRI}K7P2${PDI}`);
  });

  it("renders structured style guides in English and other packs", () => {
    const enGuide = renderLocaleStyleGuide("en", "concise");
    expect(enGuide).toContain("Reply Style (English");
    expect(enGuide).toContain("Guidelines:");

    const esGuide = renderLocaleStyleGuide("es", "warm");
    expect(esGuide).toContain("Spanish");
  });
});
