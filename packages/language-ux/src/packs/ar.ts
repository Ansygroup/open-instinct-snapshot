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
  ArabicDialect,
  DateTimeParseResult,
  LanguageCue,
  LocalePack,
  ReplyStylePreset,
  StyleTonePreset,
} from "../types.js";

const DIACRITICS_AND_TATWEEL_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ALEF_RE = /[أإآٱ]/g;
const YAA_RE = /[ىئ]/g;
const TEH_MARBUTA_RE = /ة/g;

export function normalizeArabicSurface(input: string): string {
  return normalizeLocaleDigits(input.normalize("NFKC"))
    .replace(DIACRITICS_AND_TATWEEL_RE, "")
    .replace(ALEF_RE, "ا")
    .replace(YAA_RE, "ي")
    .replace(TEH_MARBUTA_RE, "ه")
    .toLowerCase()
    .replace(/[،؛؟!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-]/g, (m) => (m === ":" ? ":" : " "))
    .replace(/\s+/g, " ")
    .trim();
}

export interface ArabicDialectCue {
  dialect: ArabicDialect;
  pattern: string;
  weight: number;
  arabizi?: boolean;
}

export const ARABIC_DIALECT_CUES: readonly ArabicDialectCue[] = [
  // Egyptian
  { dialect: "egyptian", pattern: "ازيك", weight: 2.5 },
  { dialect: "egyptian", pattern: "عامل ايه", weight: 2.8 },
  { dialect: "egyptian", pattern: "اخبارك ايه", weight: 2.5 },
  { dialect: "egyptian", pattern: "عايز", weight: 2.2 },
  { dialect: "egyptian", pattern: "عايزه", weight: 2.2 },
  { dialect: "egyptian", pattern: "عاوز", weight: 2.2 },
  { dialect: "egyptian", pattern: "ازاي", weight: 2.4 },
  { dialect: "egyptian", pattern: "دلوقتي", weight: 2.5 },
  { dialect: "egyptian", pattern: "النهارده", weight: 2.5 },
  { dialect: "egyptian", pattern: "امبارح", weight: 2.3 },
  { dialect: "egyptian", pattern: "بكره", weight: 1.5 },
  { dialect: "egyptian", pattern: "بعد بكره", weight: 1.8 },
  { dialect: "egyptian", pattern: "كده", weight: 2.0 },
  { dialect: "egyptian", pattern: "ليه", weight: 1.4 },
  { dialect: "egyptian", pattern: "فين", weight: 1.8 },
  { dialect: "egyptian", pattern: "عشان", weight: 1.4 },
  { dialect: "egyptian", pattern: "علشان", weight: 2.0 },
  { dialect: "egyptian", pattern: "بتاع", weight: 2.3 },
  { dialect: "egyptian", pattern: "بتاعت", weight: 2.3 },
  { dialect: "egyptian", pattern: "بتاعي", weight: 2.3 },
  { dialect: "egyptian", pattern: "معلش", weight: 2.0 },
  { dialect: "egyptian", pattern: "خالص", weight: 1.7 },
  { dialect: "egyptian", pattern: "قوي", weight: 1.3 },
  { dialect: "egyptian", pattern: "اوي", weight: 2.0 },
  { dialect: "egyptian", pattern: "ماشي", weight: 1.4 },
  { dialect: "egyptian", pattern: "خلاص", weight: 1.2 },
  { dialect: "egyptian", pattern: "طيب", weight: 0.8 },
  { dialect: "egyptian", pattern: "بص", weight: 1.6 },
  { dialect: "egyptian", pattern: "شوفلي", weight: 1.8 },
  { dialect: "egyptian", pattern: "هاتلي", weight: 2.2 },
  { dialect: "egyptian", pattern: "ابعتلي", weight: 2.0 },
  { dialect: "egyptian", pattern: "فكرني", weight: 2.0 },
  { dialect: "egyptian", pattern: "كلملي", weight: 2.0 },
  { dialect: "egyptian", pattern: "الجاي", weight: 1.5 },
  { dialect: "egyptian", pattern: "الجايه", weight: 1.5 },
  { dialect: "egyptian", pattern: "امتي", weight: 2.2 },
  { dialect: "egyptian", pattern: "حاجه", weight: 2.0 },
  { dialect: "egyptian", pattern: "مفيش", weight: 2.4 },
  { dialect: "egyptian", pattern: "مبحبش", weight: 2.5 },
  { dialect: "egyptian", pattern: "مش", weight: 1.5 },
  { dialect: "egyptian", pattern: "يا باشا", weight: 2.5 },
  { dialect: "egyptian", pattern: "يا فندم", weight: 2.4 },
  { dialect: "egyptian", pattern: "يا ريت", weight: 1.3 },
  { dialect: "egyptian", pattern: "بالليل", weight: 1.4 },
  // Egyptian Arabizi
  { dialect: "egyptian", pattern: "3ayez", weight: 2.6, arabizi: true },
  { dialect: "egyptian", pattern: "3ayza", weight: 2.6, arabizi: true },
  { dialect: "egyptian", pattern: "7aga", weight: 2.5, arabizi: true },
  { dialect: "egyptian", pattern: "delwa2ty", weight: 2.8, arabizi: true },
  { dialect: "egyptian", pattern: "elnaharda", weight: 2.8, arabizi: true },
  { dialect: "egyptian", pattern: "ezayak", weight: 2.7, arabizi: true },
  { dialect: "egyptian", pattern: "ezayek", weight: 2.7, arabizi: true },
  { dialect: "egyptian", pattern: "3amel eh", weight: 2.8, arabizi: true },
  { dialect: "egyptian", pattern: "keda", weight: 2.0, arabizi: true },
  { dialect: "egyptian", pattern: "mafeesh", weight: 2.5, arabizi: true },
  { dialect: "egyptian", pattern: "bokra", weight: 2.0, arabizi: true },
  { dialect: "egyptian", pattern: "3ashan", weight: 2.0, arabizi: true },
  { dialect: "egyptian", pattern: "3araby", weight: 2.0, arabizi: true },
  { dialect: "egyptian", pattern: "eb3at", weight: 2.3, arabizi: true },
  { dialect: "egyptian", pattern: "ba2a", weight: 2.3, arabizi: true },

  // Gulf
  { dialect: "gulf", pattern: "شلونك", weight: 2.7 },
  { dialect: "gulf", pattern: "شلون", weight: 2.4 },
  { dialect: "gulf", pattern: "وشلون", weight: 2.6 },
  { dialect: "gulf", pattern: "ابغي", weight: 2.5 },
  { dialect: "gulf", pattern: "ابي", weight: 2.1 },
  { dialect: "gulf", pattern: "ابا", weight: 2.2 },
  { dialect: "gulf", pattern: "الحين", weight: 2.4 },
  { dialect: "gulf", pattern: "ذلحين", weight: 2.6 },
  { dialect: "gulf", pattern: "دحين", weight: 2.5 },
  { dialect: "gulf", pattern: "باجر", weight: 2.6 },
  { dialect: "gulf", pattern: "وايد", weight: 2.7 },
  { dialect: "gulf", pattern: "واجد", weight: 2.5 },
  { dialect: "gulf", pattern: "مره حلو", weight: 2.2 },
  { dialect: "gulf", pattern: "زين", weight: 1.9 },
  { dialect: "gulf", pattern: "طال عمرك", weight: 2.8 },
  { dialect: "gulf", pattern: "يعطيك العافيه", weight: 1.6 },
  { dialect: "gulf", pattern: "قواك الله", weight: 2.6 },
  { dialect: "gulf", pattern: "وش", weight: 2.1 },
  { dialect: "gulf", pattern: "ويش", weight: 2.3 },
  { dialect: "gulf", pattern: "اشفيك", weight: 2.5 },
  { dialect: "gulf", pattern: "عيل", weight: 2.4 },
  { dialect: "gulf", pattern: "يبيله", weight: 2.7 },
  { dialect: "gulf", pattern: "لاهنت", weight: 2.6 },
  { dialect: "gulf", pattern: "لا هنت", weight: 2.6 },
  { dialect: "gulf", pattern: "السالفه", weight: 2.3 },
  { dialect: "gulf", pattern: "فديتك", weight: 2.3 },
  { dialect: "gulf", pattern: "ابشر", weight: 2.2 },
  { dialect: "gulf", pattern: "تو الناس", weight: 2.5 },
  { dialect: "gulf", pattern: "ما قصرت", weight: 1.9 },
  { dialect: "gulf", pattern: "shlonak", weight: 2.7, arabizi: true },
  { dialect: "gulf", pattern: "al7een", weight: 2.6, arabizi: true },
  { dialect: "gulf", pattern: "abgha", weight: 2.6, arabizi: true },
  { dialect: "gulf", pattern: "wayed", weight: 2.7, arabizi: true },
  { dialect: "gulf", pattern: "bajer", weight: 2.5, arabizi: true },

  // Levantine
  { dialect: "levantine", pattern: "كيفك", weight: 2.5 },
  { dialect: "levantine", pattern: "شو اخبارك", weight: 2.7 },
  { dialect: "levantine", pattern: "شو", weight: 2.2 },
  { dialect: "levantine", pattern: "بدي", weight: 2.6 },
  { dialect: "levantine", pattern: "بدك", weight: 2.5 },
  { dialect: "levantine", pattern: "هلق", weight: 2.7 },
  { dialect: "levantine", pattern: "هلا", weight: 1.2 },
  { dialect: "levantine", pattern: "هلأ", weight: 2.7 },
  { dialect: "levantine", pattern: "اسا", weight: 2.2 },
  { dialect: "levantine", pattern: "كتير", weight: 2.4 },
  { dialect: "levantine", pattern: "منيح", weight: 2.6 },
  { dialect: "levantine", pattern: "منيحه", weight: 2.6 },
  { dialect: "levantine", pattern: "مبارح", weight: 2.3 },
  { dialect: "levantine", pattern: "بكرا", weight: 2.2 },
  { dialect: "levantine", pattern: "ليش", weight: 1.8 },
  { dialect: "levantine", pattern: "وين", weight: 1.6 },
  { dialect: "levantine", pattern: "عنجد", weight: 2.6 },
  { dialect: "levantine", pattern: "كرمال", weight: 2.6 },
  { dialect: "levantine", pattern: "مشان", weight: 2.4 },
  { dialect: "levantine", pattern: "زلمه", weight: 2.6 },
  { dialect: "levantine", pattern: "تكرم عينك", weight: 2.8 },
  { dialect: "levantine", pattern: "يسلمو", weight: 2.3 },
  { dialect: "levantine", pattern: "ما في", weight: 2.0 },
  { dialect: "levantine", pattern: "baddi", weight: 2.6, arabizi: true },
  { dialect: "levantine", pattern: "7alla2", weight: 2.7, arabizi: true },
  { dialect: "levantine", pattern: "halla2", weight: 2.7, arabizi: true },
  { dialect: "levantine", pattern: "kteer", weight: 2.5, arabizi: true },
  { dialect: "levantine", pattern: "mnee7", weight: 2.7, arabizi: true },
  { dialect: "levantine", pattern: "kifak", weight: 2.5, arabizi: true },

  // MSA
  { dialect: "msa", pattern: "اريد", weight: 2.1 },
  { dialect: "msa", pattern: "ارغب", weight: 2.3 },
  { dialect: "msa", pattern: "يرجي", weight: 2.5 },
  { dialect: "msa", pattern: "الرجاء", weight: 2.4 },
  { dialect: "msa", pattern: "سوف", weight: 2.4 },
  { dialect: "msa", pattern: "غدا", weight: 2.1 },
  { dialect: "msa", pattern: "الان", weight: 1.7 },
  { dialect: "msa", pattern: "ماذا", weight: 2.3 },
  { dialect: "msa", pattern: "لماذا", weight: 2.3 },
  { dialect: "msa", pattern: "كيف حالك", weight: 2.3 },
  { dialect: "msa", pattern: "متي", weight: 2.0 },
  { dialect: "msa", pattern: "حيث", weight: 2.3 },
  { dialect: "msa", pattern: "كذلك", weight: 2.1 },
  { dialect: "msa", pattern: "ايضا", weight: 1.8 },
  { dialect: "msa", pattern: "القادم", weight: 1.9 },
  { dialect: "msa", pattern: "القادمه", weight: 1.9 },
  { dialect: "msa", pattern: "صباحا", weight: 1.6 },
  { dialect: "msa", pattern: "مساء", weight: 1.6 },
  { dialect: "msa", pattern: "هل يمكنك", weight: 2.5 },
  { dialect: "msa", pattern: "من فضلك", weight: 2.0 },
  { dialect: "msa", pattern: "جدوله", weight: 1.9 },
  { dialect: "msa", pattern: "تذكيري", weight: 1.9 },
  { dialect: "msa", pattern: "الموعد", weight: 1.4 },
  { dialect: "msa", pattern: "التقرير", weight: 1.5 },
];

function hasPhrase(haystack: string, ...phrases: string[]): boolean {
  const padded = ` ${haystack} `;
  return phrases.some((p) => padded.includes(` ${p} `));
}

function execUnicodeToken(haystack: string, innerPattern: string): RegExpExecArray | null {
  const re = new RegExp(`(?:^|\\s)(?:${innerPattern})(?=\\s|$)`);
  return re.exec(haystack);
}

const WEEKDAY_MAP: ReadonlyArray<{ names: string[]; dow: number; arLabel: string }> = [
  { names: ["الاحد", "احد", "حد", "الحد"], dow: 0, arLabel: "الأحد" },
  { names: ["الاثنين", "الاتنين", "اثنين", "اتنين"], dow: 1, arLabel: "الاثنين" },
  { names: ["الثلاثاء", "التلات", "ثلاثاء", "تلات"], dow: 2, arLabel: "الثلاثاء" },
  { names: ["الاربعاء", "الاربع", "اربعاء", "اربع"], dow: 3, arLabel: "الأربعاء" },
  { names: ["الخميس", "خميس"], dow: 4, arLabel: "الخميس" },
  { names: ["الجمعه", "جمعه"], dow: 5, arLabel: "الجمعة" },
  { names: ["السبت", "سبت"], dow: 6, arLabel: "السبت" },
];

const WORD_HOURS: Readonly<Record<string, number>> = {
  واحده: 1,
  وحده: 1,
  اتنين: 2,
  اثنين: 2,
  تلاته: 3,
  ثلاثه: 3,
  اربعه: 4,
  خمسه: 5,
  سته: 6,
  سبعه: 7,
  تمانيه: 8,
  ثمانيه: 8,
  تسعه: 9,
  عشره: 10,
  حداشر: 11,
  احدعشر: 11,
  اتناشر: 12,
  اثناعشر: 12,
};

function parseArabicTimePart(norm: string): {
  explicit: boolean;
  ambiguousReason?: string;
  times: TimeTarget[];
} {
  const hasMorning = hasPhrase(norm, "الصبح", "صباحا", "صباح", "ص", "الفجر", "بدري");
  const hasNoon = hasPhrase(norm, "الظهر", "الضهر", "ظهرا");
  const hasAfternoon = hasPhrase(norm, "العصر", "عصرا", "بعد الظهر", "بعد الضهر");
  const hasEvening = hasPhrase(norm, "بالليل", "بليل", "مساء", "م", "المغرب", "العشاء", "العشا");

  let minuteOffset = 0;
  let hasMinuteModifier = false;
  if (hasPhrase(norm, "ونص", "ونصف")) {
    minuteOffset = 30;
    hasMinuteModifier = true;
  } else if (hasPhrase(norm, "الا ربع")) {
    minuteOffset = -15;
    hasMinuteModifier = true;
  } else if (hasPhrase(norm, "وربع")) {
    minuteOffset = 15;
    hasMinuteModifier = true;
  } else if (hasPhrase(norm, "الا تلت", "الا ثلث")) {
    minuteOffset = -20;
    hasMinuteModifier = true;
  } else if (hasPhrase(norm, "وتلت", "وثلث")) {
    minuteOffset = 20;
    hasMinuteModifier = true;
  }

  let rawHour: number | undefined;
  let rawMinute: number | undefined;

  const colonMatch = /(?:^|\s)(\d{1,2}):(\d{2})(?=\s|$)/.exec(norm);
  if (colonMatch) {
    rawHour = Number(colonMatch[1]);
    rawMinute = Number(colonMatch[2]);
  } else {
    const hourAfterWord = execUnicodeToken(norm, "(?:الساعه|ساعه|ع الساعه|علي الساعه)\\s+(\\d{1,2})");
    if (hourAfterWord) {
      rawHour = Number(hourAfterWord[1]);
    } else {
      for (const [word, hVal] of Object.entries(WORD_HOURS)) {
        if (
          (hasPhrase(norm, `الساعه ${word}`) || hasPhrase(norm, word)) &&
          (hasPhrase(norm, "الساعه") || hasMorning || hasEvening || hasAfternoon || hasNoon || hasMinuteModifier)
        ) {
          rawHour = hVal;
          break;
        }
      }
      if (rawHour === undefined) {
        const bareWithDaypart = execUnicodeToken(
          norm,
          "(\\d{1,2})\\s+(?:ونص\\s+|وربع\\s+|الا ربع\\s+)?(?:الصبح|صباحا|ص|بالليل|بليل|مساء|م|الظهر|الضهر|العصر)",
        );
        if (bareWithDaypart) {
          rawHour = Number(bareWithDaypart[1]);
        }
      }
    }
  }

  if (rawHour !== undefined && (rawHour < 0 || rawHour > 23 || (rawMinute !== undefined && rawMinute > 59))) {
    return { explicit: false, times: [] };
  }

  const applyOffset = (h24: number, baseMin: number): { hour: number; minute: number } => {
    let total = h24 * 60 + baseMin + (rawMinute === undefined ? minuteOffset : 0);
    total = ((total % 1440) + 1440) % 1440;
    return { hour: Math.floor(total / 60), minute: total % 60 };
  };

  if (rawHour !== undefined) {
    const baseMin = rawMinute ?? 0;

    if (rawHour >= 13 || rawHour === 0) {
      const t = applyOffset(rawHour, baseMin);
      return {
        explicit: true,
        times: [{ ...t, label: `${pad2(t.hour)}:${pad2(t.minute)}` }],
      };
    }

    if (hasMorning) {
      const h24 = rawHour === 12 ? 0 : rawHour;
      const t = applyOffset(h24, baseMin);
      return { explicit: true, times: [{ ...t, label: `${pad2(t.hour)}:${pad2(t.minute)} صباحاً` }] };
    }
    if (hasEvening || hasAfternoon) {
      const h24 = rawHour < 12 ? rawHour + 12 : 12;
      const t = applyOffset(h24, baseMin);
      return { explicit: true, times: [{ ...t, label: `${pad2(t.hour)}:${pad2(t.minute)} مساءً` }] };
    }
    if (hasNoon) {
      const h24 = rawHour === 12 ? 12 : rawHour < 6 ? rawHour + 12 : rawHour;
      const t = applyOffset(h24, baseMin);
      return { explicit: true, times: [{ ...t, label: `${pad2(t.hour)}:${pad2(t.minute)} ظهراً` }] };
    }

    const amH24 = rawHour === 12 ? 0 : rawHour;
    const pmH24 = rawHour === 12 ? 12 : rawHour + 12;
    const am = applyOffset(amH24, baseMin);
    const pm = applyOffset(pmH24, baseMin);
    return {
      explicit: true,
      ambiguousReason: `Hour ${rawHour} has no AM/PM indicator (صباحاً or مساءً)`,
      times: [
        { ...am, label: `${pad2(am.hour)}:${pad2(am.minute)} صباحاً (AM)` },
        { ...pm, label: `${pad2(pm.hour)}:${pad2(pm.minute)} مساءً (PM)` },
      ],
    };
  }

  if (hasMorning) return { explicit: true, times: [{ hour: 9, minute: 0, label: "09:00 الصبح" }] };
  if (hasNoon) return { explicit: true, times: [{ hour: 12, minute: 0, label: "12:00 الظهر" }] };
  if (hasAfternoon) return { explicit: true, times: [{ hour: 16, minute: 0, label: "16:00 العصر" }] };
  if (hasEvening) return { explicit: true, times: [{ hour: 20, minute: 0, label: "20:00 بالليل" }] };

  return { explicit: false, times: [{ hour: 9, minute: 0, label: "09:00 (default morning)" }] };
}

export function parseArabicDateTime(
  text: string,
  now: Date = new Date(),
  tz = "Africa/Cairo",
): DateTimeParseResult {
  const localNow = extractWallClock(now, tz);
  const norm = normalizeArabicSurface(text);

  if (!norm) {
    return { matched: false, ambiguous: false, localeUsed: "ar", timeZone: tz, candidates: [] };
  }

  const isAfterMidnightWindow = localNow.hour >= 0 && localNow.hour < 4;
  const dates: DateTarget[] = [];
  let dateAmbiguousReason: string | undefined;

  if (hasPhrase(norm, "بعد بكره", "بعد بكرا", "بعد غد", "عقب باجر")) {
    const d2 = addCalendarDays(localNow.year, localNow.month, localNow.day, 2);
    if (isAfterMidnightWindow) {
      const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
      dateAmbiguousReason = "Phrase spoken after midnight (00:00–03:59): 'بعد بكرة' may mean +1 or +2 calendar days";
      dates.push(
        { year: d1.year, month: d1.month, day: d1.day, label: "بعد بكرة (+1 day before dawn)" },
        { year: d2.year, month: d2.month, day: d2.day, label: "بعد بكرة (+2 calendar days)" },
      );
    } else {
      dates.push({ year: d2.year, month: d2.month, day: d2.day, label: "بعد بكرة" });
    }
  } else if (hasPhrase(norm, "بكره", "بكرا", "غدا", "باجر")) {
    const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
    if (isAfterMidnightWindow) {
      dateAmbiguousReason = "Phrase spoken after midnight (00:00–03:59): 'بكرة' may mean later today (after sleep) or calendar tomorrow";
      dates.push(
        { year: localNow.year, month: localNow.month, day: localNow.day, label: "اليوم بعد النوم (after sleep)" },
        { year: d1.year, month: d1.month, day: d1.day, label: "بكرة تقويمياً (calendar tomorrow)" },
      );
    } else {
      dates.push({ year: d1.year, month: d1.month, day: d1.day, label: "بكرة" });
    }
  } else if (hasPhrase(norm, "النهارده", "النهاردا", "اليوم", "هاليوم")) {
    dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "النهارده" });
  } else if (hasPhrase(norm, "اخر الشهر", "نهايه الشهر")) {
    const lastDay = lastDayOfMonth(localNow.year, localNow.month);
    dates.push({
      year: localNow.year,
      month: localNow.month,
      day: lastDay,
      label: `آخر الشهر (${localNow.year}-${pad2(localNow.month)}-${pad2(lastDay)})`,
    });
  } else if (hasPhrase(norm, "اول الشهر الجاي", "اول الشهر القادم")) {
    const nextMonth = localNow.month === 12 ? 1 : localNow.month + 1;
    const nextYear = localNow.month === 12 ? localNow.year + 1 : localNow.year;
    dates.push({
      year: nextYear,
      month: nextMonth,
      day: 1,
      label: `أول الشهر الجاي (${nextYear}-${pad2(nextMonth)}-01)`,
    });
  } else if (hasPhrase(norm, "الويك اند", "الويكاند", "عطله نهايه الاسبوع")) {
    let deltaToFri = (5 - localNow.weekday + 7) % 7;
    if (deltaToFri === 0) deltaToFri = 7;
    const fri = addCalendarDays(localNow.year, localNow.month, localNow.day, deltaToFri);
    const sat = addCalendarDays(localNow.year, localNow.month, localNow.day, deltaToFri + 1);
    dateAmbiguousReason = "Weekend spans Friday and Saturday; specify exact day";
    dates.push(
      { year: fri.year, month: fri.month, day: fri.day, label: "الجمعة (Friday)" },
      { year: sat.year, month: sat.month, day: sat.day, label: "السبت (Saturday)" },
    );
  } else {
    for (const entry of WEEKDAY_MAP) {
      const matchedName = entry.names.find(
        (n) => hasPhrase(norm, n) || hasPhrase(norm, `يوم ${n}`),
      );
      if (matchedName) {
        let delta = (entry.dow - localNow.weekday + 7) % 7;
        if (delta === 0) delta = 7;
        const target = addCalendarDays(localNow.year, localNow.month, localNow.day, delta);
        dates.push({
          year: target.year,
          month: target.month,
          day: target.day,
          label: `${entry.arLabel} (${target.year}-${pad2(target.month)}-${pad2(target.day)})`,
        });
        break;
      }
    }
  }

  const timeParsed = parseArabicTimePart(norm);

  if (dates.length === 0 && !timeParsed.explicit) {
    return { matched: false, ambiguous: false, localeUsed: "ar", timeZone: tz, candidates: [] };
  }

  if (dates.length === 0 && timeParsed.explicit) {
    if (isAfterMidnightWindow) {
      const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
      dateAmbiguousReason = "Time given after midnight without explicit date";
      dates.push(
        { year: localNow.year, month: localNow.month, day: localNow.day, label: "اليوم" },
        { year: d1.year, month: d1.month, day: d1.day, label: "غداً" },
      );
    } else {
      dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "اليوم" });
    }
  }

  return assembleDateTimeResult("ar", tz, dates, timeParsed.times, [
    dateAmbiguousReason,
    timeParsed.ambiguousReason,
  ]);
}

export const ARABIC_STYLE_PRESETS: Readonly<Record<StyleTonePreset, ReplyStylePreset>> = {
  concise: {
    id: "concise",
    titleLocal: "مختصر وعملي (مصري خفيف)",
    titleEn: "Concise & Action-First (Light Egyptian)",
    targetRegister: "ar-EG-light",
    maxSentencesDefault: 2,
    guidelines: [
      "ادخل في النتيجة أو الإجراء مباشرة من أول جملة من غير مقدمات طويلة.",
      "استخدم عامية مصرية راقية وخفيفة مفهومة لكل العرب (زي: حجزتلك، سجلت الميعاد، تحب أكد؟).",
      "اكتب الأرقام والتواريخ بوضوح، وحافظ على الكود أو الرابط في سطر واضح.",
      "لو فيه غموض في الوقت (زي الساعة ٧ من غير الصبح أو بالليل)، اسأل سؤال واحد قصير ومحدد.",
    ],
    sampleGreetings: ["أهلاً بيك!", "صباح الخير، أؤمرني."],
    sampleConfirmations: [
      "حجزتلك الترابيزة يوم الخميس الساعة ٨ بالليل.",
      "سجلت المعلومة عندي ومش هنساها.",
    ],
    sampleClarifications: [
      "تقصد الساعة ٧ الصبح ولا ٧ بالليل؟",
      "تحب أحجز يوم الجمعة ولا السبت؟",
    ],
    antiPatterns: [
      "بالتأكيد! يسعدني جداً مساعدتك في هذا الأمر بكل سرور...",
      "بصفتي مساعداً ذكياً اصطناعياً...",
    ],
  },
  warm: {
    id: "warm",
    titleLocal: "ودود وقريب (مصري طبيعي)",
    titleEn: "Warm & Conversational (Natural Egyptian)",
    targetRegister: "ar-EG-warm",
    maxSentencesDefault: 4,
    guidelines: [
      "اتكلم بروح مصرية ودودة وطبيعية كأنك مساعد شخصي شاطر وفاهم صاحب الشغل كويس.",
      "استخدم تعبيرات لطيفة في محلها (زي: ولا يهمك، من عيوني، تمام كدة، يومك جميل) من غير مبالغة.",
      "لما المستخدم يصحح معلومة، اقبل التصحيح ببساطة وأكدله إنك عدلتها نهائياً.",
      "راعي فروق اللهجات لو اللي بيكلمك خليجي أو شامي، وخليك مرن ومفهوم.",
    ],
    sampleGreetings: [
      "أهلاً يا غالي، نهارك زي الفل!",
      "مساء النور، قولي محتاج نخلص إيه النهارده؟",
    ],
    sampleConfirmations: [
      "من عيوني، ظبطتلك الميعاد في الكالندر وبعتلك التأكيد.",
      "ولا يهمك، عدلتها عندي خلاص إنك بتحب القهوة سادة.",
    ],
    sampleClarifications: [
      "عشان مظبطش ميعاد غلط بس: قصدك بكرة التلات بعد النوم ولا الأربعاء؟",
      "المبلغ كدة ١٢٠ دولار، لو موافق ابعتلي (موافق) مع الكود عشان أنفذ على طول.",
    ],
    antiPatterns: [
      "لقد قمت بمعالجة طلبكم الكريم بنجاح...",
      "استخدام عامية مبالغ فيها أو غير مهذبة.",
    ],
  },
  formal: {
    id: "formal",
    titleLocal: "رسمي ومهني (فصحى معاصرة / مصري رسمي)",
    titleEn: "Formal & Executive (Modern Standard / Executive Cairo)",
    targetRegister: "ar-MSA-modern",
    maxSentencesDefault: 4,
    guidelines: [
      "استخدم عربية فصحى معاصرة وسلسة أو لهجة مهنية رسمية تناسب المراسلات والإيميلات والتقارير.",
      "خاطب المستخدم أو جهات الاتصال الخارجية بأسلوب مهذب (حضرتك / أستاذ / دكتور).",
      "اعرض الخيارات والملخصات في نقاط مرتبة وواضحة مع ذكر التوقيت والمنطقة الزمنية.",
      "في طلبات الموافقة المالية أو المكالمات، اذكر التفاصيل كاملة (الجهة، المبلغ، الموعد) بوضوح تام.",
    ],
    sampleGreetings: [
      "أهلاً بحضرتك، كيف يمكنني المساعدة اليوم؟",
      "مساء الخير، إليك ملخص المواعيد والمهام المطلوبة.",
    ],
    sampleConfirmations: [
      "تم تأكيد الموعد يوم الخميس الموافق ٥ نوفمبر الساعة ٠٩:٠٠ صباحاً بتوقيت القاهرة.",
      "تم تحديث تفضيلات حضرتك في الذاكرة الدائمة بنجاح.",
    ],
    sampleClarifications: [
      "يرجى التوضيح: هل الموعد المطلوب الساعة ٠٧:٠٠ صباحاً أم ٠٧:٠٠ مساءً؟",
      "لإتمام عملية الدفع، يرجى الرد بكلمة (موافق) متبوعة برمز التأكيد.",
    ],
    antiPatterns: [
      "خلط العامية الدارجة داخل الخطابات الرسمية الموجهة للعملاء.",
      "الإطالة الإنشائية غير المفيدة.",
    ],
  },
};

const arLanguageCues: LanguageCue[] = ARABIC_DIALECT_CUES.map((c) => ({
  pattern: c.pattern,
  weight: c.weight,
  dialect: c.dialect,
  ...(c.arabizi ? { romanized: true } : {}),
}));

export const arabicPack: LocalePack = {
  id: "ar",
  nameEn: "Arabic",
  direction: "rtl",
  supportedDialects: ["egyptian", "gulf", "levantine", "msa"],
  cues: arLanguageCues,
  digitSystems: [
    { name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ".", thousandsSeparator: "," },
    { name: "arabic-indic", zeroCodePoint: 0x0660, decimalSeparator: ".", thousandsSeparator: "," },
    { name: "eastern-arabic-indic", zeroCodePoint: 0x06f0, decimalSeparator: ".", thousandsSeparator: "," },
  ],
  approvals: {
    affirm: ["موافق", "موافقه", "اوافق", "نعم", "ايوه", "ايوا", "اعتمد", "اكد", "نفذ", "توكيد", "توكل علي الله"],
    deny: ["لا", "لاا", "ارفض", "رفض", "مرفوض", "الغاء", "الغي", "بلاش"],
    explicitVerbs: ["موافق", "موافقه", "اوافق", "اعتمد", "ارفض", "رفض", "مرفوض"],
    casualNeverApprove: ["تمام", "ماشي", "اوكي", "اوك", "طيب", "حلو", "جميل", "قشطه", "خلاص", "زين"],
    politeFillers: ["يا", "باشا", "فندم", "رييس", "لو", "سمحت", "من", "فضلك", "شكرا", "جزيلا"],
  },
  stylePresets: ARABIC_STYLE_PRESETS,
  bidi: {
    isolatePhones: true,
    isolateUrls: true,
    isolateEmails: true,
    isolateHandles: true,
    isolateCodes: true,
  },
  parseDateTime: parseArabicDateTime,
};
