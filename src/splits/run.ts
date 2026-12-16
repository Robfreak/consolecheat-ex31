// Speedrun-Split-Timer core. Pure functions with an explicit clock, so every rule is testable.
//
// Time base
//   Every time is an offset in ms from the run start. The live real time (RTA) is
//   perfNow - origin, where origin is the performance.now() value at the start. It is
//   derived from the start point every time it is needed and never summed per frame, so a
//   throttled or stopped requestAnimationFrame (background tab) does not change it.
//   The Date.now() of the start (startEpoch) is stored too. After a reload the origin is
//   rebuilt as perfNow - (Date.now() - startEpoch), so a running run continues.
//
// Real time and game time
//   RTA always runs. Game time (IGT, loadless) is RTA minus the paused stretches. A pause
//   is stored as RTA offsets, so IGT is also derived, never counted.
//
// Splits
//   splits[i] / igtSplits[i] are the cumulative times at the end of segment i, or null if
//   the segment was skipped or not reached yet. A skipped segment is merged into the next
//   one: that next segment time runs from the last real split, and neither of the two counts
//   for golds or for segment comparisons. Cumulative PB deltas stay valid for real splits.
//
// PB and golds are only written when a run is reset ("commit"):
//   finished run -> golds and, if faster, the PB (RTA and IGT separately)
//   aborted run  -> golds only, never the PB

export type Mode = "rta" | "igt";
export type ActionId = "split" | "undo" | "skip" | "reset" | "pause";

export type Segment = {
  name: string;
  /** PB cumulative real time at the end of this segment (ms) or null. */
  pb: number | null;
  /** PB cumulative game time (ms) or null. */
  pbIgt: number | null;
  /** Best segment real time (ms) or null. */
  gold: number | null;
  /** Best segment game time (ms) or null. */
  goldIgt: number | null;
};

export type Layout = { game: string; category: string; segments: Segment[]; attempts: number; completed: number };

export type RunStatus = "idle" | "running" | "finished";

export type Snapshot = {
  status: RunStatus;
  index: number;
  splits: (number | null)[];
  igtSplits: (number | null)[];
  endRta: number | null;
  endIgt: number | null;
};

export type Run = Snapshot & {
  startEpoch: number | null;
  /** Closed game-time pauses in ms (RTA timeline). */
  igtPaused: number;
  /** RTA offset where the open game-time pause began, or null. */
  igtPausedAt: number | null;
  /** Snapshots before each split/skip, for undo. */
  undo: Snapshot[];
};

export type TimerState = {
  layout: Layout;
  run: Run;
  /** performance.now() at the run start (rebuilt after a reload); null when idle. */
  origin: number | null;
  /** perf time of the last accepted press per action (debounce). */
  last: Partial<Record<ActionId, number>>;
  /** perf time of the first reset press while running (needs a second press to confirm). */
  resetArmedAt: number | null;
  igtEnabled: boolean;
};

export const DEBOUNCE_MS = 300;
export const RESET_CONFIRM_MS = 3000;
export const UNDO_MAX = 200;
export const SEGMENTS_MAX = 100;
export const SEGMENT_NAME_MAX = 60;
export const TITLE_MAX = 80;
export const TIME_MAX = 100 * 3600 * 1000;

export function idleRun(n: number): Run {
  return {
    status: "idle",
    index: 0,
    splits: Array.from({ length: n }, () => null),
    igtSplits: Array.from({ length: n }, () => null),
    endRta: null,
    endIgt: null,
    startEpoch: null,
    igtPaused: 0,
    igtPausedAt: null,
    undo: [],
  };
}

export function emptySegment(name: string): Segment {
  return { name, pb: null, pbIgt: null, gold: null, goldIgt: null };
}

export function defaultLayout(names: readonly string[] = ["Level 1", "Level 2", "Level 3", "Boss"]): Layout {
  return { game: "", category: "", segments: names.map(emptySegment), attempts: 0, completed: 0 };
}

export function newState(layout: Layout, igtEnabled = false): TimerState {
  return { layout, run: idleRun(layout.segments.length), origin: null, last: {}, resetArmedAt: null, igtEnabled };
}

// ---- clock ------------------------------------------------------------------

/** Live real time in ms. Finished runs return their end time; idle runs 0. */
export function rtaAt(s: TimerState, perfNow: number): number {
  if (s.run.status === "finished") return s.run.endRta ?? 0;
  if (s.run.status !== "running" || s.origin === null) return 0;
  return Math.max(0, perfNow - s.origin);
}

/** Game time for a given RTA offset. */
export function igtFor(run: Run, rta: number): number {
  const open = run.igtPausedAt !== null ? Math.max(0, rta - run.igtPausedAt) : 0;
  return Math.max(0, rta - run.igtPaused - open);
}

export function igtAt(s: TimerState, perfNow: number): number {
  if (s.run.status === "finished") return s.run.endIgt ?? 0;
  if (s.run.status !== "running") return 0;
  return igtFor(s.run, rtaAt(s, perfNow));
}

/** Rebuilds the origin after a reload or a storage event from the Date.now() start. */
export function rebase(s: TimerState, perfNow: number, dateNow: number): TimerState {
  // Finished runs get an origin too, so undoing the final split after a reload keeps the clock.
  if (s.run.status === "idle" || s.run.startEpoch === null) return { ...s, origin: null };
  const elapsed = Math.min(TIME_MAX, Math.max(0, dateNow - s.run.startEpoch));
  return { ...s, origin: perfNow - elapsed };
}

// ---- actions ----------------------------------------------------------------

export type ActionEvent =
  | "started"
  | "split"
  | "finished"
  | "skipped"
  | "undone"
  | "resetAsk"
  | "reset"
  | "igtPaused"
  | "igtResumed"
  | "debounced"
  | "ignored";

function snap(run: Run): Snapshot {
  return { status: run.status, index: run.index, splits: run.splits.slice(), igtSplits: run.igtSplits.slice(), endRta: run.endRta, endIgt: run.endIgt };
}

function accept(s: TimerState, action: ActionId, perfNow: number): TimerState | null {
  const prev = s.last[action];
  if (prev !== undefined && perfNow - prev >= 0 && perfNow - prev < DEBOUNCE_MS) return null;
  return { ...s, last: { ...s.last, [action]: perfNow } };
}

function startRun(s: TimerState, perfNow: number, dateNow: number): TimerState {
  const run = { ...idleRun(s.layout.segments.length), status: "running" as const, startEpoch: dateNow };
  return { ...s, run, origin: perfNow, resetArmedAt: null, layout: { ...s.layout, attempts: s.layout.attempts + 1 } };
}

/**
 * Applies one action at perfNow (performance.now()) / dateNow (Date.now()).
 * "split" starts an idle run. "reset" while running needs a second press within 3 s
 * (or resetNow from a confirmed dialog). All presses are debounced per action (300 ms).
 */
export function dispatch(state: TimerState, action: ActionId, perfNow: number, dateNow: number): { state: TimerState; event: ActionEvent } {
  const s = accept(state, action, perfNow);
  if (!s) return { state, event: "debounced" };
  const run = s.run;
  const n = s.layout.segments.length;
  // Any other action cancels a pending reset confirmation.
  const base = action === "reset" ? s : { ...s, resetArmedAt: null };

  if (action === "split") {
    if (run.status === "idle") {
      if (n === 0) return { state: base, event: "ignored" };
      return { state: startRun(base, perfNow, dateNow), event: "started" };
    }
    if (run.status !== "running") return { state: base, event: "ignored" };
    const rta = rtaAt(base, perfNow);
    const igt = igtFor(run, rta);
    const splits = run.splits.slice();
    const igtSplits = run.igtSplits.slice();
    splits[run.index] = rta;
    igtSplits[run.index] = igt;
    const undo = [...run.undo, snap(run)].slice(-UNDO_MAX);
    if (run.index >= n - 1) {
      return { state: { ...base, run: { ...run, splits, igtSplits, undo, status: "finished", index: n, endRta: rta, endIgt: igt } }, event: "finished" };
    }
    return { state: { ...base, run: { ...run, splits, igtSplits, undo, index: run.index + 1 } }, event: "split" };
  }

  if (action === "skip") {
    // The last segment cannot be skipped: a run needs a final time.
    if (run.status !== "running" || run.index >= n - 1) return { state: base, event: "ignored" };
    const splits = run.splits.slice();
    const igtSplits = run.igtSplits.slice();
    splits[run.index] = null;
    igtSplits[run.index] = null;
    const undo = [...run.undo, snap(run)].slice(-UNDO_MAX);
    return { state: { ...base, run: { ...run, splits, igtSplits, undo, index: run.index + 1 } }, event: "skipped" };
  }

  if (action === "undo") {
    if (run.status === "idle" || run.undo.length === 0) return { state: base, event: "ignored" };
    const prev = run.undo[run.undo.length - 1];
    const restored: Run = { ...run, ...prev, splits: prev.splits.slice(), igtSplits: prev.igtSplits.slice(), undo: run.undo.slice(0, -1) };
    // Undoing the final split brings the clock back: origin still points at the start.
    return { state: { ...base, run: restored }, event: "undone" };
  }

  if (action === "pause") {
    if (!s.igtEnabled || run.status !== "running") return { state: base, event: "ignored" };
    const rta = rtaAt(base, perfNow);
    if (run.igtPausedAt === null) return { state: { ...base, run: { ...run, igtPausedAt: rta } }, event: "igtPaused" };
    return { state: { ...base, run: { ...run, igtPaused: run.igtPaused + Math.max(0, rta - run.igtPausedAt), igtPausedAt: null } }, event: "igtResumed" };
  }

  // reset
  if (run.status === "idle") return { state: { ...s, resetArmedAt: null }, event: "ignored" };
  if (run.status === "running") {
    if (s.resetArmedAt === null || perfNow - s.resetArmedAt > RESET_CONFIRM_MS) return { state: { ...s, resetArmedAt: perfNow }, event: "resetAsk" };
  }
  return { state: resetNow(s), event: "reset" };
}

/** Resets right away (after a confirmed dialog, or for a finished run) and commits the run. */
export function resetNow(s: TimerState): TimerState {
  if (s.run.status === "idle") return { ...s, resetArmedAt: null };
  const layout = commitRun(s.layout, s.run, s.igtEnabled);
  return { ...s, layout, run: idleRun(layout.segments.length), origin: null, resetArmedAt: null };
}

/** Segment time i from cumulative times, only if both ends are real splits. */
export function cleanSegment(cum: readonly (number | null)[], i: number): number | null {
  const end = cum[i];
  if (end === null || end === undefined) return null;
  if (i === 0) return end;
  const start = cum[i - 1];
  if (start === null || start === undefined) return null;
  return end - start;
}

/** Writes golds (always) and the PB (finished runs only, if faster) into the layout. RTA and IGT are compared separately. */
export function commitRun(layout: Layout, run: Run, igt = true): Layout {
  const finished = run.status === "finished";
  // Without game time enabled the IGT values only mirror RTA and are not stored.
  const segs = layout.segments.map((seg, i) => {
    const g = cleanSegment(run.splits, i);
    const gi = igt ? cleanSegment(run.igtSplits, i) : null;
    return {
      ...seg,
      gold: g !== null && (seg.gold === null || g < seg.gold) ? g : seg.gold,
      goldIgt: gi !== null && (seg.goldIgt === null || gi < seg.goldIgt) ? gi : seg.goldIgt,
    };
  });
  if (!finished) return { ...layout, segments: segs };
  const last = segs.length - 1;
  const endRta = run.splits[last];
  const endIgt = run.igtSplits[last];
  const pbRta = last >= 0 ? layout.segments[last].pb : null;
  const pbIgt = last >= 0 ? layout.segments[last].pbIgt : null;
  const newRta = endRta !== null && endRta !== undefined && (pbRta === null || endRta < pbRta);
  const newIgt = igt && endIgt !== null && endIgt !== undefined && (pbIgt === null || endIgt < pbIgt);
  return {
    ...layout,
    completed: layout.completed + 1,
    segments: segs.map((seg, i) => ({
      ...seg,
      pb: newRta ? run.splits[i] : seg.pb,
      pbIgt: newIgt ? run.igtSplits[i] : seg.pbIgt,
    })),
  };
}

// ---- derived display data ---------------------------------------------------

export type Row = {
  name: string;
  /** Cumulative time of this split (or null). */
  time: number | null;
  /** Segment time; merged=true if a skipped segment is included. */
  segment: number | null;
  merged: boolean;
  skipped: boolean;
  /** Cumulative delta against the PB (negative = ahead). */
  delta: number | null;
  /** True if this clean segment beats the stored gold. */
  gold: boolean;
  /** PB cumulative time for this split. */
  pb: number | null;
  current: boolean;
  /** Live delta for the current split, shown once the run is behind the PB split. */
  live: number | null;
};

export function rows(s: TimerState, mode: Mode, perfNow: number): Row[] {
  const cum = mode === "igt" ? s.run.igtSplits : s.run.splits;
  const now = mode === "igt" ? igtAt(s, perfNow) : rtaAt(s, perfNow);
  let lastReal: number | null = 0;
  return s.layout.segments.map((seg, i) => {
    const pb = mode === "igt" ? seg.pbIgt : seg.pb;
    const goldRef = mode === "igt" ? seg.goldIgt : seg.gold;
    const done = s.run.status !== "idle" && i < s.run.index;
    const time = done ? cum[i] : null;
    const skipped = done && time === null;
    const clean = done ? cleanSegment(cum, i) : null;
    let segment: number | null = null;
    let merged = false;
    if (time !== null && time !== undefined) {
      segment = clean ?? (lastReal !== null ? time - lastReal : null);
      merged = clean === null;
      lastReal = time;
    }
    const current = s.run.status === "running" && i === s.run.index;
    const live = current && pb !== null && now > pb ? now - pb : null;
    return {
      name: seg.name,
      time: time ?? null,
      segment,
      merged,
      skipped,
      delta: time !== null && time !== undefined && pb !== null ? time - pb : null,
      gold: clean !== null && (goldRef === null || clean < goldRef),
      pb,
      current,
      live,
    };
  });
}

export function sumOfBest(layout: Layout, mode: Mode): number | null {
  let sum = 0;
  for (const seg of layout.segments) {
    const g = mode === "igt" ? seg.goldIgt : seg.gold;
    if (g === null) return null;
    sum += g;
  }
  return layout.segments.length ? sum : null;
}

export function pbTime(layout: Layout, mode: Mode): number | null {
  const last = layout.segments[layout.segments.length - 1];
  if (!last) return null;
  return mode === "igt" ? last.pbIgt : last.pb;
}

/** Final-time comparison of a finished run with the stored PB (before commit). */
export function isNewPb(s: TimerState, mode: Mode): boolean {
  if (s.run.status !== "finished") return false;
  const end = mode === "igt" ? s.run.endIgt : s.run.endRta;
  const pb = pbTime(s.layout, mode);
  return end !== null && (pb === null || end < pb);
}

// ---- editor -----------------------------------------------------------------

/**
 * Structural changes (add, remove, reorder) clear the PB times, because the PB run no
 * longer matches the segments. Golds stay with their segment. Renames keep everything.
 * Only allowed while the run is idle.
 */
export function editSegments(layout: Layout, op: { kind: "add"; name: string } | { kind: "remove"; index: number } | { kind: "move"; from: number; to: number } | { kind: "rename"; index: number; name: string }): Layout {
  const segs = layout.segments.slice();
  const clearPb = (list: Segment[]) => list.map((s) => ({ ...s, pb: null, pbIgt: null }));
  if (op.kind === "rename") {
    if (!segs[op.index]) return layout;
    segs[op.index] = { ...segs[op.index], name: op.name.slice(0, SEGMENT_NAME_MAX) };
    return { ...layout, segments: segs };
  }
  if (op.kind === "add") {
    if (segs.length >= SEGMENTS_MAX) return layout;
    return { ...layout, segments: clearPb([...segs, emptySegment(op.name.slice(0, SEGMENT_NAME_MAX))]) };
  }
  if (op.kind === "remove") {
    if (segs.length <= 1 || !segs[op.index]) return layout;
    segs.splice(op.index, 1);
    return { ...layout, segments: clearPb(segs) };
  }
  if (op.from === op.to || !segs[op.from] || op.to < 0 || op.to >= segs.length) return layout;
  const [item] = segs.splice(op.from, 1);
  segs.splice(op.to, 0, item);
  return { ...layout, segments: clearPb(segs) };
}
