// Own localStorage key for the Speedrun-Split-Timer: layout (segments, PB, golds), settings,
// bindings and the running run (so it survives a reload and the OBS overlay can follow it).
import { ACTIONS, DEFAULT_BINDINGS, sanitizeBindings, type Bindings } from "./bindings.ts";
import { validateLayout } from "./io.ts";
import { TIME_MAX, UNDO_MAX, defaultLayout, idleRun, type Layout, type Mode, type Run, type Snapshot } from "./run.ts";

export const STORE_KEY = "consolecheat-splits-v1";
export const STORE_SCHEMA = "consolecheat-splits";
export const STORE_VERSION = 1;
export const LANG_KEY = "consolecheat-lang";
export const THEME_KEY = "consolecheat-theme";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Settings = { igt: boolean; compare: Mode; bindings: Bindings };
export type StoreState = { layout: Layout; settings: Settings; run: Run };
export type LoadStatus = "ok" | "empty" | "corrupt" | "blocked";

export function defaultSettings(): Settings {
  return { igt: false, compare: "rta", bindings: structuredClone(DEFAULT_BINDINGS) };
}

export function emptyState(): StoreState {
  const layout = defaultLayout();
  return { layout, settings: defaultSettings(), run: idleRun(layout.segments.length) };
}

function plain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function tOk(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= TIME_MAX;
}

function times(raw: unknown, n: number): (number | null)[] | null {
  if (!Array.isArray(raw) || raw.length !== n) return null;
  const out: (number | null)[] = [];
  for (const v of raw) {
    if (v === null) out.push(null);
    else if (tOk(v)) out.push(v);
    else return null;
  }
  return out;
}

function snapshot(raw: unknown, n: number): Snapshot | null {
  if (!plain(raw)) return null;
  const status = raw.status;
  if (status !== "idle" && status !== "running" && status !== "finished") return null;
  const index = raw.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > n) return null;
  if (status === "finished" ? index !== n : status === "running" ? index >= n : index !== 0) return null;
  const splits = times(raw.splits, n);
  const igtSplits = times(raw.igtSplits, n);
  if (!splits || !igtSplits) return null;
  const endRta = raw.endRta ?? null;
  const endIgt = raw.endIgt ?? null;
  if ((endRta !== null && !tOk(endRta)) || (endIgt !== null && !tOk(endIgt))) return null;
  if (status === "finished" && (endRta === null || endIgt === null)) return null;
  return { status, index, splits, igtSplits, endRta, endIgt };
}

/** Restores a stored run for a layout with n segments; anything invalid gives an idle run. */
export function parseRun(raw: unknown, n: number): Run {
  const idle = idleRun(n);
  const s = snapshot(raw, n);
  if (!s || !plain(raw) || s.status === "idle") return idle;
  const startEpoch = raw.startEpoch;
  if (typeof startEpoch !== "number" || !Number.isFinite(startEpoch) || startEpoch <= 0) return idle;
  const igtPaused = tOk(raw.igtPaused) ? raw.igtPaused : 0;
  const igtPausedAt = raw.igtPausedAt === null || raw.igtPausedAt === undefined ? null : tOk(raw.igtPausedAt) ? raw.igtPausedAt : null;
  const undo: Snapshot[] = [];
  if (Array.isArray(raw.undo)) {
    for (const u of raw.undo.slice(-UNDO_MAX)) {
      const v = snapshot(u, n);
      if (!v || v.status === "idle") return { ...s, startEpoch, igtPaused, igtPausedAt, undo: [] };
      undo.push(v);
    }
  }
  return { ...s, startEpoch, igtPaused, igtPausedAt, undo };
}

/** Parses the stored state. Strict on schema, version and layout (invalid -> null = corrupt). */
export function parseState(raw: string): StoreState | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!plain(data) || data.schema !== STORE_SCHEMA || data.version !== STORE_VERSION) return null;
  const v = validateLayout(data.layout);
  if (!v.ok) return null;
  const s = plain(data.settings) ? data.settings : {};
  const settings: Settings = {
    igt: s.igt === true,
    compare: s.compare === "igt" && s.igt === true ? "igt" : "rta",
    bindings: sanitizeBindings(s.bindings),
  };
  return { layout: v.layout, settings, run: parseRun(data.run, v.layout.segments.length) };
}

export function serializeState(state: StoreState): string {
  const r = state.run;
  return JSON.stringify({
    schema: STORE_SCHEMA,
    version: STORE_VERSION,
    layout: state.layout,
    settings: { igt: state.settings.igt, compare: state.settings.compare, bindings: Object.fromEntries(ACTIONS.map((a) => [a, state.settings.bindings[a]])) },
    run: { status: r.status, index: r.index, splits: r.splits, igtSplits: r.igtSplits, endRta: r.endRta, endIgt: r.endIgt, startEpoch: r.startEpoch, igtPaused: r.igtPaused, igtPausedAt: r.igtPausedAt, undo: r.undo },
  });
}

export function loadState(storage: Pick<Storage, "getItem"> | null): { state: StoreState; status: LoadStatus } {
  if (!storage) return { state: emptyState(), status: "blocked" };
  let raw: string | null;
  try {
    raw = storage.getItem(STORE_KEY);
  } catch {
    return { state: emptyState(), status: "blocked" };
  }
  if (raw === null) return { state: emptyState(), status: "empty" };
  const state = parseState(raw);
  return state ? { state, status: "ok" } : { state: emptyState(), status: "corrupt" };
}

export function saveState(storage: Pick<Storage, "setItem"> | null, state: StoreState): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORE_KEY, serializeState(state));
    return true;
  } catch {
    return false;
  }
}

/** Removes only consolecheat-splits-v1. */
export function resetStore(storage: Pick<Storage, "removeItem">): boolean {
  try {
    storage.removeItem(STORE_KEY);
    return true;
  } catch {
    return false;
  }
}
