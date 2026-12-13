# PRD: keep a damaged server.json (#2357)

## Problem

`readJson()` in `electron/server.cjs` returns `{}` when `server.json` cannot be read, cannot be parsed, or is not an object. `write`, `writeMesh`, `nameCurrent`, `switchSaved`, `removeSaved`, and `migrate` then change that empty object and save it.

After a `server.json` that does not parse, the next join, switch, or rename leaves only the new server. The other saved servers, the mesh entries, and the cloud details of a server made with Create my server are gone, with no message.

`writeJson` already writes a temp file and renames it, so Taskdesk itself does not normally leave the file cut off. The reported triggers are a file that does not parse after a hand edit, a bad restore, or a read error.

Expected behavior from the issue: a missing file is a first start. A file that does not read, or holds no object, is kept as `server.json.broken-<time>` with one log line, and the list starts empty.

On current master (`60d6602b`), the issue repro still loses the saved servers:

```text
1. saved servers: a.example.com, b.example.com
2. saved servers after one more join: c.example.com
   damaged copy kept aside: no
```

No open pull request currently fixes #2357. Pull request #2362 proposed the same preservation and was closed without merging. The issue was closed as not planned, with the note that the file is already written atomically and only breaks by hand or a broken disk. This note records a local fix for review. It does not reopen that discussion by itself.

## Proposed solution

`readJson` distinguishes a missing path from a file that exists and cannot be used.

- A missing path stays a first start and returns `{}`. Nothing is kept aside.
- A file that cannot be read, does not parse, or whose JSON is not a plain object (including `null`, an array, and a primitive) is renamed to `server.json.broken-<time>` in the same directory. One log line names the failure kind and the kept file's basename. The list then starts empty.
- A dangling symlink at that path is treated as a damaged file, because `readFileSync` reports `ENOENT` while the path still exists.
- If the rename fails for any reason other than the file already being gone, the error propagates. The write does not continue, and the damaged bytes stay where they are.
- If the preferred backup name already exists, a numeric suffix is added so an earlier kept copy is not replaced.
- The log uses `SyntaxError` for a parse failure, the error code for a read failure, and `not an object` otherwise. It does not quote the file, because a parse error message can include file text, and the log does not include the directory path.

`writeJson` is unchanged: it still writes `<file>.tmp-<pid>` with mode `0600` and renames it onto `server.json`.

The saved servers are not rebuilt from the damaged bytes. Recovery is a manual repair from the kept copy. The list starts empty, as the issue asks, so the next successful write has a valid file.

## Alternatives considered

- Leave the damaged file in place and refuse every write until a person repairs it. That preserves the list in the live path, but the app would keep failing joins until someone edits the file. The issue asks to keep the copy and start empty.
- Copy the damaged bytes, then overwrite. A failed copy could still lose data, and a copy can widen permissions. Rename keeps the original mode and stays in the same directory.
- Parse what can be recovered from a truncated file. Partial JSON is not reliable, and a wrong reconstruction could drop entries without leaving the original.
- Share `server/setaside.ts` with the desktop process. `electron/` is CommonJS and does not import the service module. A small local helper matches the service naming. A shared `electron/setaside.cjs` can come later if other desktop files need it.
- Move the file aside only on write, and leave a damaged file in place during a read. Listing saved servers would then still show an empty list without preserving the file, and a later write path that forgot the check could overwrite it. Moving on the shared read covers every current writer and the list view.
- Rebuild the list automatically from the kept copy when the JSON can still be parsed as an object with a bad shape. That is outside the reported failure, which is a file that does not read or holds no object.

## Risks

- Starting empty looks like the servers were deleted. The kept file is the recovery path, and the app does not yet show that path in the window.
- A read error such as `EACCES` moves the file aside when the directory allows the rename. The bytes stay in the kept copy. If the rename is refused, the operation fails and the file stays.
- A listing of saved servers moves a damaged file aside before any join. The copy remains available for repair.
- Kept copies are not deleted. Repeated damage leaves more files in the app data folder. Each copy keeps the mode of the damaged file.
- `server.json` can hold mesh details and cloud machine details. The kept copy stays beside the original, with the same mode, and is not written into the log.
- A symlink is moved as a link. The target file is left where it is. A later write creates a regular `server.json`.
- Two processes reading the same damaged file can race. The second rename sees the file already gone and treats that as an empty list.

## Security review

File permissions: the replacement file is created by `writeJson` with mode `0600`. On Linux, the manual repro left both the replacement and the kept copy at mode `600` when the damaged file had been written by `writeJson`. A kept copy keeps the mode it had, including `000` for an unreadable file, so the backup is not made more open than the original. Windows does not apply these mode bits.

Path handling: the backup name is the original path plus `.broken-<time>`, optionally with a numeric suffix. It stays in the same directory. The helper does not resolve the path through the damaged content, and it does not follow a symlink when renaming. The log prints basenames only.

Data loss: the damaged bytes are renamed before any write. A failed rename stops the write. A missing file still starts empty and does not create a backup. A readable object is unchanged, and a later join still keeps the other saved servers.

## How maintainers should review it

1. Read `readJson`, `setAside`, and `keepDamaged` in `electron/server.cjs`.
2. Confirm a missing file still returns `{}` without creating `server.json.broken-*`.
3. Confirm a cut-off file, invalid JSON, and JSON that is not an object are renamed before `writeJson`.
4. Confirm a failed rename throws and leaves the damaged file in place.
5. Run `node --test electron/serverfile.test.cjs electron/server.test.cjs electron/servers.test.cjs`.
6. Decide whether starting empty, with the damaged bytes kept beside the file, is the behavior you want, given that #2362 was closed as not planned.

## Questions for maintainers

- Should a damaged `server.json` still start an empty list, or should the desktop app refuse the join and ask the person to repair the file?
- Should a read error other than a missing file, such as `EACCES` or `EIO`, move the file aside, or leave it in place and fail the operation?
- Should the window tell the person that `server.json` was kept as `server.json.broken-<time>`?
- Should kept copies be removed after a later successful repair, or left for the person to delete?
- Should arrays stay readable as objects? This change treats an array as "no object", because `server.json` is a record.
- Is a local helper acceptable, or should desktop files share one set-aside helper later?
- Maintainers previously closed this case because atomic writes already protect normal saves. Should this stay unmerged unless a file is seen broken without a hand edit?

## Suggestions for maintainers

- If this lands, mention the kept file name in the desktop log the person can already open, and consider a short notice the next time the server list is shown.
- If other desktop files grow the same helper, move it to one module and keep the same backup name.
- A repair command is unnecessary if the kept file can be renamed back to `server.json` by hand. Document that only if you want people to recover without reading the folder.
- Leave the closed upstream decision visible in the pull request text if this is proposed later, so a reviewer can decline it again without rediscovering #2362.

## Manual verification

These steps were run with Node on Linux. The desktop window was not launched.

1. Save `https://a.example.com` and `https://b.example.com` into a temporary `server.json`.
2. Confirm the saved hosts are `a.example.com, b.example.com`.
3. Cut the file to its first 30 characters.
4. Save `https://c.example.com`.
5. Confirm the damaged bytes are kept as `server.json.broken-<time>` and match the cut file.
6. Confirm the saved hosts after that write are `c.example.com`.
7. Confirm the replacement file mode is `600` and the kept copy mode is `600`.

Result after the change:

```text
1. saved servers: a.example.com, b.example.com
[taskdesk] server.json does not read (SyntaxError); kept as server.json.broken-1797185583739
2. saved servers after one more join: c.example.com
   damaged copy kept aside: yes
   kept bytes match: yes
   replacement mode: 600
   kept mode: 600
```

The list still starts with only the new server, which matches the requested behavior. The earlier servers remain in the kept copy.

## Test results

- `node --test electron/serverfile.test.cjs electron/server.test.cjs electron/servers.test.cjs electron/serverversion.test.cjs`: 53 passed, 0 failed.
- `node --test electron/*.test.cjs`: 496 tests, 493 passed, 3 skipped, 0 failed.
- `pnpm typecheck`: passed.
- `pnpm test`: 4810 tests, 4805 passed, 5 skipped, 0 failed.
