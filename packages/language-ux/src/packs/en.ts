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
} from "../types.js";

const EN_WEEKDAYS: ReadonlyArray<{ names: string[]; dow: number; label: string }> = [
  { names: ["sunday", "sun"], dow: 0, label: "Sunday" },
  { names: ["monday", "mon"], dow: 1, label: "Monday" },
  { names: ["tuesday", "tue", "tues"], dow: 2, label: "Tuesday" },
  { names: ["wednesday", "wed"], dow: 3, label: "Wednesday" },
  { names: ["thursday", "thu", "thur", "thurs"], dow: 4, label: "Thursday" },
  { names: ["friday", "fri"], dow: 5, label: "Friday" },
  { names: ["saturday", "sat"], dow: 6, label: "Saturday" },
];

function parseEnglishTimePart(norm: string): {
  explicit: boolean;
  ambiguousReason?: string;
  times: TimeTarget[];
} {
  // 1. Explicit 12h with am/pm: "7pm", "7:30 pm", "11:15am", "at 7 p.m."
  const ampmMatch = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i.exec(norm);
  if (ampmMatch) {
    const rawH = Number(ampmMatch[1]);
    const rawM = ampmMatch[2] ? Number(ampmMatch[2]) : 0;
    const isPm = ampmMatch[3]!.toLowerCase().startsWith("p");
    if (rawH >= 1 && rawH <= 12 && rawM >= 0 && rawM <= 59) {
      const h24 = isPm ? (rawH === 12 ? 12 : rawH + 12) : rawH === 12 ? 0 : rawH;
      return {
        explicit: true,
        times: [{ hour: h24, minute: rawM, label: `${pad2(h24)}:${pad2(rawM)}` }],
      };
    }
  }

  const hasMorning = /\b(in the morning|morning)\b/.test(norm);
  const hasAfternoon = /\b(in the afternoon|afternoon)\b/.test(norm);
  const hasEvening = /\b(in the evening|evening|tonight|at night)\b/.test(norm);
  const hasNoon = /\b(at noon|noon|midday)\b/.test(norm);
  const hasMidnight = /\b(at midnight|midnight)\b/.test(norm);

  // 2. "at HH:MM" or "at H" or standalone "HH:MM"
  const colonMatch = /\b(?:at\s+)?(\d{1,2}):(\d{2})\b/.exec(norm);
  const atHourMatch = !colonMatch ? /\bat\s+(\d{1,2})(?:\s*o'?clock)?\b/.exec(norm) : null;

  if (colonMatch || atHourMatch) {
    const rawH = Number((colonMatch ?? atHourMatch)![1]);
    const rawM = colonMatch ? Number(colonMatch[2]) : 0;
    if (rawH >= 0 && rawH <= 23 && rawM >= 0 && rawM <= 59) {
      if (rawH >= 13 || rawH === 0) {
        return {
          explicit: true,
          times: [{ hour: rawH, minute: rawM, label: `${pad2(rawH)}:${pad2(rawM)}` }],
        };
      }
      if (hasMorning) {
        const h24 = rawH === 12 ? 0 : rawH;
        return { explicit: true, times: [{ hour: h24, minute: rawM, label: `${pad2(h24)}:${pad2(rawM)} (morning)` }] };
      }
      if (hasAfternoon || hasEvening) {
        const h24 = rawH === 12 ? 12 : rawH + 12;
        return { explicit: true, times: [{ hour: h24, minute: rawM, label: `${pad2(h24)}:${pad2(rawM)} (PM)` }] };
      }
      // Ambiguous 1..12 without AM/PM!
      const amH = rawH === 12 ? 0 : rawH;
      const pmH = rawH === 12 ? 12 : rawH + 12;
      return {
        explicit: true,
        ambiguousReason: `Hour ${rawH} has no AM/PM qualifier`,
        times: [
          { hour: amH, minute: rawM, label: `${pad2(amH)}:${pad2(rawM)} AM` },
          { hour: pmH, minute: rawM, label: `${pad2(pmH)}:${pad2(rawM)} PM` },
        ],
      };
    }
  }

  if (hasNoon) return { explicit: true, times: [{ hour: 12, minute: 0, label: "12:00 (noon)" }] };
  if (hasMidnight) return { explicit: true, times: [{ hour: 0, minute: 0, label: "00:00 (midnight)" }] };
  if (hasMorning) return { explicit: true, times: [{ hour: 9, minute: 0, label: "09:00 (morning)" }] };
  if (hasAfternoon) return { explicit: true, times: [{ hour: 14, minute: 0, label: "14:00 (afternoon)" }] };
  if (hasEvening) return { explicit: true, times: [{ hour: 19, minute: 0, label: "19:00 (evening)" }] };

  return { explicit: false, times: [{ hour: 9, minute: 0, label: "09:00 (default)" }] };
}

export function parseEnglishDateTime(
  text: string,
  now: Date = new Date(),
  tz = "UTC",
): DateTimeParseResult {
  const localNow = extractWallClock(now, tz);
  const norm = normalizeLocaleDigits(text.normalize("NFKC"))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  if (!norm) {
    return { matched: false, ambiguous: false, localeUsed: "en", timeZone: tz, candidates: [] };
  }

  const isAfterMidnight = localNow.hour >= 0 && localNow.hour < 4;
  const dates: DateTarget[] = [];
  let dateAmbiguousReason: string | undefined;

  const inDaysMatch = /\bin\s+(\d{1,3})\s+days?\b/.exec(norm);
  if (inDaysMatch) {
    const n = Number(inDaysMatch[1]);
    const target = addCalendarDays(localNow.year, localNow.month, localNow.day, n);
    dates.push({ year: target.year, month: target.month, day: target.day, label: `in ${n} days` });
  } else if (/\bday after tomorrow\b/.test(norm)) {
    const d2 = addCalendarDays(localNow.year, localNow.month, localNow.day, 2);
    if (isAfterMidnight) {
      const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
      dateAmbiguousReason = "Spoken after midnight (00:00–03:59): 'day after tomorrow' may mean +1 or +2 calendar days";
      dates.push(
        { year: d1.year, month: d1.month, day: d1.day, label: "day after tomorrow (+1d before dawn)" },
        { year: d2.year, month: d2.month, day: d2.day, label: "day after tomorrow (+2 calendar days)" },
      );
    } else {
      dates.push({ year: d2.year, month: d2.month, day: d2.day, label: "day after tomorrow" });
    }
  } else if (/\btomorrow\b|\btmrw\b/.test(norm)) {
    const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
    if (isAfterMidnight) {
      dateAmbiguousReason = "Spoken after midnight (00:00–03:59): 'tomorrow' may mean later today (after sleep) or calendar tomorrow";
      dates.push(
        { year: localNow.year, month: localNow.month, day: localNow.day, label: "later today (after sleep)" },
        { year: d1.year, month: d1.month, day: d1.day, label: "calendar tomorrow" },
      );
    } else {
      dates.push({ year: d1.year, month: d1.month, day: d1.day, label: "tomorrow" });
    }
  } else if (/\b(today|tonight)\b/.test(norm)) {
    dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "today" });
  } else if (/\b(end of (?:the )?month|eom)\b/.test(norm)) {
    const last = lastDayOfMonth(localNow.year, localNow.month);
    dates.push({
      year: localNow.year,
      month: localNow.month,
      day: last,
      label: `end of month (${localNow.year}-${pad2(localNow.month)}-${pad2(last)})`,
    });
  } else if (/\b(this weekend|next weekend)\b/.test(norm)) {
    // Western Saturday–Sunday weekend
    let deltaToSat = (6 - localNow.weekday + 7) % 7;
    if (deltaToSat === 0) deltaToSat = 7;
    const sat = addCalendarDays(localNow.year, localNow.month, localNow.day, deltaToSat);
    const sun = addCalendarDays(localNow.year, localNow.month, localNow.day, deltaToSat + 1);
    dateAmbiguousReason = "Weekend spans Saturday and Sunday; specify exact day";
    dates.push(
      { year: sat.year, month: sat.month, day: sat.day, label: "Saturday" },
      { year: sun.year, month: sun.month, day: sun.day, label: "Sunday" },
    );
  } else {
    for (const wd of EN_WEEKDAYS) {
      const hit = wd.names.some((n) => new RegExp(`\\b(?:next\\s+|this\\s+|on\\s+)?${n}\\b`).test(norm));
      if (hit) {
        let delta = (wd.dow - localNow.weekday + 7) % 7;
        if (delta === 0) delta = 7;
        const target = addCalendarDays(localNow.year, localNow.month, localNow.day, delta);
        dates.push({
          year: target.year,
          month: target.month,
          day: target.day,
          label: `${wd.label} (${target.year}-${pad2(target.month)}-${pad2(target.day)})`,
        });
        break;
      }
    }
  }

  const timeParsed = parseEnglishTimePart(norm);

  if (dates.length === 0 && !timeParsed.explicit) {
    return { matched: false, ambiguous: false, localeUsed: "en", timeZone: tz, candidates: [] };
  }

  if (dates.length === 0 && timeParsed.explicit) {
    if (isAfterMidnight) {
      const d1 = addCalendarDays(localNow.year, localNow.month, localNow.day, 1);
      dateAmbiguousReason = "Time given after midnight without explicit date";
      dates.push(
        { year: localNow.year, month: localNow.month, day: localNow.day, label: "today" },
        { year: d1.year, month: d1.month, day: d1.day, label: "tomorrow" },
      );
    } else {
      dates.push({ year: localNow.year, month: localNow.month, day: localNow.day, label: "today" });
    }
  }

  return assembleDateTimeResult("en", tz, dates, timeParsed.times, [
    dateAmbiguousReason,
    timeParsed.ambiguousReason,
  ]);
}

const EN_STYLE_PRESETS: Readonly<Record<StyleTonePreset, ReplyStylePreset>> = {
  concise: {
    id: "concise",
    titleLocal: "Concise & Direct",
    titleEn: "Concise & Direct",
    targetRegister: "en-concise",
    maxSentencesDefault: 2,
    guidelines: [
      "Lead with the outcome, confirmation, or single clarifying question.",
      "Avoid filler preambles ('Certainly!', 'I would be happy to help!').",
      "State dates, times, amounts, and timezones explicitly.",
    ],
    sampleGreetings: ["Hi!", "Morning — what's on deck?"],
    sampleConfirmations: ["Booked table for 2 at Nopa, Thu Nov 5 at 7:00 PM PT.", "Noted — updated your seat preference to window."],
    sampleClarifications: ["Did you mean 7:00 AM or 7:00 PM?", "Should I book Saturday or Sunday?"],
    antiPatterns: ["Certainly! As an AI assistant, I would be delighted to..."],
  },
  warm: {
    id: "warm",
    titleLocal: "Warm & Executive",
    titleEn: "Warm & Executive",
    targetRegister: "en-warm",
    maxSentencesDefault: 3,
    guidelines: [
      "Sound like a sharp, trusted human chief-of-staff: warm, calm, and proactive.",
      "Acknowledge user corrections gracefully and confirm they are locked in.",
      "Keep mobile text threads scannable.",
    ],
    sampleGreetings: ["Good morning! Ready whenever you are.", "Hey — how can I help today?"],
    sampleConfirmations: ["All set: your flight is held and added to your calendar.", "Got it, updated that so I won't ask again."],
    sampleClarifications: ["Just to be sure before I confirm: 7:00 AM or 7:00 PM?", "Total comes to $120 — reply 'approve' with the code to pay."],
    antiPatterns: ["Overly robotic disclaimers or stiff corporate jargon."],
  },
  formal: {
    id: "formal",
    titleLocal: "Formal & Structured",
    titleEn: "Formal & Structured",
    targetRegister: "en-formal",
    maxSentencesDefault: 4,
    guidelines: [
      "Use crisp professional prose suitable for external correspondence and briefings.",
      "Present multi-item options as clean bullet points with ISO/explicit timestamps.",
      "State merchant, total, and policy conditions clearly on any approval prompt.",
    ],
    sampleGreetings: ["Good afternoon. How may I assist you?", "Here is your morning schedule summary."],
    sampleConfirmations: ["Confirmed: meeting scheduled for Thursday, Nov 5 at 09:00 EST.", "Your preference record has been updated."],
    sampleClarifications: ["Please clarify whether you prefer 07:00 AM or 07:00 PM.", "To authorize this payment, reply 'approve' followed by the confirmation token."],
    antiPatterns: ["Slang or ambiguous abbreviations in external-facing drafts."],
  },
};

export const englishPack: LocalePack = {
  id: "en",
  nameEn: "English",
  direction: "ltr",
  cues: [
    { pattern: "please", weight: 1.8 },
    { pattern: "schedule", weight: 2.0 },
    { pattern: "tomorrow", weight: 2.0 },
    { pattern: "today", weight: 1.6 },
    { pattern: "meeting", weight: 1.7 },
    { pattern: "calendar", weight: 1.9 },
    { pattern: "remind me", weight: 2.4 },
    { pattern: "can you", weight: 2.1 },
    { pattern: "could you", weight: 2.2 },
    { pattern: "would you", weight: 2.1 },
    { pattern: "what did", weight: 2.0 },
    { pattern: "check my", weight: 2.2 },
    { pattern: "book a", weight: 2.2 },
    { pattern: "flight", weight: 1.6 },
    { pattern: "window seat", weight: 2.2 },
    { pattern: "morning", weight: 1.5 },
    { pattern: "evening", weight: 1.5 },
    { pattern: "next week", weight: 2.0 },
    { pattern: "end of month", weight: 2.3 },
    { pattern: "the", weight: 1.1 },
    { pattern: "and", weight: 1.0 },
    { pattern: "with", weight: 1.0 },
    { pattern: "for", weight: 0.9 },
    { pattern: "this week", weight: 1.9 },
  ],
  digitSystems: [
    { name: "ascii", zeroCodePoint: 0x0030, decimalSeparator: ".", thousandsSeparator: "," },
  ],
  approvals: {
    affirm: ["yes", "y", "yep", "approve", "approved", "confirm", "confirmed", "go ahead", "do it", "book it", "authorize"],
    deny: ["no", "n", "nope", "nah", "deny", "denied", "decline", "declined", "reject", "rejected", "dont", "don't"],
    explicitVerbs: ["approve", "approved", "confirm", "confirmed", "authorize", "deny", "denied", "decline", "declined", "reject", "rejected"],
    casualNeverApprove: ["ok", "okay", "k", "sure", "sounds good", "yeah", "yea", "fine", "cool", "alright", "bet", "works", "works for me", "looks good", "lgtm"],
    politeFillers: ["please", "pls", "thanks", "thank", "you", "thx", "ty"],
  },
  stylePresets: EN_STYLE_PRESETS,
  bidi: {
    isolatePhones: false,
    isolateUrls: false,
    isolateEmails: false,
    isolateHandles: false,
    isolateCodes: false,
  },
  parseDateTime: parseEnglishDateTime,
};
