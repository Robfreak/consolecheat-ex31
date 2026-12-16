import assert from "node:assert/strict";
import test from "node:test";
import {
  DEBOUNCE_MS,
  RESET_CONFIRM_MS,
  defaultLayout,
  dispatch,
  editSegments,
  igtAt,
  isNewPb,
  newState,
  pbTime,
  rebase,
  resetNow,
  rows,
  rtaAt,
  sumOfBest,
  type ActionId,
  type TimerState,
} from "./run.ts";
import { deltaClass, formatDelta, formatTime, parseLssTime } from "./time.ts";
import { parseState, serializeState, defaultSettings } from "./storage.ts";

const EPOCH = 1_800_000_000_000;

/** Applies actions at perf times (ms). Date.now() runs in step with performance.now(). */
function play(s: TimerState, steps: [ActionId, number][]): TimerState {
  for (const [a, t] of steps) s = dispatch(s, a, t, EPOCH + t).state;
  return s;
}

function fresh(igt = false) {
  return newState(defaultLayout(), igt);
}

test("time is derived from the start point, not summed per frame (throttled / background rAF)", () => {
  let s = play(fresh(), [["split", 1000]]);
  assert.equal(s.run.status, "running");
  // A display that only ran a few irregular frames (background tab: 1 per second or none).
  for (const frame of [1016, 1033, 2000, 9000]) assert.equal(rtaAt(s, frame), frame - 1000);
  // Calling the clock never changes state.
  const before = JSON.stringify(s);
  rtaAt(s, 5000);
  igtAt(s, 5000);
  assert.equal(JSON.stringify(s), before);
  // An hour without any frame: the split time is still exact.
  s = play(s, [["split", 1000 + 3_600_000]]);
  assert.equal(s.run.splits[0], 3_600_000);
  // 10 000 tiny frames vs one jump give the same value (no drift from accumulation).
  let shown = 0;
  for (let i = 1; i <= 10000; i += 1) shown = rtaAt(s, 1000 + 3_600_000 + i * 16.7);
  assert.equal(Math.round(shown), Math.round(3_600_000 + 10000 * 16.7));
});

test("RTA always runs; IGT can be paused with the pause key and both are kept separately", () => {
  let s = play(fresh(true), [["split", 0], ["pause", 10_000]]);
  assert.equal(s.run.igtPausedAt, 10_000);
  assert.equal(rtaAt(s, 12_000), 12_000);
  assert.equal(igtAt(s, 12_000), 10_000, "IGT stands still while paused");
  s = play(s, [["pause", 15_000], ["split", 20_000]]);
  assert.equal(s.run.splits[0], 20_000);
  assert.equal(s.run.igtSplits[0], 15_000);
  // Split during an open pause: IGT counts up to the pause start only.
  s = play(s, [["pause", 30_000], ["split", 35_000]]);
  assert.equal(s.run.splits[1], 35_000);
  assert.equal(s.run.igtSplits[1], 25_000);
  // Without IGT the pause key does nothing.
  const off = play(fresh(false), [["split", 0], ["pause", 1000]]);
  assert.equal(off.run.igtPausedAt, null);
  assert.equal(dispatch(off, "pause", 2000, EPOCH).event, "ignored");
});

test("finished run sets PB and golds; deltas, gold flags and sum of best", () => {
  let s = play(fresh(), [["split", 0], ["split", 10_000], ["split", 25_000], ["split", 40_000], ["split", 60_000]]);
  assert.equal(s.run.status, "finished");
  assert.equal(s.run.endRta, 60_000);
  assert.ok(isNewPb(s, "rta"), "no PB yet, so any finish is a PB");
  s = play(s, [["reset", 61_000]]);
  assert.equal(s.run.status, "idle", "a finished run resets without confirmation");
  assert.deepEqual(s.layout.segments.map((x) => x.pb), [10_000, 25_000, 40_000, 60_000]);
  assert.deepEqual(s.layout.segments.map((x) => x.gold), [10_000, 15_000, 15_000, 20_000]);
  assert.equal(sumOfBest(s.layout, "rta"), 60_000);
  assert.equal(s.layout.attempts, 1);
  assert.equal(s.layout.completed, 1);
  // Second run: ahead, behind, ahead, behind.
  s = play(s, [["split", 100_000], ["split", 109_000], ["split", 126_000], ["split", 138_000], ["split", 161_000]]);
  const r = rows(s, "rta", 0);
  assert.deepEqual(r.map((x) => x.delta), [-1000, 1000, -2000, 1000]);
  assert.deepEqual(r.map((x) => deltaClass(x.delta)), ["ahead", "behind", "ahead", "behind"]);
  assert.deepEqual(r.map((x) => x.gold), [true, false, true, false]);
  assert.deepEqual(r.map((x) => x.segment), [9000, 17_000, 12_000, 23_000]);
  assert.equal(isNewPb(s, "rta"), false);
  s = play(s, [["reset", 162_000]]);
  assert.deepEqual(s.layout.segments.map((x) => x.pb), [10_000, 25_000, 40_000, 60_000], "slower run keeps the old PB");
  assert.deepEqual(s.layout.segments.map((x) => x.gold), [9000, 15_000, 12_000, 20_000]);
  assert.equal(sumOfBest(s.layout, "rta"), 56_000);
  assert.equal(pbTime(s.layout, "rta"), 60_000);
  assert.equal(s.layout.completed, 2);
});

test("live delta shows once the current split is behind the PB split", () => {
  let s = play(fresh(), [["split", 0], ["split", 10_000], ["split", 20_000], ["split", 30_000], ["split", 40_000], ["reset", 41_000]]);
  s = play(s, [["split", 100_000]]);
  assert.equal(rows(s, "rta", 105_000)[0].live, null, "ahead: no live delta");
  assert.equal(rows(s, "rta", 112_500)[0].live, 2500);
  assert.equal(rows(s, "rta", 112_500)[0].current, true);
});

test("RTA and IGT PBs are compared and stored separately", () => {
  // Run 1: RTA 40 s, IGT 30 s.
  let s = play(fresh(true), [["split", 0], ["pause", 5000], ["pause", 15_000], ["split", 20_000], ["split", 25_000], ["split", 30_000], ["split", 40_000], ["reset", 41_000]]);
  assert.equal(pbTime(s.layout, "rta"), 40_000);
  assert.equal(pbTime(s.layout, "igt"), 30_000);
  // Run 2: RTA 39 s (faster), IGT 39 s (slower).
  s = play(s, [["split", 100_000], ["split", 110_000], ["split", 120_000], ["split", 130_000], ["split", 139_000]]);
  assert.equal(isNewPb(s, "rta"), true);
  assert.equal(isNewPb(s, "igt"), false);
  s = play(s, [["reset", 140_000]]);
  assert.equal(pbTime(s.layout, "rta"), 39_000);
  assert.equal(pbTime(s.layout, "igt"), 30_000);
  assert.deepEqual(s.layout.segments.map((x) => x.pbIgt), [10_000, 15_000, 20_000, 30_000]);
  // Without IGT nothing is written to the IGT fields.
  const plain = play(fresh(false), [["split", 0], ["split", 1000], ["split", 2000], ["split", 3000], ["split", 4000], ["reset", 5000]]);
  assert.equal(pbTime(plain.layout, "igt"), null);
  assert.equal(sumOfBest(plain.layout, "igt"), null);
});

test("an aborted run updates only golds, never the PB", () => {
  let s = play(fresh(), [["split", 0], ["split", 10_000], ["split", 20_000], ["split", 30_000], ["split", 40_000], ["reset", 41_000]]);
  s = play(s, [["split", 100_000], ["split", 108_000], ["split", 114_000]]);
  const ask = dispatch(s, "reset", 120_000, EPOCH);
  assert.equal(ask.event, "resetAsk");
  assert.equal(ask.state.run.status, "running", "first press only asks");
  const done = dispatch(ask.state, "reset", 121_000, EPOCH);
  assert.equal(done.event, "reset");
  s = done.state;
  assert.deepEqual(s.layout.segments.map((x) => x.pb), [10_000, 20_000, 30_000, 40_000]);
  assert.deepEqual(s.layout.segments.map((x) => x.gold), [8000, 6000, 10_000, 10_000]);
  assert.equal(s.layout.attempts, 2);
  assert.equal(s.layout.completed, 1);
  // Even an aborted run that is faster at every split so far never becomes the PB.
  const first = play(fresh(), [["split", 0], ["split", 5000], ["reset", 6000], ["reset", 6500]]);
  assert.equal(first.run.status, "idle");
  assert.deepEqual(first.layout.segments.map((x) => x.pb), [null, null, null, null]);
  assert.equal(first.layout.segments[0].gold, 5000);
  assert.equal(first.layout.completed, 0);
  // resetNow (confirmed dialog) behaves the same.
  const viaDialog = resetNow(play(fresh(), [["split", 0], ["split", 7000]]));
  assert.equal(viaDialog.layout.segments[0].gold, 7000);
  assert.equal(viaDialog.layout.segments[0].pb, null);
});

test("skip merges into the next split; merged segments are neither gold nor compared", () => {
  let s = play(fresh(), [["split", 0], ["split", 10_000], ["split", 20_000], ["split", 30_000], ["split", 40_000], ["reset", 41_000]]);
  s = play(s, [["split", 100_000], ["split", 109_000], ["skip", 110_000], ["split", 115_000]]);
  assert.deepEqual(s.run.splits.slice(0, 3), [9000, null, 15_000]);
  let r = rows(s, "rta", 116_000);
  assert.equal(r[1].skipped, true);
  assert.equal(r[1].time, null);
  assert.equal(r[1].delta, null);
  assert.equal(r[2].merged, true);
  assert.equal(r[2].segment, 6000, "merged segment = split 3 minus split 1");
  assert.equal(r[2].gold, false, "merged segment never counts as gold");
  assert.equal(r[2].delta, -15_000, "the cumulative time is still compared");
  s = play(s, [["split", 125_000]]);
  r = rows(s, "rta", 0);
  assert.equal(r[3].segment, 10_000);
  assert.equal(r[3].merged, false);
  s = play(s, [["reset", 126_000]]);
  assert.deepEqual(s.layout.segments.map((x) => x.gold), [9000, 10_000, 10_000, 10_000], "split 2 and 3 golds unchanged");
  // A finished run with a skip can be a PB; the skipped split keeps no PB time.
  assert.deepEqual(s.layout.segments.map((x) => x.pb), [9000, null, 15_000, 25_000]);
  // The next run compares split 2 with nothing.
  s = play(s, [["split", 200_000], ["split", 209_000], ["split", 219_000]]);
  assert.equal(rows(s, "rta", 0)[1].delta, null);
  assert.equal(rows(s, "rta", 0)[1].gold, false, "golds need a clean segment on both ends");
});

test("the last split cannot be skipped and skip needs a running run", () => {
  let s = play(fresh(), [["skip", 0]]);
  assert.equal(s.run.status, "idle");
  s = play(s, [["split", 0], ["skip", 1000], ["skip", 2000], ["skip", 3000]]);
  assert.equal(s.run.index, 3);
  assert.equal(dispatch(s, "skip", 4000, EPOCH).event, "ignored");
});

test("undo restores the previous state exactly, also after the final split", () => {
  let s = play(fresh(true), [["split", 0], ["split", 5000]]);
  const before = structuredClone(s.run);
  s = play(s, [["split", 9000]]);
  s = play(s, [["undo", 9500]]);
  assert.deepEqual({ ...s.run, undo: [] }, { ...before, undo: [] });
  assert.equal(s.run.undo.length, before.undo.length);
  // Skip then undo.
  const pre = structuredClone(s.run);
  s = play(s, [["skip", 10_000], ["undo", 10_500]]);
  assert.deepEqual(s.run, pre);
  // Undo after finishing: the run runs again and the clock is untouched.
  s = play(s, [["split", 11_000], ["split", 12_000], ["split", 13_000]]);
  assert.equal(s.run.status, "finished");
  assert.equal(rtaAt(s, 20_000), 13_000);
  s = play(s, [["undo", 14_000]]);
  assert.equal(s.run.status, "running");
  assert.equal(s.run.endRta, null);
  assert.equal(s.run.splits[3], null);
  assert.equal(rtaAt(s, 20_000), 20_000);
  // Nothing to undo when idle.
  assert.equal(dispatch(fresh(), "undo", 0, EPOCH).event, "ignored");
});

test("presses are debounced per action (300 ms)", () => {
  let s = play(fresh(), [["split", 1000]]);
  const r1 = dispatch(s, "split", 1000 + DEBOUNCE_MS - 1, EPOCH);
  assert.equal(r1.event, "debounced");
  assert.equal(r1.state, s, "a debounced press changes nothing");
  const r2 = dispatch(s, "split", 1000 + DEBOUNCE_MS, EPOCH);
  assert.equal(r2.event, "split");
  // Different actions do not block each other.
  s = r2.state;
  assert.equal(dispatch(s, "undo", 1000 + DEBOUNCE_MS + 1, EPOCH).event, "undone");
  // Key repeat bursts: 10 presses within 250 ms give one split.
  let t = play(fresh(), [["split", 0]]);
  let accepted = 0;
  for (let i = 0; i < 10; i += 1) {
    const r = dispatch(t, "split", 5000 + i * 25, EPOCH);
    if (r.event === "split") accepted += 1;
    t = r.state;
  }
  assert.equal(accepted, 1);
});

test("reset during a run needs a second press within 3 s; other actions cancel it", () => {
  let s = play(fresh(), [["split", 0], ["split", 1000]]);
  let r = dispatch(s, "reset", 5000, EPOCH);
  assert.equal(r.event, "resetAsk");
  // Too late: asks again.
  r = dispatch(r.state, "reset", 5000 + RESET_CONFIRM_MS + 1, EPOCH);
  assert.equal(r.event, "resetAsk");
  // A split in between cancels the pending confirmation.
  s = dispatch(r.state, "split", 9000, EPOCH).state;
  assert.equal(s.resetArmedAt, null);
  r = dispatch(s, "reset", 9500, EPOCH);
  assert.equal(r.event, "resetAsk");
  r = dispatch(r.state, "reset", 9500 + RESET_CONFIRM_MS, EPOCH);
  assert.equal(r.event, "reset");
  assert.equal(r.state.run.status, "idle");
  // Reset on an idle timer does nothing.
  assert.equal(dispatch(fresh(), "reset", 0, EPOCH).event, "ignored");
});

test("a running run survives a reload: origin is rebuilt from the Date.now() start", () => {
  let s = newState(defaultLayout(), true);
  s = dispatch(s, "split", 1000, EPOCH).state;
  s = dispatch(s, "pause", 6000, EPOCH + 5000).state;
  s = dispatch(s, "pause", 8000, EPOCH + 7000).state;
  s = dispatch(s, "split", 11_000, EPOCH + 10_000).state;
  const raw = serializeState({ layout: s.layout, settings: { ...defaultSettings(), igt: true }, run: s.run });
  const back = parseState(raw);
  assert.ok(back);
  // New page: performance.now() starts again near 0; 20 s of wall time have passed since the start.
  let r = rebase({ ...newState(back.layout, true), run: back.run }, 50, EPOCH + 20_000);
  assert.equal(rtaAt(r, 50), 20_000);
  assert.equal(igtAt(r, 50), 18_000);
  assert.deepEqual(r.run.splits.slice(0, 1), [10_000]);
  r = dispatch(r, "split", 5050, EPOCH + 25_000).state;
  assert.equal(r.run.splits[1], 25_000);
  assert.equal(r.run.igtSplits[1], 23_000);
  // Undo still works after the reload.
  r = dispatch(r, "undo", 6000, EPOCH + 26_000).state;
  assert.equal(r.run.splits[1], null);
  assert.equal(r.run.index, 1);
  // A finished run reloads with its end time; undo after reload keeps the clock.
  let f = play(fresh(), [["split", 0], ["split", 1000], ["split", 2000], ["split", 3000], ["split", 4000]]);
  const fb = parseState(serializeState({ layout: f.layout, settings: defaultSettings(), run: f.run }));
  assert.ok(fb);
  f = rebase({ ...newState(fb.layout), run: fb.run }, 10, EPOCH + 9000);
  assert.equal(rtaAt(f, 10), 4000);
  f = dispatch(f, "undo", 20, EPOCH + 9010).state;
  assert.equal(rtaAt(f, 20), 9010);
  // The clock never goes negative or beyond 100 h for a broken epoch.
  const weird = rebase({ ...newState(back.layout), run: { ...back.run, startEpoch: EPOCH + 1e9 } }, 0, EPOCH);
  assert.equal(rtaAt(weird, 0), 0);
});

test("editor: structural changes clear the PB, golds stay, rename keeps all", () => {
  let s = play(fresh(), [["split", 0], ["split", 1000], ["split", 3000], ["split", 6000], ["split", 10_000], ["reset", 11_000]]);
  const renamed = editSegments(s.layout, { kind: "rename", index: 0, name: "Intro" });
  assert.equal(renamed.segments[0].name, "Intro");
  assert.equal(renamed.segments[0].pb, 1000);
  const moved = editSegments(s.layout, { kind: "move", from: 0, to: 2 });
  assert.deepEqual(moved.segments.map((x) => x.name), ["Level 2", "Level 3", "Level 1", "Boss"]);
  assert.deepEqual(moved.segments.map((x) => x.pb), [null, null, null, null]);
  assert.deepEqual(moved.segments.map((x) => x.gold), [2000, 3000, 1000, 4000]);
  const added = editSegments(s.layout, { kind: "add", name: "Extra" });
  assert.equal(added.segments.length, 5);
  assert.equal(added.segments[4].gold, null);
  const removed = editSegments(s.layout, { kind: "remove", index: 1 });
  assert.equal(removed.segments.length, 3);
  let one = s.layout;
  for (let i = 0; i < 5; i += 1) one = editSegments(one, { kind: "remove", index: 0 });
  assert.equal(one.segments.length, 1, "at least one split stays");
  assert.equal(editSegments(s.layout, { kind: "move", from: 0, to: 9 }), s.layout);
  s = newState(moved);
  assert.equal(s.run.splits.length, 4);
});

test("time formatting and LiveSplit time parsing", () => {
  assert.equal(formatTime(0), "0:00.00");
  assert.equal(formatTime(61_239), "1:01.23");
  assert.equal(formatTime(3_600_000 + 2 * 60_000 + 3_456), "1:02:03.45");
  assert.equal(formatTime(null), "—");
  assert.equal(formatTime(-1500), "\u22121:01.50".replace("1:01", "0:01"));
  assert.equal(formatDelta(-1234), "\u22121.2");
  assert.equal(formatDelta(1234), "+1.2");
  assert.equal(formatDelta(62_300), "+1:02.3");
  assert.equal(formatDelta(40), "±0.0");
  assert.equal(formatDelta(null), "");
  assert.equal(deltaClass(50), "even");
  assert.equal(parseLssTime("00:01:02.5000000"), 62_500);
  assert.equal(parseLssTime("1.02:00:00"), 26 * 3600 * 1000);
  assert.equal(parseLssTime("0:00:09"), 9000);
  assert.equal(parseLssTime("00:61:00"), null);
  assert.equal(parseLssTime("-00:00:01"), null);
  assert.equal(parseLssTime("abc"), null);
  assert.equal(parseLssTime(undefined), null);
});
