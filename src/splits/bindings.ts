// Key and pad bindings for Split, Undo, Skip, Reset and Pause, plus the multi-pad poll.
import type { ActionId } from "./run.ts";

export const ACTIONS: readonly ActionId[] = ["split", "undo", "skip", "reset", "pause"];

export type Binding = { key: string | null; pad: number | null };
export type Bindings = Record<ActionId, Binding>;

/** Keys use KeyboardEvent.code (layout independent). Pad buttons use the standard mapping index. */
export const DEFAULT_BINDINGS: Bindings = {
  split: { key: "Space", pad: 0 },
  undo: { key: "KeyU", pad: 2 },
  skip: { key: "KeyS", pad: 3 },
  reset: { key: "KeyR", pad: 8 },
  pause: { key: "KeyP", pad: 1 },
};

/** Keys that cannot be bound: focus navigation, button activation, cancel, modifiers. */
export const RESERVED_CODES = ["Tab", "Enter", "NumpadEnter", "Escape", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "CapsLock", "ContextMenu", "OSLeft", "OSRight"];
export const PAD_BUTTONS = 17;

export function validCode(code: unknown): code is string {
  return typeof code === "string" && /^[A-Za-z0-9]{1,24}$/.test(code) && !RESERVED_CODES.includes(code);
}

export function validPad(b: unknown): b is number {
  return typeof b === "number" && Number.isInteger(b) && b >= 0 && b < PAD_BUTTONS;
}

export type BindResult = { ok: true; bindings: Bindings } | { ok: false; reason: "reserved" | "conflict"; with?: ActionId };

/** Sets the key of one action. A key already used by another action is a conflict and is rejected. */
export function bindKey(b: Bindings, action: ActionId, code: string): BindResult {
  if (!validCode(code)) return { ok: false, reason: "reserved" };
  const other = ACTIONS.find((a) => a !== action && b[a].key === code);
  if (other) return { ok: false, reason: "conflict", with: other };
  return { ok: true, bindings: { ...b, [action]: { ...b[action], key: code } } };
}

export function bindPad(b: Bindings, action: ActionId, button: number): BindResult {
  if (!validPad(button)) return { ok: false, reason: "reserved" };
  const other = ACTIONS.find((a) => a !== action && b[a].pad === button);
  if (other) return { ok: false, reason: "conflict", with: other };
  return { ok: true, bindings: { ...b, [action]: { ...b[action], pad: button } } };
}

export function unbind(b: Bindings, action: ActionId, what: "key" | "pad"): Bindings {
  return { ...b, [action]: { ...b[action], [what]: null } };
}

/** Tolerant parse: invalid or conflicting entries fall back to the default (or null on conflict). */
export function sanitizeBindings(raw: unknown): Bindings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const out = {} as Bindings;
  const keys = new Set<string>();
  const pads = new Set<number>();
  for (const a of ACTIONS) {
    const v = (typeof r[a] === "object" && r[a] !== null ? r[a] : {}) as Record<string, unknown>;
    let key: string | null = v.key === null ? null : validCode(v.key) ? v.key : DEFAULT_BINDINGS[a].key;
    let pad: number | null = v.pad === null ? null : validPad(v.pad) ? v.pad : DEFAULT_BINDINGS[a].pad;
    if (key !== null && keys.has(key)) key = null;
    if (pad !== null && pads.has(pad)) pad = null;
    if (key !== null) keys.add(key);
    if (pad !== null) pads.add(pad);
    out[a] = { key, pad };
  }
  return out;
}

export function actionForKey(b: Bindings, code: string): ActionId | null {
  return ACTIONS.find((a) => b[a].key === code) ?? null;
}

export function actionForPad(b: Bindings, button: number): ActionId | null {
  return ACTIONS.find((a) => b[a].pad === button) ?? null;
}

// ---- keyboard guards ----------------------------------------------------------

export type KeyTarget = { tagName?: string; isContentEditable?: boolean; type?: string } | null | undefined;

function tag(el: KeyTarget): string {
  return el?.tagName ? el.tagName.toUpperCase() : "";
}

/** Text fields, number fields, textareas, selects, sliders, editable content. */
export function isFormControl(el: KeyTarget): boolean {
  if (!el || !el.tagName) return false;
  const t = tag(el);
  if (el.isContentEditable) return true;
  if (t === "TEXTAREA" || t === "SELECT") return true;
  if (t !== "INPUT") return false;
  const type = (el.type ?? "text").toLowerCase();
  return !["checkbox", "radio", "button", "submit", "reset", "file", "color"].includes(type);
}

export type KeyLike = { key: string; code: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean };

/**
 * Which action a key press triggers, or null. Nothing fires in form controls, with
 * Ctrl/Cmd/Alt, or on auto-repeat. On a focused button, link or summary, Space and Enter
 * keep activating that control.
 */
export function keyAction(b: Bindings, e: KeyLike, target: KeyTarget): ActionId | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  if (isFormControl(target)) return null;
  const t = tag(target);
  if ((t === "BUTTON" || t === "A" || t === "SUMMARY") && (e.code === "Space" || e.key === " " || e.key === "Enter")) return null;
  return actionForKey(b, e.code);
}

/** Human label for a key code. */
export function codeLabel(code: string | null, spaceLabel = "Leertaste"): string {
  if (!code) return "—";
  if (code === "Space") return spaceLabel;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return "Num " + code.slice(6);
  return code;
}

const PAD_NAMES = ["×", "○", "□", "△", "L1", "R1", "L2", "R2", "Share", "Options", "L3", "R3", "↑", "↓", "←", "→", "PS"];
export function padLabel(b: number | null): string {
  return b === null ? "—" : (PAD_NAMES[b] ?? "B" + b) + " (" + b + ")";
}

// ---- gamepads -----------------------------------------------------------------

export type PadLike = { connected?: boolean; index?: number; id?: string; buttons: readonly { pressed: boolean; value?: number }[] };
export type PadsMemory = Record<number, { key: string; down: boolean[] }>;
export type ButtonEdge = { pad: number; button: number };

function pressed(pad: PadLike): boolean[] {
  return Array.from({ length: PAD_BUTTONS }, (_, i) => {
    const b = pad.buttons[i];
    return !!b && (b.pressed || (b.value ?? 0) > 0.5);
  });
}

/**
 * Polls every pad slot (pollPad pattern of consolecheat-ex15, per pad). Returns button
 * press edges. The first poll of a pad, the first poll after a reconnect, and the first
 * poll after a different pad appears in a slot only record the state and emit nothing.
 */
export function pollPads(pads: readonly (PadLike | null | undefined)[] | null | undefined, memory: PadsMemory): { edges: ButtonEdge[]; memory: PadsMemory; connected: { index: number; id: string }[] } {
  const next: PadsMemory = {};
  const edges: ButtonEdge[] = [];
  const connected: { index: number; id: string }[] = [];
  (pads ?? []).forEach((pad, slot) => {
    if (!pad || pad.connected === false) return;
    const index = pad.index ?? slot;
    const key = index + ":" + (pad.id ?? "");
    const down = pressed(pad);
    next[index] = { key, down };
    connected.push({ index, id: pad.id ?? "" });
    const prev = memory[index];
    if (!prev || prev.key !== key) return;
    down.forEach((d, b) => {
      if (d && !prev.down[b]) edges.push({ pad: index, button: b });
    });
  });
  return { edges, memory: next, connected };
}
