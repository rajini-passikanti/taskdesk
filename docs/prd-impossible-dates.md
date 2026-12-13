# Impossible dates in the date picker

Design note for issue [#2286](https://github.com/taskdeskdev/taskdesk/issues/2286).

## Problem

`parseDay` in `web/calendar.ts` builds a local `Date` from the `YYYY-MM-DD` parts and does not check that those parts name a real day. JavaScript rolls overflow into the next month or year, so `parseDay("2026-02-31")` is 3 March 2026 and `parseDay("2026-13-01")` is 1 January 2027.

`DatePick` shows that rolled day through `dayLabel`. The label looks like a real due date. No calendar cell is selected, because the stored string is not the `dayKey` of the rolled day. Nothing says the stored value is impossible.

The same constructor maps years 0 through 99 onto 1900 through 1999, so a four-digit year in that range would display as a different century.

Callers already treat a `null` parse as "no day": the picker starts from today, and `dayLabel` returns an empty string. A malformed string already takes that path.

## Proposed solution

After constructing the date, accept it only when the year, month, and day match the input. Otherwise return `null`, the same result as a malformed string.

Set the full year when the input year is below 100, because the `Date` constructor would otherwise store 1900 plus that year. The match check then keeps a real day in that range and still rejects overflow.

`dayKey`, the month grid, and the values the picker writes stay unchanged. The picker still writes only real days through `dayKey`.

## Alternatives considered

- **Count days in the month, including the Gregorian leap rule, and reject out-of-range parts before constructing the date.** This avoids relying on rollover. The match check is smaller and stays aligned with `cleanDue` in `web/todos.ts`, which already rejects an impossible due date by comparing the constructed parts.
- **Show the raw stored string when parsing fails.** That would make a bad value visible. The issue asks for the existing `null` handling, and a raw string in the button would need new copy and layout.
- **Rewrite a stored impossible value to the rolled day, or to today, when the picker opens.** That would change stored data without a choice. The fix leaves the stored string alone until the person picks a day.
- **Leave the rollover as it is.** Maintainers closed earlier pull requests #2287 and #2333 because the picker writes only real days, so an impossible value would have to arrive from outside the picker. The display still presents that value as a different real day, and confirming the highlighted day can save that different day. This note keeps the rejection so a reviewer can decide with the earlier decision in view.

## Risks

- A stored impossible date stops showing a plausible label and shows an empty label instead. Opening the picker highlights today. Pressing Enter or Space then writes today, which replaces the stored string only after that confirmation. Previously the same confirmation wrote the rolled-over day.
- A stored impossible date with a time keeps the time until the day changes. Saving the editor without picking a day still sends the original day string. The server's `cleanDue` already refuses an impossible due date, so a new write of that string is rejected. Older stored values, if any, stay until the person changes the day.
- Comparing local date parts can disagree with the requested day in a time zone that skips local midnight, if construction lands on the previous date. Zones used by the existing calendar tests construct local midnight on the same calendar day. A failure of that kind would show a valid day as empty.
- Years 0 through 99 now keep the year that was written. Due dates in that range are not expected from the picker. The change only affects parsing.

## Security

Unexpected date coercion can change what a person believes is stored, and a later confirmation can write the coerced day.

- Display: an impossible value currently becomes a different real day in the label. After the change it has no label.
- Write path of the picker: choosing a day writes `dayKey` of a real grid day. The fix does not write on render.
- Confirmation path: Enter or Space writes the highlighted day. With rollover, the highlight starts on the coerced day, so confirming saves a day the stored value did not name. With the fix, the highlight starts on today, and confirming saves today. Neither path rewrites storage by itself.
- Server: `cleanDue` already returns null for `2026-02-30` and similar values, and issue and to-do writes refuse those. The display bug can still lead a person to save the coerced day, which the server then accepts as a real date.
- Other parsers: `web/inboxcalendar.ts` `parseDay` already rejects a day that does not round-trip. This change does not alter that path.

## How maintainers should review it

1. Read `parseDay` and confirm a mismatch returns `null` and a real day, including 29 February in a leap year, returns that local date.
2. Run `node --test web/calendar.test.ts` and check the impossible-date and leap-day cases.
3. In the app, open a to-do or issue due date. A normal day still labels and selects. The picker itself cannot type `2026-02-31`; that value has to be supplied as the stored `value` to see the empty label.
4. Decide whether rejecting hand-supplied impossible dates belongs in the product, given the closures of #2287 and #2333.

## Questions for maintainers

- Should an impossible stored value stay unlabeled, as this change does, or should the button show that the stored day is not a real date?
- Should confirming the highlighted day be blocked while the stored value is impossible, so Enter cannot replace it with today?
- Should years 0 through 99 keep the written year, or stay on the constructor's 1900 mapping?

## Suggested follow-up, not filed

An impossible stored due date could be shown as invalid, and the picker could refuse to save the highlighted day until the person chooses one. That keeps a confirmation from replacing the stored value with today. This was not filed as an issue.

## Manual verification

Steps:

1. On current `master`, evaluate `parseDay("2026-02-31")` and `parseDay("2026-13-01")` and record the local date each returns.
2. After the change, evaluate the same strings, `2026-02-29`, `2024-02-29`, `2000-02-29`, `1900-02-29`, and a normal day.
3. Evaluate `dayLabel` for `2026-02-31` and for `2024-02-29`.
4. Run the calendar unit tests.

Results from this change, on master `cd7453228208b00909764e7cac11deec525b4d9f`:

- Before the change, the constructor mapped `2026-02-31` to 3 March 2026, `2026-13-01` to 1 January 2027, `2026-02-29` to 1 March 2026, and `0099-06-15` to 15 June 1999.
- After the change, `parseDay` returned null for `2026-02-31`, `2026-13-01`, `2026-02-29`, and `1900-02-29`. It kept `2024-02-29`, `2000-02-29`, `2026-01-31`, `0099-06-15`, and `2026-12-08`.
- `dayLabel("2026-02-31")` was empty. `dayLabel("2024-02-29")` included 29.
- In `America/Santiago`, `2026-09-06` (midnight skipped, local time 01:00) still parsed as `2026-09-06`, and `2024-02-29` stayed `2024-02-29`.
- `node --test web/calendar.test.ts` passed 5 of 5, including under `America/Santiago`, `UTC`, `Pacific/Auckland`, and `Pacific/Chatham`.
- `pnpm typecheck` passed.
- `pnpm test` passed on the second run (exit 0). The first run failed one unrelated test, `runOp ends the daemon op leaves behind`, which timed out waiting for a pid file; that test and `server/strays.test.ts` passed when run again.
- The date picker was not opened in a browser. The picker has no text field for an impossible day, so that screen was not exercised here.

## Pull request

Title: Reject impossible dates in the date picker

Description:

Fixes #2286.

An impossible stored day such as `2026-02-31` was shown as a different real day, because `parseDay` let `Date` roll the overflow over. `parseDay` now returns null when the constructed year, month, and day do not match the input, which is the same result as a malformed string. The picker then shows an empty label, and a real leap day such as `2024-02-29` stays that day.

The date picker only writes real days. An impossible value can still be stored from outside that path, and showing it as another day can lead someone to save the rolled-over day. This change does not rewrite a stored value until the person picks a day.

Checked with `node --test web/calendar.test.ts`, the same file under `America/Santiago`, `UTC`, `Pacific/Auckland`, and `Pacific/Chatham`, `pnpm typecheck`, and `pnpm test` (4794 passed, 0 failed, 5 skipped). The picker was not opened in a browser.

Questions:

- Earlier pull requests #2287 and #2333 were closed because the picker writes only real days. Should this rejection still land, given that an impossible stored value is displayed as a different day?
- Should an impossible stored value stay unlabeled, or should the button say that the stored day is not a real date?
- Should confirming the highlighted day be blocked while the stored value is impossible, so Enter cannot replace it with today?
- Should years 0 through 99 keep the written year, or stay on the constructor's 1900 mapping?

Suggested follow-up, not filed: show an impossible stored due date as invalid, and do not save the highlighted day until the person chooses one.
