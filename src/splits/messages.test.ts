import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { copy, fill, initialLang, isLang } from "./messages.ts";

function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") return [path + ":" + [...value.matchAll(/\{([A-Za-z0-9]+)\}/g)].map((m) => m[1]).sort().join(",")];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((key) => shape((value as Record<string, unknown>)[key], path + "." + key));
  return [path + ":?"];
}

test("German and English have the same keys and placeholders", () => {
  assert.deepEqual(shape(copy.de), shape(copy.en));
  for (const lang of ["de", "en"] as const) for (const line of shape(copy[lang])) assert.ok(!line.endsWith(":?"), line);
});

test("German is the default language", () => {
  assert.equal(initialLang(null), "de");
  assert.equal(initialLang("fr"), "de");
  assert.equal(initialLang("en"), "en");
  assert.ok(isLang("de"));
  assert.equal(fill("{a} und {b}", { a: 1 }), "1 und {b}");
});

test("import errors, actions and storage note are complete", () => {
  for (const lang of ["de", "en"] as const) {
    const issues = Object.values(copy[lang].issues);
    assert.equal(issues.length, 11);
    assert.equal(new Set(issues).size, 11, "every import error has its own message");
    assert.equal(Object.keys(copy[lang].actions).length, 5);
    assert.match(copy[lang].storageNote, /consolecheat-splits-v1/);
    assert.match(copy[lang].deleteAsk, /consolecheat-splits-v1/);
    assert.equal(copy[lang].toolsHeading, lang === "de" ? "Weitere Werkzeuge" : "Other tools");
  }
});

test("the timer UI wires a11y, pad polling, shortcut guards and rAF-only display as specified", () => {
  const ui = readFileSync(new URL("./Splits.tsx", import.meta.url), "utf8");
  const hook = readFileSync(new URL("./useTimer.ts", import.meta.url), "utf8");
  assert.match(ui, /aria-live="polite"/);
  assert.match(ui, /role="alert"/);
  assert.match(ui, /role="alertdialog"/);
  assert.match(ui, /role="timer"/);
  assert.match(hook, /pollPads\(readPads\(\), memory\)/);
  assert.match(hook, /keyAction\(modelRef\.current\.settings\.bindings, event, document\.activeElement/);
  // Actions take performance.now() at the event, the rAF loop only refreshes the display and polls pads.
  assert.match(hook, /const perf = performance\.now\(\);\s+const cur = modelRef\.current;\s+const \{ state, event \} = dispatch\(cur\.timer, action, perf, Date\.now\(\)\)/);
  assert.match(hook, /rebase\(/);
  assert.match(hook, /addEventListener\("storage"/);
  assert.doesNotMatch(hook + ui, /localStorage\.clear\(|sessionStorage/);
  assert.match(ui, /domParse/);
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /data-overlay="green"/);
  assert.match(css, /#00b140/);
  assert.match(css, /data-overlay="transparent"/);
});
