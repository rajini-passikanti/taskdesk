# Usage ledger rows survive a failed write

Design note for issue [#1843](https://github.com/taskdeskdev/taskdesk/issues/1843).

## Problem

`flushUsage` in `server/usagelog.ts` removes rows from the waiting list before it appends them to `<data>/usage/YYYY-MM-DD.jsonl`. When the append fails (a full disk, an I/O error, a permission error), those cost rows are gone. The Usage page, the per-task cost, and the per-person totals then count too little, and nothing says so.

A failed append can also leave a partial line. The next successful append continues on that line, so the fragment and the next row become one unreadable line, and the reader drops both. When a flush spans two UTC days and the second day's write fails, the first day can be kept while the second day's rows are lost.

The chat store already keeps lines it could not write and retries them. The usage ledger did not.

Earlier pull requests #1844, #1917, and #2056 were closed without merging. #1917 requeued rows that had not reached disk, and left a torn line unhandled, so a retried row could land on the fragment. #2056 kept a failed day's batch and started the next write on a new line, but retrying the whole batch could write a row that had already landed a second time. A later comment on the issue showed that a short write in the middle of a batch needs to know which complete rows are already on disk. Maintainers closed #1917 and #2056 because a failed ledger write is rare and the guard should stay small. The issue is still open. No open pull request currently proposes a fix.

## Proposed solution

Keep each row in memory until its own append has succeeded.

- Write one JSON line per append, so a failure belongs to one row. Rows that already succeeded stay on disk and are not queued again.
- If the append throws, keep that row and continue with the other ready rows, so a failure on one day does not drop another day's rows.
- If the failed append left the complete line, including its newline, treat the row as written and do not append it again.
- If the failed append left the complete JSON without its newline, the retry writes only the missing newline.
- Before the next append to a file whose last byte is not a newline, write a newline first. The fragment stays on its own line, and the reader skips it.
- Retry a held row on the next flush, including the 10-second timer, without waiting another 20 seconds.
- Keep at most 10,000 held rows. Past that, drop the oldest held rows and log only the count.
- Log the error code, or `write failed`, and do not log the file path or the row.

A read still includes rows that are waiting in memory, so a held row stays visible until it is written or dropped. Rows that were never written do not survive a process restart.

## Alternatives considered

- Requeue every row from a failed batch. This is smaller, and it duplicates a row that the same append already wrote.
- Write the day's lines as one buffer and use the returned byte count to decide which rows landed. This handles short writes, and it adds byte accounting that is easy to get wrong for UTF-8.
- Match the chat store and prefix a newline after any failed append. That isolates a torn line. It does not by itself stop a complete line from being written twice when the error arrives after the bytes landed.
- Leave the current behavior. Totals stay wrong after a transient write failure, which is the bug in the issue.
- Persist held rows to a side file so a restart can recover them. That is a separate durability change, and a full disk may refuse the side file too.

## Risks

- A held row lives only in memory. A restart during the outage still loses it.
- The 10,000-row cap drops the oldest unsaved rows if the disk stays unwritable for a long time. The drop is logged by count.
- Checking the file tail after a thrown append depends on the bytes that actually reached the file. If the size cannot be read, the row is retried. A later identical line is not used as proof that a different row landed, because the check runs only for the row whose own append just failed, and only against the bytes written by that append.
- One append per row is more system calls than one append per day. Usage flushes are small and already batched by the 20-second quiet period.
- Unsaved rows still disappear if the process exits before a later flush succeeds.

## How to review

1. Read `flushUsage` and `writeRow` in `server/usagelog.ts`. Confirm a row is removed from the waiting list only after its write is known to have landed.
2. Confirm the day file name is still `YYYY-MM-DD.jsonl` under the usage directory, and that a day string that is not a date is refused.
3. Confirm the warning text contains an error code or `write failed`, and no path and no row contents.
4. Run `node --test --test-force-exit server/usagelog.test.ts`. The new cases cover a refused append, a complete earlier row, a torn line, a missing newline, a line that landed before the error, a failure on the second UTC day, and the held-row cap.
5. Run `pnpm typecheck`.

## Questions for maintainers

- Is keeping unsaved rows in memory, with a cap of 10,000, acceptable for this failure, given the earlier decision that a full disk is rare?
- Should a held row be retried on shutdown (`flushUsage(true)` already retries held rows), and is losing them on restart acceptable?
- Should the warning stay limited to the error code, which hides the path that the previous message included?
- Is one append per row acceptable, or should a successful day still be written as one buffer when nothing has failed?

## Suggested follow-up

Not filed. A later change could record that usage rows were dropped after the held-row cap, so the Usage page can say the totals for that period may be low. That notice is separate from keeping the rows.

## Manual verification

These steps were run on this branch, on Node 22.24.0, with `TASKDESK_DATA` pointing at a temporary directory created by the test file.

1. Run `node --test --test-force-exit server/usagelog.test.ts`. Result: 18 tests, 18 passed, 0 failed.
2. The same test file, run with `server/usagelog.ts` replaced by the master version, reported 12 passed and 6 failed. The failures are the refused append, the complete earlier row, the torn line, the missing newline, the second UTC day, and the held-row cap. The case where the full line reached disk before the error still reads back one row on master, because that row was already written and master does not retry it.
3. The case that matches the issue records one row, makes the first append throw `ENOSPC`, flushes, restores writes, and flushes again. Result: the day file contains that one row, and `loadRows` returns it once.
4. A real full disk was not created. The failure is the mocked append error described in the issue.
5. `pnpm typecheck` completed with exit code 0.
6. A separate script recorded one row, made the first day-file append throw `ENOSPC`, restored writes, and flushed again. It printed `{"failedOnce":true,"files":1,"rows":[4],"loadRows":[4]}`. The warning printed for that failure was `taskdesk: usage ledger: ENOSPC`.

A running Taskdesk install was not started. The usage page was not opened in a browser, because this change is the ledger write path and the tests read the day files directly.
