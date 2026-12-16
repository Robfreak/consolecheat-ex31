/**
 * Cross-links to the other consolecheat tools.
 * The page only renders anchors. It does not request these origins.
 * The same list lives in every consolecheat tool repository
 * (consolecheat-ex7 to consolecheat-ex31). Keep the copies identical.
 */
export const toolLinks = [
  {
    id: "finder",
    href: "https://robfreak.github.io/consolecheat-ex1/",
    de: "Title-ID-Finder",
    en: "Title-ID-Finder",
  },
  {
    id: "archive",
    href: "https://robfreak.github.io/consolecheat-ex2/",
    de: "PS-Plus-Archiv",
    en: "PS Plus archive",
  },
  {
    id: "controller",
    href: "https://robfreak.github.io/consolecheat-ex3/",
    de: "Controller-Tester",
    en: "Controller tester",
  },
  {
    id: "save",
    href: "https://robfreak.github.io/consolecheat-ex4/",
    de: "Save-Info-Leser",
    en: "Save info reader",
  },
  {
    id: "codes",
    href: "https://robfreak.github.io/consolecheat-ex5/",
    de: "Fehlercode-Nachschlager",
    en: "Error code lookup",
  },
  {
    id: "merkliste",
    href: "https://robfreak.github.io/consolecheat-ex6/",
    de: "Spiele-Merkliste",
    en: "Spiele-Merkliste",
  },
  {
    id: "screen",
    href: "https://robfreak.github.io/consolecheat-ex7/",
    de: "Bildschirm-Test",
    en: "Screen test",
  },
  {
    id: "download",
    href: "https://robfreak.github.io/consolecheat-ex8/",
    de: "Download-Zeit-Rechner",
    en: "Download time calculator",
  },
  {
    id: "buttons",
    href: "https://robfreak.github.io/consolecheat-ex9/",
    de: "Tastenbelegung",
    en: "Button layout",
  },
  {
    id: "hdr",
    href: "https://robfreak.github.io/consolecheat-ex10/",
    de: "HDR/Helligkeit",
    en: "HDR / brightness",
  },
  {
    id: "audio",
    href: "https://robfreak.github.io/consolecheat-ex11/",
    de: "Audio-Kanal-Test",
    en: "Audio channel test",
  },
  {
    id: "usb",
    href: "https://robfreak.github.io/consolecheat-ex12/",
    de: "USB-Stick-Checkliste",
    en: "USB stick checklist",
  },
  {
    id: "combo",
    href: "https://robfreak.github.io/consolecheat-ex13/",
    de: "Combo-Trainer",
    en: "Combo trainer",
  },
  {
    id: "sprite",
    href: "https://robfreak.github.io/consolecheat-ex14/",
    de: "Sprite-Animator",
    en: "Sprite animator",
  },
  {
    id: "chiptune",
    href: "https://robfreak.github.io/consolecheat-ex15/",
    de: "Chiptune-Sequencer",
    en: "Chiptune sequencer",
  },
  {
    id: "sfx",
    href: "https://robfreak.github.io/consolecheat-ex16/",
    de: "Retro-Sound-Effekt-Generator",
    en: "Retro sound effect generator",
  },
  {
    id: "mash",
    href: "https://robfreak.github.io/consolecheat-ex17/",
    de: "Button-Mash-Battle",
    en: "Button mash battle",
  },
  {
    id: "bingo",
    href: "https://robfreak.github.io/consolecheat-ex18/",
    de: "Gaming-Bingo",
    en: "Gaming bingo",
  },
  {
    id: "banner",
    href: "https://robfreak.github.io/consolecheat-ex19/",
    de: "Retro-Banner-Generator",
    en: "Retro banner generator",
  },
  {
    id: "roulette",
    href: "https://robfreak.github.io/consolecheat-ex20/",
    de: "Backlog-Roulette",
    en: "Backlog roulette",
  },
  {
    id: "overlay",
    href: "https://robfreak.github.io/consolecheat-ex21/",
    de: "Input-Overlay für Streams",
    en: "Input overlay for streams",
  },
  {
    id: "nonogram",
    href: "https://robfreak.github.io/consolecheat-ex22/",
    de: "Pixel-Rätsel (Nonogramm)",
    en: "Pixel puzzle (nonogram)",
  },
  {
    id: "dice",
    href: "https://robfreak.github.io/consolecheat-ex23/",
    de: "Spieleabend-Würfel & Teams",
    en: "Game night dice & teams",
  },
  {
    id: "levels",
    href: "https://robfreak.github.io/consolecheat-ex24/",
    de: "Mini-Level-Editor",
    en: "Mini level editor",
  },
  {
    id: "trophies",
    href: "https://robfreak.github.io/consolecheat-ex25/",
    de: "Trophäen-Datenbank",
    en: "Trophy database",
  },
  {
    id: "rumble",
    href: "https://robfreak.github.io/consolecheat-ex26/",
    de: "Rumble-Studio",
    en: "Rumble studio",
  },
  {
    id: "fotobox",
    href: "https://robfreak.github.io/consolecheat-ex27/",
    de: "Retro-Fotobox",
    en: "Retro photo booth",
  },
  {
    id: "quizshow",
    href: "https://robfreak.github.io/consolecheat-ex28/",
    de: "Couch-Quizshow",
    en: "Couch quiz show",
  },
  {
    id: "snake",
    href: "https://robfreak.github.io/consolecheat-ex29/",
    de: "Pixel-Snake-Arena",
    en: "Pixel snake arena",
  },
  {
    id: "diary",
    href: "https://robfreak.github.io/consolecheat-ex30/",
    de: "Spiele-Tagebuch",
    en: "Gaming diary",
  },
  {
    id: "splits",
    href: "https://robfreak.github.io/consolecheat-ex31/",
    de: "Speedrun-Split-Timer",
    en: "Speedrun split timer",
  },
] as const;

export type ToolId = (typeof toolLinks)[number]["id"];
export type ToolLink = (typeof toolLinks)[number];

export function otherTools(current: ToolId): ToolLink[] {
  return toolLinks.filter((tool) => tool.id !== current);
}

export function footerTools(
  current: ToolId,
  lang: "de" | "en",
  options?: {
    href?: Partial<Record<ToolId, string>>;
    label?: Partial<Record<ToolId, string>>;
  },
): { id: ToolId; href: string; label: string }[] {
  return otherTools(current).map((tool) => ({
    id: tool.id,
    href: options?.href?.[tool.id] ?? tool.href,
    label: options?.label?.[tool.id] ?? tool[lang],
  }));
}
