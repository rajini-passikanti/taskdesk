// Heading rows are labels. They must not become the current choice or a value Select writes out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptedChoice, currentChoice } from "./select.ts";

const grouped = [
  { value: "h:claude", label: "Claude", heading: true },
  { value: "claude\u0000haiku", label: "Haiku" },
  { value: "claude\u0000sonnet", label: "Sonnet", disabled: true },
  { value: "h:openai", label: "OpenAI", heading: true },
  { value: "openai\u0000gpt", label: "GPT" },
];

test("currentChoice ignores a heading even when its value is the stored value", () => {
  assert.equal(currentChoice(grouped, "h:claude"), undefined);
  assert.equal(currentChoice(grouped, "claude\u0000haiku")?.label, "Haiku");
  assert.equal(currentChoice(grouped, "claude\u0000sonnet")?.label, "Sonnet");
  assert.equal(currentChoice(grouped, "missing"), undefined);
});

test("acceptedChoice refuses heading values, disabled values and unknown values", () => {
  assert.equal(acceptedChoice(grouped, "h:claude"), null);
  assert.equal(acceptedChoice(grouped, "h:openai"), null);
  assert.equal(acceptedChoice(grouped, "claude\u0000sonnet"), null);
  assert.equal(acceptedChoice(grouped, "h:claude".split("\u0000")[0]), null);
  assert.equal(acceptedChoice(grouped, ""), null);
  assert.equal(acceptedChoice(grouped, "claude\u0000haiku"), "claude\u0000haiku");
  assert.equal(acceptedChoice(grouped, "openai\u0000gpt"), "openai\u0000gpt");
});

test("acceptedChoice keeps a real choice whose value matches a heading value", () => {
  const shared = [
    { value: "same", heading: true },
    { value: "same" },
  ];
  assert.equal(acceptedChoice(shared, "same"), "same");
  assert.equal(currentChoice(shared, "same")?.heading, undefined);
});

test("acceptedChoice allows an empty-string choice and still refuses a heading with that value", () => {
  assert.equal(acceptedChoice([{ value: "", heading: true }, { value: "" }], ""), "");
  assert.equal(acceptedChoice([{ value: "", heading: true }, { value: "a" }], ""), null);
});

test("CleanupModel heading values are refused, and a split heading cannot be saved as a model", () => {
  const heading = "h:claude";
  assert.equal(acceptedChoice(grouped, heading), null);
  const [provider, model] = heading.split("\u0000");
  assert.equal(provider, "h:claude");
  assert.equal(model, undefined);
  assert.equal(acceptedChoice(grouped, `${provider}\u0000${model}`), null);
});
