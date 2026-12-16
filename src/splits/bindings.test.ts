import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS, DEFAULT_BINDINGS, actionForPad, bindKey, bindPad, codeLabel, isFormControl, keyAction, pollPads, sanitizeBindings, unbind, type PadLike, type PadsMemory } from "./bindings.ts";

const pad = (index: number, id: string, pressed: number[] = []): PadLike => ({ index, id, connected: true, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });

test("default bindings have no conflicts", () => {
  const keys = ACTIONS.map((a) => DEFAULT_BINDINGS[a].key);
  const pads = ACTIONS.map((a) => DEFAULT_BINDINGS[a].pad);
  assert.equal(new Set(keys).size, ACTIONS.length);
  assert.equal(new Set(pads).size, ACTIONS.length);
  assert.deepEqual(sanitizeBindings(undefined), DEFAULT_BINDINGS);
});

test("rebinding rejects conflicts and reserved keys", () => {
  const c = bindKey(DEFAULT_BINDINGS, "undo", "Space");
  assert.deepEqual(c, { ok: false, reason: "conflict", with: "split" });
  for (const k of ["Tab", "Enter", "Escape", "ShiftLeft", "ControlRight", "AltLeft", "MetaLeft", "", "a b", 5 as unknown as string]) assert.equal(bindKey(DEFAULT_BINDINGS, "undo", k).ok, false, String(k));
  const ok = bindKey(DEFAULT_BINDINGS, "undo", "Backspace");
  assert.ok(ok.ok);
  assert.equal(ok.bindings.undo.key, "Backspace");
  assert.equal(DEFAULT_BINDINGS.undo.key, "KeyU", "no mutation");
  // Same key on the same action is fine.
  assert.ok(bindKey(DEFAULT_BINDINGS, "split", "Space").ok);
  assert.deepEqual(bindPad(DEFAULT_BINDINGS, "skip", 0), { ok: false, reason: "conflict", with: "split" });
  assert.equal(bindPad(DEFAULT_BINDINGS, "skip", 17).ok, false);
  assert.equal(bindPad(DEFAULT_BINDINGS, "skip", 1.5).ok, false);
  const p = bindPad(DEFAULT_BINDINGS, "skip", 5);
  assert.ok(p.ok);
  assert.equal(actionForPad(p.bindings, 5), "skip");
  assert.equal(actionForPad(p.bindings, 3), null);
  const u = unbind(DEFAULT_BINDINGS, "reset", "key");
  assert.equal(u.reset.key, null);
  assert.ok(bindKey(u, "split", "KeyR").ok, "freed key can be reused");
});

test("stored bindings are sanitized: duplicates and junk never produce a conflict", () => {
  const s = sanitizeBindings({ split: { key: "KeyA", pad: 4 }, undo: { key: "KeyA", pad: 4 }, skip: { key: "Tab", pad: 99 }, reset: { key: null, pad: null }, pause: "x" });
  assert.equal(s.split.key, "KeyA");
  assert.equal(s.undo.key, null);
  assert.equal(s.undo.pad, null);
  assert.equal(s.skip.key, "KeyS");
  assert.equal(s.skip.pad, 3);
  assert.equal(s.reset.key, null);
  assert.deepEqual(s.pause, DEFAULT_BINDINGS.pause);
  const keys = ACTIONS.map((a) => s[a].key).filter((k) => k !== null);
  assert.equal(new Set(keys).size, keys.length);
});

test("keyboard guards: form controls, modifiers, repeat and focused buttons", () => {
  const ev = (code: string, extra: Record<string, unknown> = {}) => ({ code, key: code === "Space" ? " " : code.replace(/^Key/, "").toLowerCase(), ...extra });
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space"), { tagName: "BODY" }), "split");
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyU"), null), "undo");
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyX"), null), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space"), { tagName: "INPUT", type: "text" }), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyS"), { tagName: "TEXTAREA" }), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyR"), { tagName: "SELECT" }), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyP"), { tagName: "DIV", isContentEditable: true }), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyR", { ctrlKey: true }), null), null, "Ctrl+R stays a browser reload");
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyS", { metaKey: true }), null), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space", { repeat: true }), null), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space"), { tagName: "BUTTON" }), null, "Space presses the focused button");
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space"), { tagName: "SUMMARY" }), null);
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("KeyU"), { tagName: "BUTTON" }), "undo", "other keys still work on a button");
  assert.equal(keyAction(DEFAULT_BINDINGS, ev("Space"), { tagName: "INPUT", type: "checkbox" }), "split");
  assert.equal(isFormControl({ tagName: "INPUT", type: "range" }), true);
  assert.equal(isFormControl({ tagName: "INPUT", type: "file" }), false);
  assert.equal(codeLabel("KeyU"), "U");
  assert.equal(codeLabel("Space", "Space"), "Space");
  assert.equal(codeLabel(null), "—");
});

test("pollPads: the first poll per pad, after a reconnect and on a pad change is inert", () => {
  let mem: PadsMemory = {};
  // Button already held while the page loads: nothing.
  let r = pollPads([pad(0, "A", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  // Still held: nothing (no auto-repeat).
  r = pollPads([pad(0, "A", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  // Release and press: one edge.
  mem = pollPads([pad(0, "A")], mem).memory;
  r = pollPads([pad(0, "A", [0])], mem);
  assert.deepEqual(r.edges, [{ pad: 0, button: 0 }]);
  mem = r.memory;
  // Disconnect, reconnect with the button held: the first poll after the reconnect is inert.
  mem = pollPads([null], mem).memory;
  r = pollPads([pad(0, "A", [0])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  // A different pad in the same slot: inert on its first poll.
  r = pollPads([pad(0, "B", [0, 1])], mem);
  assert.deepEqual(r.edges, []);
  mem = r.memory;
  r = pollPads([pad(0, "B", [0, 1, 3])], mem);
  assert.deepEqual(r.edges, [{ pad: 0, button: 3 }]);
  // Two pads tracked separately; analog triggers count above 0.5.
  mem = pollPads([pad(0, "A"), pad(1, "C")], {}).memory;
  const trig = pad(1, "C");
  trig.buttons = trig.buttons.map((b, i) => (i === 7 ? { pressed: false, value: 0.9 } : b));
  r = pollPads([pad(0, "A", [2]), trig], mem);
  assert.deepEqual(r.edges, [{ pad: 0, button: 2 }, { pad: 1, button: 7 }]);
  assert.deepEqual(r.connected.map((c) => c.id), ["A", "C"]);
  assert.deepEqual(pollPads(null, {}).edges, []);
});
