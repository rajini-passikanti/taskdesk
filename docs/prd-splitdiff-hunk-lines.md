# PRD: keep diff hunk lines that start with `--` or `++`

Issue: https://github.com/taskdeskdev/taskdesk/issues/1272

Status: design note for review. The parser behavior described here is already on `master` at `0ef7319e`. This branch adds the missing regression coverage and this note. It does not change `splitDiff` again.

## Problem

`splitDiff()` in `web/sidepane.ts` turns `git diff` output into one entry per file for the Changes pane and for the change counts in the side panel.

Before the first `@@` hunk of a file, lines that start with `--- ` or `+++ ` are file headers. Inside a hunk, those same prefixes are ordinary deleted or added content:

- A deleted line whose text starts with `-- ` is written as `--- ...`.
- An added line whose text starts with `++ ` is written as `+++ ...`.

The original parser treated every `--- ` and `+++ ` line, and every `index `, mode, rename, or binary header, as metadata, including lines inside a hunk. Those content lines were dropped from `lines`, `adds`, and `dels`. An added line whose text starts with `++ b/` also matched the `+++ b/` path header and replaced `path`.

`ChangesView` looks up each status path in a map keyed by `splitDiff` paths. A replaced path made that lookup miss, so the file's diff disappeared. Dropped lines also under-counted the `+` and `−` totals.

SQL, Lua, and Haskell comments, and command-line flags, commonly start with `-- `. Added lines that start with `++ ` are less common and are still valid file content.

## Current master

Merged pull request #1595, "Changes pane: decode Git-quoted filenames", landed on 2026-12-12 as `54e981b4`. It tracks `inHunk` per file, clears that flag on each `diff --git ` line, and sets it when a line starts with `@@`. Header parsing, including `rename to `, runs only while `inHunk` is false.

The issue reproduction now keeps path `query.sql`, reports 3 additions and 1 deletion, and preserves `-- old SQL comment`, `-- new SQL comment`, `++ b/not-a-file.sql`, and `++ note`.

Pull request #1273 proposed the same hunk guard and a regression test. The author closed it without merging because #1595 already covered the parser change. The dedicated SQL regression test from #1273 was not added. The quoted-name test added by #1595 checks one added line, `++ b/not-a-path.txt`.

No open pull request currently claims #1272 or changes `splitDiff`.

## Proposed solution

Leave the parser as it is on current `master`. Add regression tests that fail if hunk lines starting with `--` or `++` are dropped, if a later hunk is treated as a new header section, if the next file does not resume header parsing, or if hunk content can replace the file path.

The tests cover:

- The issue reproduction for `query.sql`.
- A second hunk of the same file, including content that looks like `index ` or `Binary files` metadata after the diff prefix is removed.
- A following rename, so `rename to ` still sets the path before that file's first hunk.
- A quoted path, plus hunk content that looks like a path traversal and like HTML. The path stays the decoded filename, and the content stays plain text.

## Alternatives considered

- Reapply the #1273 parser change. Current `master` already has that guard, plus quoted-path decoding that #1273 did not include. Replacing the current function would risk regressing quoted names and renames.
- Parse unified diffs with a full state machine, including combined diffs and hunk line counts. That is broader than this bug and would change behavior the current tests do not describe.
- Trust only the `diff --git ` path and ignore `+++ ` headers. Rename and quoted-path handling currently use later header lines, so this would change paths the Changes pane already matches against git status.
- Leave the behavior untested beyond the quoted-name assertion. That assertion would not catch a regression that drops `-- ` comments while still keeping `++ b/` lines, or a regression that resets hunk state incorrectly between files.

## Risks

- `inHunk` stays true until the next `diff --git ` line. That matches Git's unified format, where file headers appear only before the first hunk of each file. A diff that omitted `diff --git ` and then emitted another file header would keep treating later `--- ` lines as content. Taskdesk's Changes pane consumes `git diff` output, which includes those file markers.
- A line that starts with `@@` inside a hunk is not valid hunk content; Git prefixes content with a space, `+`, or `-`. The parser still treats a raw `@@` prefix as a hunk header. This predates the issue and is unchanged.
- Paths from headers are display keys. They are not opened by `splitDiff`. `ChangesView` opens `f.path` from the status list, and renders diff text as React text nodes.
- The design note lives under `docs/` only because this branch was asked to carry it. Maintainers may prefer to keep the tests and drop the note before merge.

## How maintainers should review it

1. Confirm `web/sidepane.ts` is unchanged from `master`.
2. Read the new tests in `web/sidepane.test.ts` and check that they assert path, counts, and line text.
3. Run `node --test web/sidepane.test.ts`.
4. Confirm the quoted-name test still expects the decoded path and the preserved `++ b/not-a-path.txt` line.
5. Decide whether #1272 can be closed because #1595 already fixed the parser, once this coverage is accepted or declined.

## Questions for maintainers

- Should #1272 be closed as fixed by #1595, with this regression coverage as the remaining work?
- Should the dedicated test from closed #1273 be kept under the name used here, or folded into the existing quoted-name test?
- Should a hunk line that looks like `diff --git ` ever start a new file? Current code does not, because content lines keep their `+`, `-`, or space prefix. A crafted diff without prefixes could still do so. That is outside #1272.
- Is a design note in `docs/` acceptable for this review, or should it stay out of the repository?

## Security review

`splitDiff` receives unified diff text and returns paths and lines. It does not read or write files.

Path handling:

- The file path comes from the `diff --git ` destination, from a pre-hunk `+++ ` header whose decoded path starts with `b/`, or from a pre-hunk `rename to ` line.
- After the first `@@` of that file, content cannot change `path`. That closes the #1272 case where `+++ b/...` content replaced the path and detached the diff from its status row.
- A pre-hunk header can still set a path that differs from the status path, including `..` segments or control characters decoded from Git quoting. The Changes pane uses the path as a map key and renders it as text. Opening a file uses the status path, not the parsed diff path. A mismatched key hides a diff; it does not by itself write outside the task folder.
- Quoted paths are decoded with Git C escapes and octal UTF-8 bytes. The decoder ignores a path that is not wrapped in quotes.

Untrusted diff content:

- Added, deleted, and context text is stored as returned by the diff and rendered by React as text, so markup in a line is shown and not interpreted as HTML.
- Lines are not used as commands, regular expressions, or filesystem paths.
- A very large diff is already limited by the caller (`data.cut` notes a truncated diff). `splitDiff` itself does not cap input size. That is existing behavior and is separate from this issue.
- Binary diffs still become a single `meta` line before any hunk. Content inside a hunk that merely looks like `Binary files` stays content.

No new path write, command execution, or HTML injection path was found in the current parser. The remaining header-versus-status mismatch is a display integrity issue, not a filesystem escape in `splitDiff`.
