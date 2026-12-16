import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FILE_FORMAT, exportJson, importAny, importJson, importLss, lssTreeToLayout, validateLayout, type XNode } from "./io.ts";
import { defaultLayout, dispatch, newState, sumOfBest, pbTime } from "./run.ts";

// A tiny XML parser for the tests (the browser uses DOMParser). Strict on tag nesting.
function decode(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : e === "apos" ? "'" : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)),
  );
}
function miniParse(xml: string): { root: XNode | null; error: boolean } {
  const stack: XNode[] = [];
  let root: XNode | null = null;
  const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const [, cdata, close, open, attrs, self, text, stray] = m;
    if (stray) return { root: null, error: true };
    if (cdata !== undefined) {
      if (stack.length) stack[stack.length - 1].text += cdata;
    } else if (close) {
      const top = stack.pop();
      if (!top || top.name !== close) return { root: null, error: true };
    } else if (open) {
      const node: XNode = { name: open, attrs: {}, children: [], text: "" };
      for (const a of (attrs ?? "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]] = decode(a[2] ?? a[3] ?? "");
      if (stack.length) stack[stack.length - 1].children.push(node);
      else if (root) return { root: null, error: true };
      else root = node;
      if (!self) stack.push(node);
    } else if (text !== undefined) {
      if (stack.length) stack[stack.length - 1].text += decode(text);
      else if (text.trim()) return { root: null, error: true };
    }
  }
  if (stack.length || !root) return { root: null, error: true };
  return { root, error: false };
}

const LSS = readFileSync(new URL("./fixtures/sample.lss", import.meta.url), "utf8");

test("JSON export round-trips through import", () => {
  let s = newState(defaultLayout());
  for (const [a, t] of [["split", 0], ["split", 10_000], ["split", 25_000], ["split", 40_000], ["split", 60_000], ["reset", 61_000]] as const) s = dispatch(s, a, t, t).state;
  const layout = { ...s.layout, game: "Mein Spiel", category: "Any%" };
  const text = exportJson(layout);
  const data = JSON.parse(text);
  assert.equal(data.format, FILE_FORMAT);
  assert.equal(data.version, 1);
  const back = importJson(text);
  assert.ok(back.ok);
  assert.deepEqual(back.layout, layout);
  assert.equal(back.source, "json");
});

test("JSON import validation: every error has its own code and nothing throws", () => {
  const good = JSON.parse(exportJson(defaultLayout()));
  const cases: [unknown, string][] = [
    ["{", "json"],
    [JSON.stringify([1, 2]), "format"],
    [JSON.stringify({ ...good, format: "livesplit" }), "format"],
    [JSON.stringify({ ...good, version: 2 }), "version"],
    [JSON.stringify({ ...good, version: "1" }), "version"],
    [JSON.stringify({ ...good, segments: [] }), "segments"],
    [JSON.stringify({ ...good, segments: Array.from({ length: 101 }, () => ({ name: "x" })) }), "segments"],
    [JSON.stringify({ ...good, segments: [{ name: 5 }] }), "name"],
    [JSON.stringify({ ...good, segments: ["x"] }), "segments"],
    [JSON.stringify({ ...good, segments: [{ name: "a", pb: -1 }] }), "time"],
    [JSON.stringify({ ...good, segments: [{ name: "a", pb: 100 * 3600 * 1000 + 1 }] }), "time"],
    [JSON.stringify({ ...good, segments: [{ name: "a", gold: 0 }] }), "time"],
    [JSON.stringify({ ...good, segments: [{ name: "a", pb: "1:00" }] }), "time"],
    [JSON.stringify({ ...good, segments: [{ name: "a", pb: 2000 }, { name: "b", pb: 1000 }] }), "order"],
    [JSON.stringify({ ...good, attempts: -3 }), "format"],
  ];
  for (const [input, code] of cases) {
    const r = importJson(input as string);
    assert.equal(r.ok, false, String(input).slice(0, 60));
    if (!r.ok) assert.equal(r.error, code, String(input).slice(0, 80));
  }
  assert.deepEqual(importJson("x".repeat(1024 * 1024 + 1)), { ok: false, error: "size" });
  // Garbage never throws.
  for (const g of ["", "null", "true", "0", '"x"', "{}", '{"format":"consolecheat-splits"}', '{"format":"consolecheat-splits","version":1,"segments":null}', "\u0000", undefined as unknown as string, 42 as unknown as string]) {
    assert.doesNotThrow(() => importAny(g, miniParse));
    assert.equal(importAny(g, miniParse).ok, false);
  }
  // Skipped (null) PB splits are allowed in the middle; names are cleaned and cut.
  const ok = importJson(JSON.stringify({ ...good, game: "  A\n\tB ", segments: [{ name: "x".repeat(200), pb: 1000 }, { name: "b", pb: null }, { name: "c", pb: 3000 }] }));
  assert.ok(ok.ok);
  assert.equal(ok.layout.game, "A B");
  assert.equal(ok.layout.segments[0].name.length, 60);
  assert.deepEqual(ok.layout.segments.map((x) => x.pb), [1000, null, 3000]);
  // Unknown fields are dropped.
  const extra = importJson(JSON.stringify({ ...good, evil: "<script>", segments: [{ name: "a", pb: 1, hack: 1 }] }));
  assert.ok(extra.ok);
  assert.deepEqual(Object.keys(extra.layout.segments[0]).sort(), ["gold", "goldIgt", "name", "pb", "pbIgt"]);
  assert.equal("evil" in extra.layout, false);
});

test("LiveSplit .lss import maps game, category, attempts, PB split times and best segments", () => {
  const r = importLss(LSS, miniParse);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.source, "lss");
  assert.equal(r.layout.game, "Super Pixel Bros. & Co");
  assert.equal(r.layout.category, "Any%");
  assert.equal(r.layout.attempts, 42);
  assert.equal(r.layout.completed, 2);
  assert.deepEqual(r.layout.segments.map((x) => x.name), ["World 1", "World 2", "Castle", "Final <Boss>"]);
  assert.deepEqual(r.layout.segments.map((x) => x.pb), [62_500, null, 190_250, 1 * 3600 * 1000 + 3_000]);
  assert.deepEqual(r.layout.segments.map((x) => x.pbIgt), [60_000, null, 180_000, 3_400_000]);
  assert.deepEqual(r.layout.segments.map((x) => x.gold), [61_000, 59_000, 64_000, null]);
  assert.deepEqual(r.layout.segments.map((x) => x.goldIgt), [59_000, null, null, null]);
  assert.deepEqual(r.warnings, []);
  assert.equal(pbTime(r.layout, "rta"), 3_603_000);
  assert.equal(sumOfBest(r.layout, "rta"), null, "one split has no gold");
  // Via importAny (BOM and leading whitespace are fine).
  assert.ok(importAny("\uFEFF  " + LSS, miniParse).ok);
});

test("LSS import never crashes on bad files", () => {
  assert.deepEqual(importLss("<Run><Segments>", miniParse), { ok: false, error: "xml" });
  assert.deepEqual(importLss('<!DOCTYPE x [<!ENTITY a "b">]><Run/>', miniParse), { ok: false, error: "xml" });
  assert.deepEqual(importLss("<Foo/>", miniParse), { ok: false, error: "format" });
  assert.deepEqual(importLss("<Run><Segments/></Run>", miniParse), { ok: false, error: "empty" });
  assert.deepEqual(importLss("<Run/>", () => { throw new Error("boom"); }), { ok: false, error: "xml" });
  const many = "<Run><Segments>" + "<Segment><Name>a</Name></Segment>".repeat(101) + "</Segments></Run>";
  assert.deepEqual(importLss(many, miniParse), { ok: false, error: "segments" });
  assert.deepEqual(importLss("<" + "a".repeat(5 * 1024 * 1024), miniParse), { ok: false, error: "size" });
  // Unreadable times are dropped with a warning.
  const bad = importLss("<Run><Segments><Segment><Name>a</Name><SplitTimes><SplitTime name=\"Personal Best\"><RealTime>banana</RealTime></SplitTime></SplitTimes></Segment></Segments></Run>", miniParse);
  assert.ok(bad.ok);
  assert.deepEqual(bad.warnings, ["times"]);
  assert.equal(bad.layout.segments[0].pb, null);
  // A PB that is not ascending is dropped, golds stay.
  const order = importLss(
    "<Run><Segments>" +
      '<Segment><Name>a</Name><SplitTimes><SplitTime name="Personal Best"><RealTime>00:00:20</RealTime></SplitTime></SplitTimes><BestSegmentTime><RealTime>00:00:09</RealTime></BestSegmentTime></Segment>' +
      '<Segment><Name>b</Name><SplitTimes><SplitTime name="Personal Best"><RealTime>00:00:10</RealTime></SplitTime></SplitTimes></Segment>' +
      "</Segments></Run>",
    miniParse,
  );
  assert.ok(order.ok);
  assert.deepEqual(order.warnings, ["pbDropped"]);
  assert.deepEqual(order.layout.segments.map((x) => x.pb), [null, null]);
  assert.equal(order.layout.segments[0].gold, 9000);
  // Only the "Personal Best" comparison is read, other comparisons are ignored.
  const other = lssTreeToLayout({ name: "Run", attrs: {}, text: "", children: [{ name: "Segments", attrs: {}, text: "", children: [{ name: "Segment", attrs: {}, text: "", children: [{ name: "Name", attrs: {}, children: [], text: "x" }, { name: "SplitTimes", attrs: {}, text: "", children: [{ name: "SplitTime", attrs: { name: "Average" }, text: "", children: [{ name: "RealTime", attrs: {}, children: [], text: "00:00:05" }] }] }] }] }] });
  assert.ok(other.ok);
  assert.equal(other.layout.segments[0].pb, null);
});

test("validateLayout is shared by storage and import", () => {
  assert.equal(validateLayout(null).ok, false);
  assert.equal(validateLayout({ segments: [{ name: "a" }] }).ok, true);
  const v = validateLayout({ segments: [{ name: "a", pb: 5, pbIgt: 4, gold: 5, goldIgt: 4 }], attempts: 3, completed: 1 });
  assert.ok(v.ok);
  assert.equal(v.layout.attempts, 3);
});
