// Copyright (c) the project owner

import { normalizeLocaleDigits } from "../bidi.js";
import {
  addCalendarDays,
  assembleDateTimeResult,
  extractWallClock,
  lastDayOfMonth,
  pad2,
  type DateTarget,
  type TimeTarget,
} from "../datetime-core.js";
import type {
  DateTimeParseResult,
  LocalePack,
  ReplyStylePreset,
  StyleTonePreset,
  SupportedLocaleId,
} from "../types.js";

function stripLatinAccents(s: string): string {
  return s.replace(/[A-Za-z\u00C0-\u024F]/g, (ch) =>
    ch.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
  );
}

function makeStylePresets(locale: string, conciseTitle: string, warmTitle: string, formalTitle: string): Readonly<Record<StyleTonePreset, ReplyStylePreset>> {
  return {
    concise: {
      id: "concise",
      titleLocal: conciseTitle,
      titleEn: `${locale} Concise`,
      targetRegister: `${locale.toLowerCase()}-concise`,
      maxSentencesDefault: 2,
      guidelines: ["Lead with the direct result or one short clarifying question.", "State times and amounts explicitly."],
      sampleGreetings: ["Hola.", "Bonjour."],
      sampleConfirmations: ["Confirmed.", "Saved."],
      sampleClarifications: ["AM or PM?"],
      antiPatterns: ["Verbose robotic preambles."],
    },
    warm: {
      id: "warm",
      titleLocal: warmTitle,
      titleEn: `${locale} Warm`,
      targetRegister: `${locale.toLowerCase()}-warm`,
      maxSentencesDefault: 3,
      guidelines: ["Use natural, helpful conversational tone.", "Confirm preference updates clearly."],
      sampleGreetings: ["Hello!"],
      sampleConfirmations: ["All set!"],
      sampleClarifications: ["Could you confirm the exact hour?"],
      antiPatterns: ["Stiff machine translation phrasing."],
    },
    formal: {
      id: "formal",
      titleLocal: formalTitle,
      titleEn: `${locale} Formal`,
      targetRegister: `${locale.toLowerCase()}-formal`,
      maxSentencesDefault: 4,
      guidelines: ["Use polite formal address (usted / vous / Sie / आप).", "Format schedules and totals clearly."],
      sampleGreetings: ["Good day."],
      sampleConfirmations: ["Your appointment is confirmed."],
      sampleClarifications: ["Please specify morning or evening."],
      antiPatterns: ["Casual slang in formal messages."],
    },
  };
}

interface GrammarKeywords {
  locale: SupportedLocaleId;
  dayAfterTomorrow: string[];
  tomorrow: string[];
  today: string[];
  endOfMonth: string[];
  inDaysRegex: RegExp;
  weekdays: Array<{ names: string[]; dow: number; label: string }>;
  morning: string[];
  afternoon: string[];
  evening: string[];
  hourPrefixRegex: RegExp;
}

function parseWithGrammar(
  g: GrammarKeywords,
  text: string,
  now: Date,
  tz: string,
): DateTimeParseResult {
  const localNow = extractWallClock(now, tz);
  const norm = stripLatinAccents(normalizeLocaleDigits(text.normalize("NFKC")))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  if (!norm) {
    return { matched: false, ambiguous: false, localeUsed: g.locale, timeZone: tz, candidates: [] };
  }

  const padded = ` ${norm.replace(/[.,;!?()]/g, " ").replace(/\s+/g, " ").trim()} `;
  const hasAny = (phrases: string[]) => phrases.some((p) => padded.includes(` ${p} `));

  const isAfterMidnight = localNow.hour >= 0 && localNow.hour < 4;
  const dates: DateTarget[] = [];
  let dateAmbiguousReason: string | undefined;

  // Strip morning phrases that reuse the word for "tomorrow" (e.g. Spanish "por la manana" / "de la manana")
  // before checking standalone "tomorrow" ("manana") so "proximo viernes por la manana" matches Friday!
  let datePadded = padded;
  for (const mp of g.morning) {
    datePadded = datePadded.split(` ${mp} `).join(" ");
  }
  const hasDatePhrase = (phrases: string[]) => phrases.some((p) => datePadded.includes(` ${p} `));

  const inDays = g.inDaysRegex.exec(norm);
  if (inDays) {
    const n = Number(inDays[1]);
    const target = addCalendarDays(localNow.year, localNow.month, localNow.day, n);
    dates.push({ year: target.year, month: target.month, day: target.day, label: `+${n}d` });
  } else if (hasDatePhrase(g.dayAfterTomorrow)) {
    const d2 = addCalendarDays(localNow.year, localNow.month, localNow.day, 2);
    if (isAfterMidnight) {
      const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
      dateAmbiguousReason = "Spoken after midnight (00:00–03:59)";
      dates.push(
        { year: d1.year, month: d1.month, day: d1.day, label: "+1d (before dawn)" },
        { year: d2.year, month: d2.month, day: d2.day, label: "+2d (calendar)" },
      );
    } else {
      dates.push({ year: d2.year, month: d2.month, day: d2.day, label: "+2d" });
    }
  } else if (hasDatePhrase(g.tomorrow)) {
    const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
    if (isAfterMidnight) {
      dateAmbiguousReason = "Spoken after midnight (00:00–03:59)";
      dates.push(
        { year: localNow.year, month: localNow.month, day: localNow.day, label: "later today (after sleep)" },
        { year: d1.year, month: d1.month, day: d1.day, label: "calendar tomorrow" },
      );
    } else {
      dates.push({ year: d1.year, month: d1.month, day: d1.day, label: "tomorrow" });
    }
  } else if (hasDatePhrase(g.today)) {
    dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "today" });
  } else if (hasDatePhrase(g.endOfMonth)) {
    const last = lastDayOfMonth(localNow.year, localNow.month);
    dates.push({ year: localNow.year, month: localNow.month, day: last, label: "end of month" });
  } else {
    for (const wd of g.weekdays) {
      if (hasDatePhrase(wd.names)) {
        let delta = (wd.dow - localNow.weekday + 7) % 7;
        if (delta === 0) delta = 7;
        const target = addCalendarDays(localNow.year, localNow.month, localNow.day, delta);
        dates.push({ year: target.year, month: target.month, day: target.day, label: wd.label });
        break;
      }
    }
  }

  // Time parsing
  const hasMorning = hasAny(g.morning);
  const hasAfternoon = hasAny(g.afternoon);
  const hasEvening = hasAny(g.evening);

  let explicitTime = false;
  let timeAmbiguousReason: string | undefined;
  const times: TimeTarget[] = [];

  const colonMatch = /\b(\d{1,2})(?::|h)(\d{2})\b/.exec(norm);
  const frenchHourOnly = /\b(\d{1,2})\s*h\b/.exec(norm);
  const prefMatch = !colonMatch && !frenchHourOnly ? g.hourPrefixRegex.exec(norm) : null;

  if (colonMatch || frenchHourOnly || prefMatch) {
    const rawH = Number((colonMatch ?? frenchHourOnly ?? prefMatch)![1]);
    const rawM = colonMatch ? Number(colonMatch[2]) : 0;
    if (rawH >= 0 && rawH <= 23 && rawM >= 0 && rawM <= 59) {
      explicitTime = true;
      if (rawH >= 13 || rawH === 0) {
        times.push({ hour: rawH, minute: rawM, label: `${pad2(rawH)}:${pad2(rawM)}` });
      } else if (hasMorning) {
        const h24 = rawH === 12 ? 0 : rawH;
        times.push({ hour: h24, minute: rawM, label: `${pad2(h24)}:${pad2(rawM)} AM` });
      } else if (hasAfternoon || hasEvening) {
        const h24 = rawH === 12 ? 12 : rawH + 12;
        times.push({ hour: h24, minute: rawM, label: `${pad2(h24)}:${pad2(rawM)} PM` });
      } else {
        const amH = rawH === 12 ? 0 : rawH;
        const pmH = rawH === 12 ? 12 : rawH + 12;
        timeAmbiguousReason = `Hour ${rawH} has no morning/evening qualifier`;
        times.push(
          { hour: amH, minute: rawM, label: `${pad2(amH)}:${pad2(rawM)} AM` },
          { hour: pmH, minute: rawM, label: `${pad2(pmH)}:${pad2(rawM)} PM` },
        );
      }
    }
  } else if (hasMorning) {
    explicitTime = true;
    times.push({ hour: 9, minute: 0, label: "09:00" });
  } else if (hasAfternoon) {
    explicitTime = true;
    times.push({ hour: 15, minute: 0, label: "15:00" });
  } else if (hasEvening) {
    explicitTime = true;
    times.push({ hour: 19, minute: 0, label: "19:00" });
  } else {
    times.push({ hour: 9, minute: 0, label: "09:00 (default)" });
  }

  if (dates.length === 0 && !explicitTime) {
    return { matched: false, ambiguous: false, localeUsed: g.locale, timeZone: tz, candidates: [] };
  }
  if (dates.length === 0 && explicitTime) {
    dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "today" });
  }

  return assembleDateTimeResult(g.locale, tz, dates, times, [dateAmbiguousReason, timeAmbiguousReason]);
}

// --- Spanish (es) ---
export const spanishPack: LocalePack = {
  id: "es",
  nameEn: "Spanish",
  direction: "ltr",
  cues: [
    { pattern: "por favor", weight: 2.5 },
    { pattern: "manana", weight: 2.2 },
    { pattern: "pasado manana", weight: 2.7 },
    { pattern: "reunion", weight: 2.0 },
    { pattern: "reservar", weight: 2.2 },
    { pattern: "reserva", weight: 2.0 },
    { pattern: "necesito", weight: 2.2 },
    { pattern: "quiero", weight: 2.2 },
    { pattern: "puedes", weight: 2.2 },
    { pattern: "recuerdame", weight: 2.5 },
    { pattern: "calendario", weight: 1.9 },
    { pattern: "fin de mes", weight: 2.4 },
    { pattern: "esta noche", weight: 2.2 },
    { pattern: "buenos dias", weight: 2.5 },
    { pattern: "muchas gracias", weight: 2.6 },
    { pattern: "gracias", weight: 1.9 },
    { pattern: "hola", weight: 2.0 },
    { pattern: "para", weight: 1.1 },
    { pattern: "con", weight: 0.9 },
  ],
  digitSystems: [{ name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ",", thousandsSeparator: "." }],
  approvals: {
    affirm: ["apruebo", "aprobado", "aprobar", "confirmo", "confirmar", "confirmado", "si", "autorizo"],
    deny: ["no", "rechazo", "rechazar", "rechazado", "deniego", "denegar"],
    explicitVerbs: ["apruebo", "aprobado", "aprobar", "confirmo", "confirmar", "autorizo", "rechazo", "rechazar", "deniego"],
    casualNeverApprove: ["vale", "dale", "bueno", "ok", "okay", "claro", "listo", "perfecto", "bien", "genial", "va"],
    politeFillers: ["por", "favor", "gracias", "muchas"],
  },
  stylePresets: makeStylePresets("Spanish", "Conciso", "Cálido", "Formal"),
  bidi: { isolatePhones: false, isolateUrls: false, isolateEmails: false, isolateHandles: false, isolateCodes: false },
  parseDateTime: (text, now, tz) =>
    parseWithGrammar(
      {
        locale: "es",
        dayAfterTomorrow: ["pasado manana"],
        tomorrow: ["manana"],
        today: ["hoy", "esta noche"],
        endOfMonth: ["fin de mes", "final de mes"],
        inDaysRegex: /\ben\s+(\d{1,3})\s+dias?\b/,
        weekdays: [
          { names: ["domingo"], dow: 0, label: "domingo" },
          { names: ["lunes"], dow: 1, label: "lunes" },
          { names: ["martes"], dow: 2, label: "martes" },
          { names: ["miercoles"], dow: 3, label: "miércoles" },
          { names: ["jueves"], dow: 4, label: "jueves" },
          { names: ["viernes"], dow: 5, label: "viernes" },
          { names: ["sabado"], dow: 6, label: "sábado" },
        ],
        morning: ["por la manana", "de la manana"],
        afternoon: ["por la tarde", "de la tarde"],
        evening: ["por la noche", "de la noche", "esta noche"],
        hourPrefixRegex: /\ba las?\s+(\d{1,2})\b/,
      },
      text,
      now,
      tz,
    ),
};

// --- French (fr) ---
export const frenchPack: LocalePack = {
  id: "fr",
  nameEn: "French",
  direction: "ltr",
  cues: [
    { pattern: "s il vous plait", weight: 2.6 },
    { pattern: "s il te plait", weight: 2.6 },
    { pattern: "bonjour", weight: 2.5 },
    { pattern: "bonsoir", weight: 2.5 },
    { pattern: "demain", weight: 2.4 },
    { pattern: "apres demain", weight: 2.7 },
    { pattern: "aujourd hui", weight: 2.5 },
    { pattern: "prochain", weight: 2.0 },
    { pattern: "vendredi", weight: 2.1 },
    { pattern: "jeudi", weight: 2.1 },
    { pattern: "reunion", weight: 1.7 },
    { pattern: "rendez vous", weight: 2.5 },
    { pattern: "peux tu", weight: 2.4 },
    { pattern: "pouvez vous", weight: 2.5 },
    { pattern: "fin du mois", weight: 2.4 },
    { pattern: "merci", weight: 2.1 },
    { pattern: "avec", weight: 1.3 },
  ],
  digitSystems: [{ name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ",", thousandsSeparator: " " }],
  approvals: {
    affirm: ["approuve", "j approuve", "approuver", "confirme", "je confirme", "confirmer", "oui", "autorise"],
    deny: ["non", "refuse", "je refuse", "refuser", "rejette", "rejeter"],
    explicitVerbs: ["approuve", "approuver", "confirme", "confirmer", "autorise", "refuse", "refuser", "rejette", "rejeter"],
    casualNeverApprove: ["d accord", "daccord", "ok", "okay", "ca marche", "parfait", "super", "bien", "ouais", "entendu"],
    politeFillers: ["merci", "beaucoup", "svp"],
  },
  stylePresets: makeStylePresets("French", "Concis", "Chaleureux", "Formel"),
  bidi: { isolatePhones: false, isolateUrls: false, isolateEmails: false, isolateHandles: false, isolateCodes: false },
  parseDateTime: (text, now, tz) =>
    parseWithGrammar(
      {
        locale: "fr",
        dayAfterTomorrow: ["apres demain", "apres-demain"],
        tomorrow: ["demain"],
        today: ["aujourd hui", "ce soir"],
        endOfMonth: ["fin du mois", "a la fin du mois"],
        inDaysRegex: /\bdans\s+(\d{1,3})\s+jours?\b/,
        weekdays: [
          { names: ["dimanche"], dow: 0, label: "dimanche" },
          { names: ["lundi"], dow: 1, label: "lundi" },
          { names: ["mardi"], dow: 2, label: "mardi" },
          { names: ["mercredi"], dow: 3, label: "mercredi" },
          { names: ["jeudi"], dow: 4, label: "jeudi" },
          { names: ["vendredi"], dow: 5, label: "vendredi" },
          { names: ["samedi"], dow: 6, label: "samedi" },
        ],
        morning: ["matin", "du matin"],
        afternoon: ["apres midi", "de l apres midi"],
        evening: ["soir", "du soir", "ce soir"],
        hourPrefixRegex: /\ba\s+(\d{1,2})\s*(?:heures?)?\b/,
      },
      text,
      now,
      tz,
    ),
};

// --- Portuguese (pt) ---
export const portuguesePack: LocalePack = {
  id: "pt",
  nameEn: "Portuguese",
  direction: "ltr",
  cues: [
    { pattern: "amanha", weight: 2.5 },
    { pattern: "depois de amanha", weight: 2.8 },
    { pattern: "hoje", weight: 2.2 },
    { pattern: "reuniao", weight: 2.4 },
    { pattern: "obrigado", weight: 2.5 },
    { pattern: "obrigada", weight: 2.5 },
    { pattern: "voce pode", weight: 2.5 },
    { pattern: "preciso", weight: 2.3 },
    { pattern: "marcar", weight: 1.9 },
    { pattern: "fim do mes", weight: 2.4 },
    { pattern: "bom dia", weight: 2.4 },
    { pattern: "boa tarde", weight: 2.5 },
    { pattern: "boa noite", weight: 2.4 },
    { pattern: "quero", weight: 2.3 },
    { pattern: "agora", weight: 2.2 },
    { pattern: "agora mesmo", weight: 2.6 },
    { pattern: "sexta feira", weight: 2.5 },
    { pattern: "quinta feira", weight: 2.5 },
    { pattern: "nao", weight: 2.0 },
  ],
  digitSystems: [{ name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ",", thousandsSeparator: "." }],
  approvals: {
    affirm: ["aprovo", "aprovado", "aprovar", "confirmo", "confirmado", "sim", "autorizo"],
    deny: ["nao", "recuso", "recusar", "rejeito", "rejeitar", "negar"],
    explicitVerbs: ["aprovo", "aprovado", "aprovar", "confirmo", "autorizo", "recuso", "rejeito", "rejeitar"],
    casualNeverApprove: ["beleza", "valeu", "ta bom", "tudo bem", "ok", "okay", "combinado", "show", "fechou", "bora"],
    politeFillers: ["por", "favor", "obrigado", "obrigada"],
  },
  stylePresets: makeStylePresets("Portuguese", "Conciso", "Cordial", "Formal"),
  bidi: { isolatePhones: false, isolateUrls: false, isolateEmails: false, isolateHandles: false, isolateCodes: false },
  parseDateTime: (text, now, tz) =>
    parseWithGrammar(
      {
        locale: "pt",
        dayAfterTomorrow: ["depois de amanha"],
        tomorrow: ["amanha"],
        today: ["hoje", "esta noite"],
        endOfMonth: ["fim do mes", "final do mes"],
        inDaysRegex: /\bem\s+(\d{1,3})\s+dias?\b/,
        weekdays: [
          { names: ["domingo"], dow: 0, label: "domingo" },
          { names: ["segunda", "segunda feira"], dow: 1, label: "segunda-feira" },
          { names: ["terca", "terca feira"], dow: 2, label: "terça-feira" },
          { names: ["quarta", "quarta feira"], dow: 3, label: "quarta-feira" },
          { names: ["quinta", "quinta feira"], dow: 4, label: "quinta-feira" },
          { names: ["sexta", "sexta feira"], dow: 5, label: "sexta-feira" },
          { names: ["sabado"], dow: 6, label: "sábado" },
        ],
        morning: ["de manha", "pela manha"],
        afternoon: ["a tarde", "de tarde"],
        evening: ["a noite", "de noite"],
        hourPrefixRegex: /\bas\s+(\d{1,2})\b/,
      },
      text,
      now,
      tz,
    ),
};

// --- German (de) ---
export const germanPack: LocalePack = {
  id: "de",
  nameEn: "German",
  direction: "ltr",
  cues: [
    { pattern: "bitte", weight: 2.5 },
    { pattern: "morgen", weight: 2.2 },
    { pattern: "ubermorgen", weight: 2.7 },
    { pattern: "heute", weight: 2.3 },
    { pattern: "termin", weight: 2.4 },
    { pattern: "besprechung", weight: 2.5 },
    { pattern: "kannst du", weight: 2.6 },
    { pattern: "konnen sie", weight: 2.6 },
    { pattern: "erinnere mich", weight: 2.6 },
    { pattern: "guten morgen", weight: 2.5 },
    { pattern: "danke", weight: 2.2 },
    { pattern: "monatsende", weight: 2.5 },
    { pattern: "freitag", weight: 2.3 },
    { pattern: "donnerstag", weight: 2.3 },
    { pattern: "nicht", weight: 1.9 },
    { pattern: "und", weight: 1.3 },
  ],
  digitSystems: [{ name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ",", thousandsSeparator: "." }],
  approvals: {
    affirm: ["genehmigen", "genehmige", "genehmigt", "bestatigen", "bestatige", "bestatigt", "ja", "zustimmen"],
    deny: ["nein", "ablehnen", "abgelehnt", "ich lehne ab", "verweigern"],
    explicitVerbs: ["genehmigen", "genehmige", "genehmigt", "bestatigen", "bestatige", "bestatigt", "ablehnen", "abgelehnt"],
    casualNeverApprove: ["alles klar", "passt", "ok", "okay", "gut", "super", "mach mal", "geht klar", "in ordnung", "genau"],
    politeFillers: ["bitte", "danke", "vielen", "dank"],
  },
  stylePresets: makeStylePresets("German", "Kompakt", "Freundlich", "Formell"),
  bidi: { isolatePhones: false, isolateUrls: false, isolateEmails: false, isolateHandles: false, isolateCodes: false },
  parseDateTime: (text, now, tz) =>
    parseWithGrammar(
      {
        locale: "de",
        dayAfterTomorrow: ["ubermorgen", "uebermorgen"],
        tomorrow: ["morgen"],
        today: ["heute", "heute abend"],
        endOfMonth: ["monatsende", "ende des monats"],
        inDaysRegex: /\bin\s+(\d{1,3})\s+tagen?\b/,
        weekdays: [
          { names: ["sonntag"], dow: 0, label: "Sonntag" },
          { names: ["montag"], dow: 1, label: "Montag" },
          { names: ["dienstag"], dow: 2, label: "Dienstag" },
          { names: ["mittwoch"], dow: 3, label: "Mittwoch" },
          { names: ["donnerstag"], dow: 4, label: "Donnerstag" },
          { names: ["freitag"], dow: 5, label: "Freitag" },
          { names: ["samstag"], dow: 6, label: "Samstag" },
        ],
        morning: ["morgens", "vormittags", "am morgen"],
        afternoon: ["nachmittags", "am nachmittag"],
        evening: ["abends", "am abend", "heute abend"],
        hourPrefixRegex: /\bum\s+(\d{1,2})(?:\s*uhr)?\b/,
      },
      text,
      now,
      tz,
    ),
};

// --- Hindi + Hinglish (hi) ---
export const hindiPack: LocalePack = {
  id: "hi",
  nameEn: "Hindi",
  direction: "ltr",
  supportedDialects: ["devanagari", "hinglish"],
  cues: [
    // Devanagari Hindi
    { pattern: "नमस्ते", weight: 2.7, dialect: "devanagari" },
    { pattern: "कृपया", weight: 2.6, dialect: "devanagari" },
    { pattern: "कल", weight: 2.2, dialect: "devanagari" },
    { pattern: "परसों", weight: 2.5, dialect: "devanagari" },
    { pattern: "आज", weight: 2.1, dialect: "devanagari" },
    { pattern: "बजे", weight: 2.4, dialect: "devanagari" },
    { pattern: "सुबह", weight: 2.2, dialect: "devanagari" },
    { pattern: "शाम", weight: 2.2, dialect: "devanagari" },
    { pattern: "मेरा", weight: 2.0, dialect: "devanagari" },
    { pattern: "करो", weight: 2.0, dialect: "devanagari" },
    { pattern: "दीजिए", weight: 2.4, dialect: "devanagari" },
    // Romanized Hinglish
    { pattern: "kya haal", weight: 2.7, dialect: "hinglish", romanized: true },
    { pattern: "namaste", weight: 2.6, dialect: "hinglish", romanized: true },
    { pattern: "kal subah", weight: 2.8, dialect: "hinglish", romanized: true },
    { pattern: "kal shaam", weight: 2.8, dialect: "hinglish", romanized: true },
    { pattern: "parso", weight: 2.5, dialect: "hinglish", romanized: true },
    { pattern: "aaj", weight: 2.3, dialect: "hinglish", romanized: true },
    { pattern: "baje", weight: 2.5, dialect: "hinglish", romanized: true },
    { pattern: "kar do", weight: 2.5, dialect: "hinglish", romanized: true },
    { pattern: "kardo", weight: 2.5, dialect: "hinglish", romanized: true },
    { pattern: "bhej do", weight: 2.6, dialect: "hinglish", romanized: true },
    { pattern: "yaad dilana", weight: 2.8, dialect: "hinglish", romanized: true },
    { pattern: "mujhe", weight: 2.5, dialect: "hinglish", romanized: true },
    { pattern: "mera", weight: 2.1, dialect: "hinglish", romanized: true },
    { pattern: "nahi", weight: 2.2, dialect: "hinglish", romanized: true },
    { pattern: "zaroor", weight: 2.3, dialect: "hinglish", romanized: true },
    { pattern: "abhi", weight: 2.3, dialect: "hinglish", romanized: true },
  ],
  digitSystems: [
    { name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ".", thousandsSeparator: "," },
    { name: "devanagari", zeroCodePoint: 0x0966, decimalSeparator: ".", thousandsSeparator: "," },
  ],
  approvals: {
    affirm: ["haan", "han", "swikar", "swikrit", "manzoor", "हां", "हाँ", "स्वीकार", "स्वीकृत", "मंजूर"],
    deny: ["nahi", "naa", "aswikar", "aswikrit", "mana", "नहीं", "अस्वीकार", "अस्वीकृत", "मना"],
    explicitVerbs: ["swikar", "swikrit", "manzoor", "aswikar", "aswikrit", "स्वीकार", "स्वीकृत", "अस्वीकार", "अस्वीकृत"],
    casualNeverApprove: ["thik hai", "theek hai", "acha", "accha", "chalo", "sahi hai", "ok", "okay", "ठीक है", "अच्छा"],
    politeFillers: ["ji", "kripya", "dhanyavad", "shukriya", "जी", "कृपया", "धन्यवाद"],
  },
  stylePresets: makeStylePresets("Hindi", "संक्षिप्त (Concise)", "मित्रवत (Warm)", "औपचारिक (Formal)"),
  bidi: { isolatePhones: false, isolateUrls: false, isolateEmails: false, isolateHandles: false, isolateCodes: false },
  parseDateTime: (text, now, tz) =>
    parseWithGrammar(
      {
        locale: "hi",
        dayAfterTomorrow: ["parso", "parson", "परसों"],
        tomorrow: ["kal", "कल"],
        today: ["aaj", "आज"],
        endOfMonth: ["mahine ke ant", "महीने के अंत"],
        inDaysRegex: /\b(\d{1,3})\s+din\s+mein\b/,
        weekdays: [
          { names: ["ravivar", "रविवार"], dow: 0, label: "Ravivar" },
          { names: ["somvar", "सोमवार"], dow: 1, label: "Somvar" },
          { names: ["mangalvar", "मंगलवार"], dow: 2, label: "Mangalvar" },
          { names: ["budhvar", "बुधवार"], dow: 3, label: "Budhvar" },
          { names: ["guruvar", "गुरुवार"], dow: 4, label: "Guruvar" },
          { names: ["shukravar", "शुक्रवार"], dow: 5, label: "Shukravar" },
          { names: ["shanivar", "शनिवार"], dow: 6, label: "Shanivar" },
        ],
        morning: ["subah", "सुबह"],
        afternoon: ["dopahar", "दोपहर"],
        evening: ["shaam", "raat", "शाम", "रात"],
        hourPrefixRegex: /\b(\d{1,2})\s*(?:baje|बजे)\b/,
      },
      text,
      now,
      tz,
    ),
};
