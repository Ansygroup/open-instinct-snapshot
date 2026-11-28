// Copyright (c) the project owner

/**
 * Shared timezone wall-clock math and candidate builder used by all locale date-time parsers.
 */
import type { DateTimeCandidate, DateTimeParseResult, SupportedLocaleId } from "./types.js";

interface WallClock {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  weekday: number; // 0=Sun .. 6=Sat
}

export interface DateTarget {
  year: number;
  month: number;
  day: number;
  label: string;
}

export interface TimeTarget {
  hour: number;
  minute: number;
  label: string;
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatLocalIso(y: number, m: number, d: number, hh: number, mm: number, ss = 0): string {
  return `${y}-${pad2(m)}-${pad2(d)}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`;
}

export function extractWallClock(instant: Date, timeZone: string): WallClock {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
  const parts = fmt.formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "0";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));
  const second = Number(get("second"));
  const wdStr = get("weekday");
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = wdMap[wdStr] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, hour, minute, second, weekday };
}

function wallClockToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const targetUtcLikeMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guessMs = targetUtcLikeMs;

  for (let i = 0; i < 3; i++) {
    const wc = extractWallClock(new Date(guessMs), timeZone);
    const observedMs = Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, wc.second, 0);
    const diffMs = targetUtcLikeMs - observedMs;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }

  return new Date(guessMs);
}

export function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): { year: number; month: number; day: number; weekday: number } {
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
    weekday: dt.getUTCDay(),
  };
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function assembleDateTimeResult(
  localeUsed: SupportedLocaleId,
  timeZone: string,
  dates: DateTarget[],
  times: TimeTarget[],
  reasons: Array<string | undefined>,
): DateTimeParseResult {
  const candidates: DateTimeCandidate[] = [];
  for (const d of dates) {
    for (const t of times) {
      const utcDate = wallClockToUtcDate(d.year, d.month, d.day, t.hour, t.minute, timeZone);
      candidates.push({
        isoUtc: utcDate.toISOString(),
        localIso: formatLocalIso(d.year, d.month, d.day, t.hour, t.minute, 0),
        label: `${d.label} — ${t.label}`,
      });
    }
  }

  const activeReasons = reasons.filter((r): r is string => Boolean(r));
  const ambiguous = candidates.length > 1 || activeReasons.length > 0;

  return {
    matched: true,
    ambiguous,
    localeUsed,
    ...(activeReasons.length > 0 ? { reason: activeReasons.join("; ") } : {}),
    timeZone,
    ...(!ambiguous && candidates[0] ? { resolved: candidates[0] } : {}),
    candidates,
  };
}
