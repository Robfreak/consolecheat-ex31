// Shared timer hook for the main page and the OBS overlay: state, persistence, cross-tab
// sync, keyboard and controller input. All times come from performance.now() at the
// moment of the event; requestAnimationFrame only refreshes the display.
import { useCallback, useEffect, useRef, useState } from "react";
import { actionForPad, keyAction, pollPads, type Bindings, type PadLike, type PadsMemory } from "./bindings.ts";
import { dispatch, newState, rebase, resetNow, type ActionEvent, type ActionId, type Layout, type TimerState } from "./run.ts";
import { STORE_KEY, defaultSettings, loadState, parseState, saveState, type LoadStatus, type Settings, type StorageLike } from "./storage.ts";

export type Model = { timer: TimerState; settings: Settings };

export function browserStorage(): StorageLike | null {
  try {
    const s = window.localStorage;
    s.getItem(STORE_KEY);
    return s;
  } catch {
    return null;
  }
}

export function readPads(): PadLike[] {
  try {
    const list = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    return Array.from(list ?? []).filter((p): p is Gamepad => !!p) as PadLike[];
  } catch {
    return [];
  }
}

function modelFrom(storage: StorageLike | null): { model: Model; status: LoadStatus } {
  const { state, status } = loadState(storage);
  const timer = rebase({ ...newState(state.layout, state.settings.igt), run: state.run }, performance.now(), Date.now());
  return { model: { timer, settings: state.settings }, status };
}

export type Change = { action: ActionId | "resetNow"; event: ActionEvent; before: TimerState; after: TimerState };

export type PadCapture = ((button: number) => void) | null;

export function useTimer(opts: { generation?: number; pads: boolean; onChange?: (c: Change) => void; keyCaptureRef?: { current: boolean }; padCaptureRef?: { current: PadCapture } }) {
  const storageRef = useRef<StorageLike | null>(null);
  const initial = useRef<{ model: Model; status: LoadStatus } | null>(null);
  if (!initial.current) {
    storageRef.current = browserStorage();
    initial.current = modelFrom(storageRef.current);
  }
  const [model, setModel] = useState<Model>(initial.current.model);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>(initial.current.status);
  const [now, setNow] = useState(() => performance.now());
  const [pads, setPads] = useState<{ index: number; id: string }[]>([]);
  const modelRef = useRef(model);
  const onChangeRef = useRef(opts.onChange);
  onChangeRef.current = opts.onChange;
  const firstGen = useRef(opts.generation);

  const commit = useCallback((next: Model, persist = true) => {
    modelRef.current = next;
    setModel(next);
    setNow(performance.now());
    if (persist) saveState(storageRef.current, { layout: next.timer.layout, settings: next.settings, run: next.timer.run });
  }, []);

  const act = useCallback(
    (action: ActionId) => {
      const perf = performance.now();
      const cur = modelRef.current;
      const { state, event } = dispatch(cur.timer, action, perf, Date.now());
      if (state !== cur.timer) commit({ ...cur, timer: state }, event !== "debounced" && event !== "ignored" && event !== "resetAsk");
      onChangeRef.current?.({ action, event, before: cur.timer, after: state });
      return event;
    },
    [commit],
  );

  /** Confirmed reset from the dialog: no second press needed. */
  const resetConfirmed = useCallback(() => {
    const cur = modelRef.current;
    if (cur.timer.run.status === "idle") return;
    const after = resetNow(cur.timer);
    commit({ ...cur, timer: after });
    onChangeRef.current?.({ action: "resetNow", event: "reset", before: cur.timer, after });
  }, [commit]);

  const setSettings = useCallback(
    (fn: (s: Settings) => Settings) => {
      const cur = modelRef.current;
      const settings = fn(cur.settings);
      commit({ settings, timer: { ...cur.timer, igtEnabled: settings.igt } });
    },
    [commit],
  );

  /** Replaces the layout; only while idle. */
  const setLayout = useCallback(
    (fn: (l: Layout) => Layout) => {
      const cur = modelRef.current;
      if (cur.timer.run.status !== "idle") return false;
      const layout = fn(cur.timer.layout);
      commit({ ...cur, timer: { ...newState(layout, cur.settings.igt), last: cur.timer.last } });
      return true;
    },
    [commit],
  );

  /** Renames game/category at any time (the run keeps going). */
  const setTitle = useCallback(
    (game: string, category: string) => {
      const cur = modelRef.current;
      commit({ ...cur, timer: { ...cur.timer, layout: { ...cur.timer.layout, game, category } } });
    },
    [commit],
  );

  // Data deleted from the Datenschutz page: read the (now empty) storage again.
  useEffect(() => {
    if (opts.generation === firstGen.current) return;
    firstGen.current = opts.generation;
    const fresh = modelFrom(storageRef.current);
    modelRef.current = fresh.model;
    setModel(fresh.model);
    setLoadStatus(fresh.status);
  }, [opts.generation]);

  // Another tab or the overlay changed the same key: follow it.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== STORE_KEY && event.key !== null) return;
      const cur = modelRef.current;
      if (event.newValue === null) {
        const fresh = { timer: newState(defaultsLayout(), false), settings: defaultSettings() };
        modelRef.current = fresh;
        setModel(fresh);
        return;
      }
      const parsed = parseState(event.newValue);
      if (!parsed) return;
      const timer = rebase({ ...newState(parsed.layout, parsed.settings.igt), run: parsed.run, last: cur.timer.last }, performance.now(), Date.now());
      const next = { timer, settings: parsed.settings };
      modelRef.current = next;
      setModel(next);
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Keyboard: one global listener, guarded against form controls and focused buttons.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || opts.keyCaptureRef?.current) return;
      const action = keyAction(modelRef.current.settings.bindings, event, document.activeElement as HTMLElement | null);
      if (!action) return;
      event.preventDefault();
      act(action);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, opts.keyCaptureRef]);

  // Display refresh and controller polling on requestAnimationFrame.
  const padsOn = opts.pads;
  useEffect(() => {
    let raf = 0;
    let memory: PadsMemory = {};
    let lastList = "";
    const loop = () => {
      const m = modelRef.current;
      if (m.timer.run.status === "running") setNow(performance.now());
      if (padsOn) {
        const res = pollPads(readPads(), memory);
        memory = res.memory;
        const list = res.connected.map((p) => p.index + ":" + p.id).join("|");
        if (list !== lastList) {
          lastList = list;
          setPads(res.connected);
        }
        for (const edge of res.edges) {
          const capture = opts.padCaptureRef?.current;
          if (capture) {
            capture(edge.button);
            continue;
          }
          const action = actionForPad(modelRef.current.settings.bindings, edge.button);
          if (action) act(action);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [act, padsOn, opts.padCaptureRef]);

  return { model, now, pads, loadStatus, act, resetConfirmed, setSettings, setLayout, setTitle, bindings: model.settings.bindings as Bindings };
}

function defaultsLayout(): Layout {
  return loadState(null).state.layout;
}
