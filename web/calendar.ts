// Date helpers for the pickers in DatePick.tsx (pure, tested in calendar.test.ts).
import { t, uiLocale } from "./i18n.ts";
const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DD" of a local date. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** A local `Date` for "YYYY-MM-DD", or null when the string is malformed or names a day that does not exist.
 *  `Date` rolls overflow over (31 February becomes 3 March), so the constructed parts must match the input.
 *  Years 0–99 are set explicitly: the constructor maps them onto 1900–1999. */
export const parseDay = (v: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const y = +m[1], mo = +m[2], day = +m[3];
  const d = new Date(y, mo - 1, day);
  if (y < 100) d.setFullYear(y);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
  return d;
};
export const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The 42 days (6 weeks, Monday first) the calendar shows for the month of `month`. */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const back = (first.getDay() + 6) % 7; // days since Monday
  return Array.from({ length: 42 }, (_, i) => plusDays(first, i - back));
}

/** A short label for a day: Today, Tomorrow, Yesterday, else "Wed 16 Dec" (with the year when it is not this year). */
export function dayLabel(v: string, now = new Date()): string {
  const d = parseDay(v);
  if (!d) return "";
  const diff = Math.round((d.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5);
  if (diff === 0) return t("Today");
  if (diff === 1) return t("Tomorrow");
  if (diff === -1) return t("Yesterday");
  return d.toLocaleDateString(uiLocale(), { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** Times every 30 minutes from 6:00 to 23:30, plus the current value when it is in between. "" = no time. */
export function timeOptions(value: string): string[] {
  const all: string[] = [];
  for (let h = 6; h < 24; h++) for (const m of [0, 30]) all.push(`${pad(h)}:${pad(m)}`);
  if (value && !all.includes(value)) all.push(value);
  return all.sort();
}

