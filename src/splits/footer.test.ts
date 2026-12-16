import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import esbuild from "esbuild";

// Every other consolecheat tool, at its own public project URL.
const others = [
  {
    "de": "Title-ID-Finder",
    "en": "Title-ID-Finder",
    "href": "https://robfreak.github.io/consolecheat-ex1/"
  },
  {
    "de": "PS-Plus-Archiv",
    "en": "PS Plus archive",
    "href": "https://robfreak.github.io/consolecheat-ex2/"
  },
  {
    "de": "Controller-Tester",
    "en": "Controller tester",
    "href": "https://robfreak.github.io/consolecheat-ex3/"
  },
  {
    "de": "Save-Info-Leser",
    "en": "Save info reader",
    "href": "https://robfreak.github.io/consolecheat-ex4/"
  },
  {
    "de": "Fehlercode-Nachschlager",
    "en": "Error code lookup",
    "href": "https://robfreak.github.io/consolecheat-ex5/"
  },
  {
    "de": "Spiele-Merkliste",
    "en": "Spiele-Merkliste",
    "href": "https://robfreak.github.io/consolecheat-ex6/"
  },
  {
    "de": "Bildschirm-Test",
    "en": "Screen test",
    "href": "https://robfreak.github.io/consolecheat-ex7/"
  },
  {
    "de": "Download-Zeit-Rechner",
    "en": "Download time calculator",
    "href": "https://robfreak.github.io/consolecheat-ex8/"
  },
  {
    "de": "Tastenbelegung",
    "en": "Button layout",
    "href": "https://robfreak.github.io/consolecheat-ex9/"
  },
  {
    "de": "HDR/Helligkeit",
    "en": "HDR / brightness",
    "href": "https://robfreak.github.io/consolecheat-ex10/"
  },
  {
    "de": "Audio-Kanal-Test",
    "en": "Audio channel test",
    "href": "https://robfreak.github.io/consolecheat-ex11/"
  },
  {
    "de": "USB-Stick-Checkliste",
    "en": "USB stick checklist",
    "href": "https://robfreak.github.io/consolecheat-ex12/"
  },
  {
    "de": "Combo-Trainer",
    "en": "Combo trainer",
    "href": "https://robfreak.github.io/consolecheat-ex13/"
  },
  {
    "de": "Sprite-Animator",
    "en": "Sprite animator",
    "href": "https://robfreak.github.io/consolecheat-ex14/"
  },
  {
    "de": "Chiptune-Sequencer",
    "en": "Chiptune sequencer",
    "href": "https://robfreak.github.io/consolecheat-ex15/"
  },
  {
    "de": "Retro-Sound-Effekt-Generator",
    "en": "Retro sound effect generator",
    "href": "https://robfreak.github.io/consolecheat-ex16/"
  },
  {
    "de": "Button-Mash-Battle",
    "en": "Button mash battle",
    "href": "https://robfreak.github.io/consolecheat-ex17/"
  },
  {
    "de": "Gaming-Bingo",
    "en": "Gaming bingo",
    "href": "https://robfreak.github.io/consolecheat-ex18/"
  },
  {
    "de": "Retro-Banner-Generator",
    "en": "Retro banner generator",
    "href": "https://robfreak.github.io/consolecheat-ex19/"
  },
  {
    "de": "Backlog-Roulette",
    "en": "Backlog roulette",
    "href": "https://robfreak.github.io/consolecheat-ex20/"
  },
  {
    "de": "Input-Overlay für Streams",
    "en": "Input overlay for streams",
    "href": "https://robfreak.github.io/consolecheat-ex21/"
  },
  {
    "de": "Pixel-Rätsel (Nonogramm)",
    "en": "Pixel puzzle (nonogram)",
    "href": "https://robfreak.github.io/consolecheat-ex22/"
  },
  {
    "de": "Spieleabend-Würfel &amp; Teams",
    "en": "Game night dice &amp; teams",
    "href": "https://robfreak.github.io/consolecheat-ex23/"
  },
  {
    "de": "Mini-Level-Editor",
    "en": "Mini level editor",
    "href": "https://robfreak.github.io/consolecheat-ex24/"
  },
  {
    "de": "Trophäen-Datenbank",
    "en": "Trophy database",
    "href": "https://robfreak.github.io/consolecheat-ex25/"
  },
  {
    "de": "Rumble-Studio",
    "en": "Rumble studio",
    "href": "https://robfreak.github.io/consolecheat-ex26/"
  },
  {
    "de": "Retro-Fotobox",
    "en": "Retro photo booth",
    "href": "https://robfreak.github.io/consolecheat-ex27/"
  },
  {
    "de": "Couch-Quizshow",
    "en": "Couch quiz show",
    "href": "https://robfreak.github.io/consolecheat-ex28/"
  },
  {
    "de": "Pixel-Snake-Arena",
    "en": "Pixel snake arena",
    "href": "https://robfreak.github.io/consolecheat-ex29/"
  },
  {
    "de": "Spiele-Tagebuch",
    "en": "Gaming diary",
    "href": "https://robfreak.github.io/consolecheat-ex30/"
  }
];

test("the footer links to every other consolecheat tool at its public URL and omits itself", async () => {
  const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(app, /footerTools\("splits", lang\)/);
  assert.match(app, /merklisteHref = "https:\/\/robfreak\.github\.io\/consolecheat-ex6\/"/);
  assert.doesNotMatch(app, /consolecheat-ex6\/[a-z]/);
  assert.doesNotMatch(app, /webmail/i);
  assert.doesNotMatch(app, /fetch\(/);

  const dir = mkdtempSync(join(fileURLToPath(new URL("../../node_modules/", import.meta.url)), "splits-footer-"));
  const outfile = join(dir, "render.mjs");
  try {
    await esbuild.build({
      stdin: {
        contents: `
          import { createElement } from "react";
          import { renderToStaticMarkup } from "react-dom/server";
          import { SiteFooter } from "./chrome.tsx";
          import { copy } from "./messages.ts";
          import { footerTools } from "./tools.ts";
          export function render(lang) {
            return renderToStaticMarkup(createElement(SiteFooter, {
              text: copy[lang],
              merklisteHref: "https://robfreak.github.io/consolecheat-ex6/",
              tools: footerTools("splits", lang),
              onLegal() {},
            }));
          }
        `,
        resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        sourcefile: "splits-footer-render.tsx",
        loader: "tsx",
      },
      bundle: true,
      packages: "external",
      format: "esm",
      platform: "node",
      outfile,
      jsx: "automatic",
      logLevel: "silent",
    });
    const rendered = (await import(pathToFileURL(outfile).href)) as {
      render: (lang: "de" | "en") => string;
    };
    const de = rendered.render("de");
    const en = rendered.render("en");

    assert.match(de, /Weitere Werkzeuge/);
    assert.match(de, /Impressum/);
    assert.match(de, /Datenschutz/);
    assert.match(en, /Other tools/);
    for (const tool of others) {
      const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const link = (label: string) => new RegExp(`href="${esc(tool.href)}"[^>]*>${esc(label)}<`);
      assert.match(de, link(tool.de), tool.de);
      assert.match(en, link(tool.en), tool.en);
    }
    assert.equal(de.includes(">Speedrun-Split-Timer<"), false);
    assert.equal(en.includes(">Speedrun split timer<"), false);
    assert.doesNotMatch(`${de}${en}`, /consolecheat-ex31\//);
    assert.equal(others.length, 30, "ex1 to ex30, the Merkliste included");
    assert.doesNotMatch(`${de}${en}`, /consolecheat-ex6\/[a-z]/);
    assert.equal(en.match(/<a /g)?.length, 3 + others.length);
    assert.doesNotMatch(`${de}${en}`, /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|webmail|target=/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
