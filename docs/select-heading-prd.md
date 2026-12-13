# Select headings stay labels

Issue: [#1269](https://github.com/taskdeskdev/taskdesk/issues/1269).

## Problem

`Select` accepts `heading: true` on an option. The type comment says a heading is not a choice. Settings › Dictation › Clean-up model builds those rows as `{ value: "h:<provider>", label, heading: true }` and does not set `disabled: true`.

On the Select that existed when the issue was filed, keyboard highlight (`ArrowUp`, `Home`, `End`, and type-ahead) could land on a heading, and Enter or Space called `onChange` with the heading value. Clean-up model splits that value on `\u0000`, so `h:claude` became `{ provider: "h:claude", model: undefined }` and was saved. `prefsOf` keeps a model when `provider` is a non-empty string, and stores a missing model as `""`. The dropdown then showed "Not set".

PR [#1270](https://github.com/taskdeskdev/taskdesk/pull/1270) fixed that older Select by treating headings as unpickable. It was approved, then closed without merging on 2026-12-12. The close comment says #1514 moved Select to Radix, `web/ui/select.ts` was gone, and heading rows were rendered as group labels that cannot be picked or highlighted.

Current master (`0ef7319e`) renders a heading as Radix `SelectLabel` inside `SelectGroup`. A headless Chrome pass of the issue steps on that code, before this change, showed:

- Headings have no `role="option"` and never receive `data-highlighted`.
- `ArrowUp`, `Home`, type-ahead `c`, `End`, and `ArrowDown` keep focus on an enabled option.
- Clicking a heading does not change the value.
- Enter on the highlighted option writes that option's value.

The original keyboard path no longer writes a heading. Two gaps remain. The closed control still treats any option with the same value as current, including a heading. `onValueChange` still forwards whatever Radix reports, so a heading value would be saved if it were ever emitted. Clean-up model would still turn `h:<provider>` into a broken preference.

## Proposed solution

Keep headings as Radix group labels. Add a narrow guard in `web/ui/select.ts`:

- `currentChoice` ignores heading rows when resolving the closed value.
- `acceptedChoice` returns a value only when it matches an option that is neither a heading nor disabled. `Select` calls `onChange` only for such a value.

A real option may share a value with a heading. In that case the real option remains selectable and displayable.

## Alternatives considered

- Mark every heading `disabled: true` at each caller. That does not protect a future caller, and headings are not items today, so `disabled` is unused on those rows.
- Render headings as disabled `SelectItem`s. They would enter the option list, need skipping, and change the group semantics Radix already provides.
- Reject heading values only in Clean-up model. Other Select callers would still be able to write a heading value if one were emitted.
- Reject the preference on the server when `provider` starts with `h:`. That hides a bad write after the fact and can reject a provider id that legitimately starts with `h:`.

## Risks

- A caller that relied on `onChange` receiving a value that is not an enabled option will no longer see that call. No current caller is expected to do this. Disabled options are already not selectable.
- An empty string is a valid Select value. The guard accepts it only when a non-heading, enabled option has that value.
- The browser test starts Vite and Chrome. It skips when Chrome is absent, so a machine without Chrome still runs the pure tests.

## How to review

1. Confirm headings are still `SelectLabel`s, not items.
2. Read `acceptedChoice` and `currentChoice`, and the two call sites in `Select`.
3. Run `node --test web/ui/select.test.ts web/ui/selectheading.test.ts`.
4. In the app, open Settings › Dictation, turn on Clean up transcripts, open Clean-up model, and use ArrowUp, Home, End, and a letter key. The highlight should stay on a model name. Choosing a model should still save that model.
5. Check that a normal Select without headings still changes value, including an option whose value is `""` if one is present in the gallery or settings.

## Questions for maintainers

- Should #1269 be closed as already fixed by the Radix move, with this change kept as a regression guard? The keyboard bug from the issue does not reproduce on current master.
- Should a stored clean-up model whose provider is not in the current choice list be cleared on read? That would repair a preference saved before this guard, and it is outside this change.
- The browser test is heavier than the other `web/ui` tests. Prefer keeping it, or keep only the pure tests?

## Follow-up, not filed

A stored `{ provider: "h:…", model: "" }` from the old bug is left as-is. A later change could drop a clean-up model that is not one of the offered provider and model pairs, so the control returns to the recommended model. This was not filed as an issue.

## Verification recorded

Manual keyboard check in headless Chrome, against a Select whose options match Clean-up model: a heading without `disabled`, then Haiku, a disabled Sonnet, another heading, and GPT. Current value started as Haiku.

| Step | Result |
| --- | --- |
| ArrowUp opens the list | Highlight is Haiku, an option. Headings Claude, OpenAI, and Empty group are not highlighted and have no role. |
| ArrowUp again | Stays on Haiku. |
| Home | Stays on Haiku, the first enabled option. |
| Type `c` | Stays on Haiku. The Claude heading is not a type-ahead match. |
| ArrowDown | Moves to GPT, skipping disabled Sonnet and the OpenAI heading. |
| End | Stays on GPT, the last enabled option. |
| Enter | Writes `openai\u0000gpt` and shows GPT. |
| Enter, Home, Enter | Writes `claude\u0000haiku` and shows Haiku. |
| Click the Claude heading | Does not change the value. |

No change event contained a heading value.

Settings › Dictation itself was not opened. That page needs a running instance and provider setup. The harness uses the same `Select` and the same heading shape as Clean-up model.

`pnpm typecheck` and `pnpm design:check` passed. `node --test web/ui/select.test.ts web/ui/selectheading.test.ts` passed, 6 tests. `node --test web/ui/*.test.ts` passed, 28 tests. `node --test web/*.test.ts web/ui/*.test.ts` passed, 1098 tests.

## Security

The failure mode is an unexpected preference write, not a privilege change. `onChange` is the only write path from Select. The guard drops a heading value, a disabled value, and a value that matches no option, so those cannot reach a caller's save. It does not read or write preferences itself. Heading labels are rendered as text by React, the same as option labels.
