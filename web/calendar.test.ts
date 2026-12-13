import assert from "node:assert/strict";
import { test } from "node:test";
import { dayKey, dayLabel, monthGrid, parseDay, timeOptions } from "./calendar.ts";

test("monthGrid: 6 weeks, Monday first, covers the month", () => {
  const g = monthGrid(new Date(2026, 11, 8)); // December 2026 starts on a Tuesday
  assert.equal(g.length, 42);
  assert.equal(g[0].getDay(), 1);
  assert.equal(dayKey(g[0]), "2026-11-30");
  assert.equal(dayKey(g[1]), "2026-12-01");
});

test("dayLabel: today, tomorrow, yesterday, else a date", () => {
  const now = new Date(2026, 11, 8, 15);
  assert.equal(dayLabel("2026-12-08", now), "Today");
  assert.equal(dayLabel("2026-12-09", now), "Tomorrow");
  assert.equal(dayLabel("2026-12-07", now), "Yesterday");
  assert.match(dayLabel("2026-12-16", now), /16/);
  assert.match(dayLabel("2027-01-05", now), /2027/);
  assert.equal(dayLabel("", now), "");
});

test("parseDay: impossible dates are null, real days including leap days stay", () => {
  const ymd = (v: string) => {
    const d = parseDay(v);
    return d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : null;
  };
  assert.equal(parseDay("2026-02-31"), null);
  assert.equal(parseDay("2026-02-29"), null); // 2026 is not a leap year
  assert.equal(parseDay("2026-02-30"), null);
  assert.equal(parseDay("2026-13-01"), null);
  assert.equal(parseDay("2026-00-10"), null);
  assert.equal(parseDay("2026-01-00"), null);
  assert.equal(parseDay("2026-01-32"), null);
  assert.equal(parseDay("2026-04-31"), null);
  assert.equal(parseDay("2026-06-31"), null);
  assert.equal(parseDay("2026-09-31"), null);
  assert.equal(parseDay("2026-11-31"), null);
  assert.equal(parseDay("1900-02-29"), null); // century, not divisible by 400
  assert.equal(parseDay("2100-02-29"), null);
  assert.equal(parseDay("2026-2-01"), null);
  assert.equal(parseDay("2026-02-31T00:00"), null);
  assert.equal(parseDay(""), null);
  assert.equal(parseDay("not-a-date"), null);
  assert.deepEqual(ymd("2024-02-29"), [2024, 2, 29]);
  assert.deepEqual(ymd("2000-02-29"), [2000, 2, 29]); // divisible by 400
  assert.deepEqual(ymd("2026-02-28"), [2026, 2, 28]);
  assert.deepEqual(ymd("2026-01-31"), [2026, 1, 31]);
  assert.deepEqual(ymd("2026-04-30"), [2026, 4, 30]);
  assert.deepEqual(ymd("2026-12-31"), [2026, 12, 31]);
  assert.deepEqual(ymd("0099-06-15"), [99, 6, 15]);
  assert.equal(dayKey(parseDay("2024-02-29")!), "2024-02-29");
});

test("dayLabel: an impossible date has no label", () => {
  const now = new Date(2026, 11, 8, 15);
  assert.equal(dayLabel("2026-02-31", now), "");
  assert.equal(dayLabel("2026-13-01", now), "");
  assert.equal(dayLabel("2026-02-29", now), "");
  assert.match(dayLabel("2024-02-29", now), /29/);
});

test("timeOptions: half hours, keeps an odd current value", () => {
  const t = timeOptions("");
  assert.equal(t[0], "06:00");
  assert.equal(t.at(-1), "23:30");
  assert.ok(timeOptions("09:15").includes("09:15"));
  assert.equal(timeOptions("09:15").indexOf("09:15"), timeOptions("09:15").indexOf("09:00") + 1);
});
