// Keyboard behavior of Select headings (#1269). Renders the real control in Chrome and checks that heading rows
// cannot be highlighted or written out. Skipped when Chrome is not installed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { until } from "../../server/testuntil.ts";
// @ts-ignore: plain .mjs script
import { findChrome, launch, newPage } from "../../scripts/headless.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const chrome = (() => {
  try {
    return findChrome();
  } catch {
    return "";
  }
})();
const skip = chrome ? false : "no Chrome on this machine";

let vite: ChildProcess | null = null;
let dir = "";

after(() => {
  vite?.kill("SIGTERM");
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function waitFor(url: string) {
  await until(
    "Vite to answer for the Select heading test",
    async () => {
      try {
        const res = await fetch(url);
        return res.ok;
      } catch {
        return false;
      }
    },
    15000,
    { poll: 100 },
  );
}

async function painted(page: { eval: (fn: () => unknown) => Promise<unknown> }) {
  await page.eval(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
}

test("heading rows are not highlighted or selected by keyboard", { skip }, async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "td-select-heading-"));
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
  fs.writeFileSync(
    path.join(dir, "vite.config.mjs"),
    `import react from ${JSON.stringify(path.join(ROOT, "node_modules/@vitejs/plugin-react/dist/index.js"))};\nexport default { plugins: [react()], server: { fs: { allow: [${JSON.stringify(dir)}, ${JSON.stringify(ROOT)}] } } };\n`,
  );
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><html><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>`);
  fs.writeFileSync(
    path.join(dir, "main.tsx"),
    `import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Select } from ${JSON.stringify(path.join(ROOT, "web/ui.tsx"))};

function App() {
  const [value, setValue] = useState("claude\\u0000haiku");
  return (
    <Select
      ariaLabel="Clean-up model"
      value={value}
      placeholder="Not set"
      options={[
        { value: "h:claude", label: "Claude", heading: true },
        { value: "claude\\u0000haiku", label: "Haiku" },
        { value: "claude\\u0000sonnet", label: "Sonnet", disabled: true },
        { value: "h:openai", label: "OpenAI", heading: true },
        { value: "openai\\u0000gpt", label: "GPT" },
      ]}
      onChange={(v) => {
        setValue(v);
        const next = [...(window.__changes ?? []), v];
        window.__changes = next;
      }}
    />
  );
}
window.__changes = [];
createRoot(document.getElementById("root")).render(<App />);
`,
  );
  const port = await freePort();
  vite = spawn(path.join(ROOT, "node_modules/.bin/vite"), ["--config", path.join(dir, "vite.config.mjs"), "--host", "127.0.0.1", "--port", String(port), "--strictPort", dir], {
    cwd: ROOT,
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}/`;
  await waitFor(url);

  const { browser, close } = await launch({ chrome });
  try {
    const page = await newPage(browser, { width: 800, height: 600 });
    await page.goto(url, { wait: 0 });
    await until("the Select to render", () => page.eval(() => !!document.querySelector("[role=combobox]")), 10000);
    assert.deepEqual(page.errors, []);

    const state = () =>
      page.eval(() => {
        const highlighted = document.querySelector("[data-highlighted]");
        const labels = [...document.querySelectorAll("[data-slot=select-label]")];
        return {
          open: !!document.querySelector("[data-slot=select-content]"),
          highlighted: highlighted?.textContent ?? null,
          highlightedSlot: highlighted?.getAttribute("data-slot") ?? null,
          labelHighlighted: labels.some((el) => el.hasAttribute("data-highlighted") || el === document.activeElement),
          activeText: document.activeElement?.textContent ?? null,
          activeRole: document.activeElement?.getAttribute("role") ?? null,
          changes: (window as Window & { __changes?: string[] }).__changes ?? [],
          valueText: document.querySelector(".select-val")?.textContent ?? null,
          optionRoles: [...document.querySelectorAll("[data-slot=select-label]")].map((el) => el.getAttribute("role")),
        };
      });

    await page.eval(() => (document.querySelector("[role=combobox]") as HTMLElement | null)?.focus());
    await page.key("ArrowUp");
    await painted(page);
    await until("the list to open on Haiku", async () => {
      const now = await state();
      return now.open && now.highlighted === "Haiku" ? now : null;
    }, 5000);
    let s = await state();
    assert.equal(s.open, true);
    assert.equal(s.highlighted, "Haiku");
    assert.equal(s.highlightedSlot, "select-item");
    assert.equal(s.labelHighlighted, false);
    assert.deepEqual(s.optionRoles, [null, null]);

    for (const key of ["ArrowUp", "Home", "c", "ArrowDown", "End"]) {
      await page.key(key);
      await painted(page);
      await until(`an enabled option to stay highlighted after ${key}`, async () => {
        const now = await state();
        return now.highlightedSlot === "select-item" && now.activeRole === "option" ? now : null;
      }, 5000);
      s = await state();
      assert.equal(s.labelHighlighted, false, key);
      assert.notEqual(s.highlighted, "Claude", key);
      assert.notEqual(s.highlighted, "OpenAI", key);
      assert.equal(s.highlightedSlot, "select-item", key);
      assert.equal(s.activeRole, "option", key);
    }

    s = await state();
    assert.equal(s.highlighted, "GPT");
    await page.key("Enter");
    await painted(page);
    await until("Enter to write the highlighted model", async () => {
      const now = await state();
      return now.changes.length > 0 ? now : null;
    }, 5000);
    s = await state();
    assert.deepEqual(s.changes, ["openai\u0000gpt"]);
    assert.equal(s.valueText, "GPT");
    assert.equal(s.changes.some((v: string) => String(v).startsWith("h:")), false);
  } finally {
    await close();
  }
});
