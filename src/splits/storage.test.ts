import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BINDINGS } from "./bindings.ts";
import { defaultLayout, dispatch, newState } from "./run.ts";
import { LANG_KEY, STORE_KEY, THEME_KEY, defaultSettings, emptyState, loadState, parseRun, parseState, resetStore, saveState, serializeState } from "./storage.ts";

function memory(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
}

test("the key is consolecheat-splits-v1 and the state round-trips", () => {
  assert.equal(STORE_KEY, "consolecheat-splits-v1");
  let s = newState(defaultLayout(), true);
  s = dispatch(s, "split", 0, 1000).state;
  s = dispatch(s, "split", 5000, 6000).state;
  const st = memory();
  const settings = { ...defaultSettings(), igt: true, compare: "igt" as const };
  assert.ok(saveState(st, { layout: { ...s.layout, game: "G" }, settings, run: s.run }));
  const { state, status } = loadState(st);
  assert.equal(status, "ok");
  assert.equal(state.layout.game, "G");
  assert.equal(state.settings.compare, "igt");
  assert.equal(state.run.status, "running");
  assert.equal(state.run.startEpoch, 1000);
  assert.deepEqual(state.run.splits, s.run.splits);
  assert.equal(state.run.undo.length, 1);
  assert.deepEqual([...st.data.keys()], [STORE_KEY]);
});

test("corrupt or foreign data falls back to the defaults without crashing", () => {
  for (const raw of ["{", "null", "[]", '"x"', JSON.stringify({ schema: "consolecheat-splits", version: 2 }), JSON.stringify({ schema: "other", version: 1 }), JSON.stringify({ schema: "consolecheat-splits", version: 1, layout: { segments: [] } }), JSON.stringify({ schema: "consolecheat-splits", version: 1, layout: { segments: [{ name: "a", pb: -5 }] } })]) {
    const r = loadState(memory({ [STORE_KEY]: raw }));
    assert.equal(r.status, "corrupt", raw);
    assert.deepEqual(r.state, emptyState());
  }
  assert.equal(loadState(memory()).status, "empty");
  assert.equal(loadState(null).status, "blocked");
  const throwing = { getItem: () => { throw new Error("SecurityError"); } };
  assert.equal(loadState(throwing).status, "blocked");
  assert.equal(saveState({ setItem: () => { throw new Error("QuotaExceeded"); } }, emptyState()), false);
});

test("a broken run falls back to an idle run, the layout stays", () => {
  const base = JSON.parse(serializeState(emptyState()));
  const bad = [
    { status: "running", index: 9, splits: [null, null, null, null], igtSplits: [null, null, null, null], startEpoch: 5 },
    { status: "running", index: 0, splits: [null], igtSplits: [null], startEpoch: 5 },
    { status: "running", index: 0, splits: [null, null, null, null], igtSplits: [null, null, null, null], startEpoch: "x" },
    { status: "finished", index: 4, splits: [1, 2, 3, 4], igtSplits: [1, 2, 3, 4], endRta: null, endIgt: null, startEpoch: 5 },
    { status: "running", index: 1, splits: [-1, null, null, null], igtSplits: [null, null, null, null], startEpoch: 5 },
    { status: "weird" },
    "nope",
  ];
  for (const run of bad) {
    const parsed = parseState(JSON.stringify({ ...base, layout: { ...base.layout, game: "Keep" }, run }));
    assert.ok(parsed);
    assert.equal(parsed.layout.game, "Keep");
    assert.equal(parsed.run.status, "idle", JSON.stringify(run));
  }
  // A bad undo stack is dropped, the run itself stays.
  const run = parseRun({ status: "running", index: 1, splits: [1000, null, null, null], igtSplits: [1000, null, null, null], startEpoch: 5, undo: [{ status: "bad" }] }, 4);
  assert.equal(run.status, "running");
  assert.deepEqual(run.undo, []);
  // Settings: compare IGT without IGT enabled falls back to RTA; bad bindings to defaults.
  const p = parseState(JSON.stringify({ ...base, settings: { igt: false, compare: "igt", bindings: { split: { key: "Tab", pad: 0 } } } }));
  assert.ok(p);
  assert.equal(p.settings.compare, "rta");
  assert.deepEqual(p.settings.bindings, DEFAULT_BINDINGS);
});

test("the reset removes only consolecheat-splits-v1", () => {
  const st = memory({ [STORE_KEY]: "x", [LANG_KEY]: "en", [THEME_KEY]: "light", "consolecheat-quizshow-v1": "q", "consolecheat-merkliste": "m", other: "o" });
  assert.ok(resetStore(st));
  assert.deepEqual([...st.data.keys()].sort(), ["consolecheat-merkliste", "consolecheat-quizshow-v1", LANG_KEY, THEME_KEY, "other"].sort());
  assert.equal(resetStore({ removeItem: () => { throw new Error("blocked"); } }), false);
});
