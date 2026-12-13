// Rules for which Select value is a real choice. Headings name a group and are never a value a person can pick.
// Pure, so the rules are tested without a browser (select.test.ts).

export type SelectChoice = { value: string; heading?: boolean; disabled?: boolean };

/** The option shown as the current choice. A heading is a label, even when its value equals the stored value. */
export function currentChoice<T extends SelectChoice>(options: T[], value: string): T | undefined {
  return options.find((o) => !o.heading && o.value === value);
}

/** The value Select may pass to onChange, or null when it is a heading, a disabled row, or not an option. */
export function acceptedChoice(options: SelectChoice[], value: string): string | null {
  return options.some((o) => !o.heading && !o.disabled && o.value === value) ? value : null;
}
