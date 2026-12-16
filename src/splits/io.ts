// Export/import of split files: own JSON format (versioned) and LiveSplit .lss (XML, parsed
// locally with DOMParser in the browser; the mapping below works on a plain tree so it is testable).
import { SEGMENTS_MAX, SEGMENT_NAME_MAX, TIME_MAX, TITLE_MAX, type Layout, type Segment } from "./run.ts";
import { parseLssTime } from "./time.ts";

export const FILE_FORMAT = "consolecheat-splits";
export const FILE_VERSION = 1;
export const JSON_MAX_BYTES = 1024 * 1024;
export const LSS_MAX_BYTES = 5 * 1024 * 1024;

export type ImportError = "size" | "json" | "format" | "version" | "segments" | "name" | "time" | "order" | "xml" | "empty";
export type ImportResult = { ok: true; layout: Layout; source: "json" | "lss"; warnings: string[] } | { ok: false; error: ImportError; detail?: string };

function plain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function timeOk(v: unknown): v is number | null {
  return v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= TIME_MAX);
}

function countOk(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e7);
}

/**
 * Strict layout check used for imports and for stored data. Returns the cleaned layout
 * or an error code. PB times must be non-decreasing (skipped splits may be null);
 * gold segments must be positive.
 */
export function validateLayout(raw: unknown): { ok: true; layout: Layout } | { ok: false; error: ImportError; detail?: string } {
  if (!plain(raw)) return { ok: false, error: "format" };
  if (!Array.isArray(raw.segments) || raw.segments.length < 1 || raw.segments.length > SEGMENTS_MAX) return { ok: false, error: "segments" };
  if (!countOk(raw.attempts) || !countOk(raw.completed)) return { ok: false, error: "format", detail: "attempts" };
  const segments: Segment[] = [];
  for (let i = 0; i < raw.segments.length; i += 1) {
    const s = raw.segments[i];
    if (!plain(s)) return { ok: false, error: "segments", detail: String(i + 1) };
    if (typeof s.name !== "string" || s.name.length > 500) return { ok: false, error: "name", detail: String(i + 1) };
    const pb = s.pb ?? null;
    const pbIgt = s.pbIgt ?? null;
    const gold = s.gold ?? null;
    const goldIgt = s.goldIgt ?? null;
    if (!timeOk(pb) || !timeOk(pbIgt) || !timeOk(gold) || !timeOk(goldIgt)) return { ok: false, error: "time", detail: String(i + 1) };
    if ((gold !== null && gold <= 0) || (goldIgt !== null && goldIgt <= 0)) return { ok: false, error: "time", detail: String(i + 1) };
    segments.push({ name: cleanText(s.name, SEGMENT_NAME_MAX), pb, pbIgt, gold, goldIgt });
  }
  for (const key of ["pb", "pbIgt"] as const) {
    let prev = 0;
    for (let i = 0; i < segments.length; i += 1) {
      const t = segments[i][key];
      if (t === null) continue;
      if (t < prev) return { ok: false, error: "order", detail: String(i + 1) };
      prev = t;
    }
  }
  return {
    ok: true,
    layout: {
      game: cleanText(raw.game, TITLE_MAX),
      category: cleanText(raw.category, TITLE_MAX),
      segments,
      attempts: typeof raw.attempts === "number" ? raw.attempts : 0,
      completed: typeof raw.completed === "number" ? raw.completed : 0,
    },
  };
}

export function exportJson(layout: Layout): string {
  return JSON.stringify(
    {
      format: FILE_FORMAT,
      version: FILE_VERSION,
      game: layout.game,
      category: layout.category,
      attempts: layout.attempts,
      completed: layout.completed,
      segments: layout.segments.map((s) => ({ name: s.name, pb: s.pb, pbIgt: s.pbIgt, gold: s.gold, goldIgt: s.goldIgt })),
    },
    null,
    2,
  );
}

/** Parses our own JSON. Never throws. */
export function importJson(text: string): ImportResult {
  if (typeof text !== "string") return { ok: false, error: "json" };
  if (new TextEncoder().encode(text).length > JSON_MAX_BYTES) return { ok: false, error: "size" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "json" };
  }
  if (!plain(data) || data.format !== FILE_FORMAT) return { ok: false, error: "format" };
  if (data.version !== FILE_VERSION) return { ok: false, error: "version" };
  const v = validateLayout(data);
  if (!v.ok) return v;
  return { ok: true, layout: v.layout, source: "json", warnings: [] };
}

// ---- LiveSplit .lss -------------------------------------------------------------

export type XNode = { name: string; attrs: Record<string, string>; children: XNode[]; text: string };

/** Converts a DOM element (from DOMParser) into a plain tree. */
export function domToTree(el: Element): XNode {
  const attrs: Record<string, string> = {};
  for (const a of Array.from(el.attributes)) attrs[a.name] = a.value;
  const children: XNode[] = [];
  let text = "";
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 1) children.push(domToTree(n as Element));
    else if (n.nodeType === 3 || n.nodeType === 4) text += n.nodeValue ?? "";
  }
  return { name: el.nodeName, attrs, children, text };
}

function child(n: XNode | undefined, name: string): XNode | undefined {
  return n?.children.find((c) => c.name === name);
}
function kids(n: XNode | undefined, name: string): XNode[] {
  return n ? n.children.filter((c) => c.name === name) : [];
}
function textOf(n: XNode | undefined): string {
  return n ? n.text.trim() : "";
}

/** Maps a LiveSplit <Run> tree to a layout. Times: Personal Best split times and best segments. */
export function lssTreeToLayout(root: XNode): ImportResult {
  if (root.name !== "Run") return { ok: false, error: "format" };
  const segNodes = kids(child(root, "Segments"), "Segment");
  if (segNodes.length < 1) return { ok: false, error: "empty" };
  if (segNodes.length > SEGMENTS_MAX) return { ok: false, error: "segments" };
  const warnings: string[] = [];
  let bad = 0;
  const segments = segNodes.map((s) => {
    const pbNode = kids(child(s, "SplitTimes"), "SplitTime").find((t) => t.attrs.name === "Personal Best");
    const best = child(s, "BestSegmentTime");
    const read = (n: XNode | undefined, which: "RealTime" | "GameTime") => {
      const raw = textOf(child(n, which));
      if (!raw) return null;
      const t = parseLssTime(raw);
      if (t === null || t > TIME_MAX) bad += 1;
      return t !== null && t <= TIME_MAX ? t : null;
    };
    const gold = read(best, "RealTime");
    const goldIgt = read(best, "GameTime");
    return {
      name: textOf(child(s, "Name")),
      pb: read(pbNode, "RealTime"),
      pbIgt: read(pbNode, "GameTime"),
      gold: gold !== null && gold > 0 ? gold : null,
      goldIgt: goldIgt !== null && goldIgt > 0 ? goldIgt : null,
    };
  });
  if (bad) warnings.push("times");
  const attemptsRaw = Number(textOf(child(root, "AttemptCount")));
  const completed = kids(child(root, "AttemptHistory"), "Attempt").filter((a) => textOf(child(a, "RealTime")) !== "").length;
  const v = validateLayout({
    game: textOf(child(root, "GameName")),
    category: textOf(child(root, "CategoryName")),
    attempts: Number.isInteger(attemptsRaw) && attemptsRaw >= 0 && attemptsRaw <= 1e7 ? attemptsRaw : 0,
    completed,
    segments,
  });
  if (!v.ok) {
    // An inconsistent PB (out of order) is dropped instead of rejecting the whole file.
    if (v.error === "order") {
      const retry = validateLayout({ game: textOf(child(root, "GameName")), category: textOf(child(root, "CategoryName")), attempts: 0, completed, segments: segments.map((s) => ({ ...s, pb: null, pbIgt: null })) });
      if (retry.ok) return { ok: true, layout: retry.layout, source: "lss", warnings: [...warnings, "pbDropped"] };
    }
    return v;
  }
  return { ok: true, layout: v.layout, source: "lss", warnings };
}

/** Parses .lss text with a DOMParser-like parser. Never throws. */
export function importLss(text: string, parse: (xml: string) => { root: XNode | null; error: boolean }): ImportResult {
  if (typeof text !== "string") return { ok: false, error: "xml" };
  if (new TextEncoder().encode(text).length > LSS_MAX_BYTES) return { ok: false, error: "size" };
  // No DTDs or entities: LiveSplit files never use them.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return { ok: false, error: "xml" };
  let res: { root: XNode | null; error: boolean };
  try {
    res = parse(text);
  } catch {
    return { ok: false, error: "xml" };
  }
  if (res.error || !res.root) return { ok: false, error: "xml" };
  return lssTreeToLayout(res.root);
}

/** Browser parser via DOMParser. */
export function domParse(xml: string): { root: XNode | null; error: boolean } {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return { root: null, error: true };
  return { root: doc.documentElement ? domToTree(doc.documentElement) : null, error: false };
}

/** Picks the parser by content: XML starts with "<", JSON with "{". */
export function importAny(text: string, parse: (xml: string) => { root: XNode | null; error: boolean }): ImportResult {
  const t = typeof text === "string" ? text.replace(/^\uFEFF/, "").trimStart() : "";
  if (!t) return { ok: false, error: "empty" };
  if (t.startsWith("<")) return importLss(t, parse);
  return importJson(t);
}
