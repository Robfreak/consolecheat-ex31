import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ACTIONS, DEFAULT_BINDINGS, bindKey, bindPad, codeLabel, padLabel, unbind, type BindResult } from "./bindings.ts";
import { domParse, exportJson, importAny, LSS_MAX_BYTES, type ImportResult } from "./io.ts";
import { fill, type Copy } from "./messages.ts";
import { SEGMENTS_MAX, TITLE_MAX, editSegments, isNewPb, rows, rtaAt, igtAt, sumOfBest, pbTime, type ActionId, type Mode, type TimerState } from "./run.ts";
import { deltaClass, formatDelta, formatTime } from "./time.ts";
import { useTimer, type Change, type PadCapture } from "./useTimer.ts";

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function fileName(game: string, category: string): string {
  const slug = (game + " " + category)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return "splits" + (slug ? "-" + slug : "") + ".json";
}

/** Text for the aria-live region after an action. */
export function announce(text: Copy, c: Change, mode: Mode): string {
  const { event, before, after } = c;
  const segName = (i: number) => before.layout.segments[i]?.name || fill(text.segmentDefault, { n: i + 1 });
  switch (event) {
    case "started":
      return text.evStarted;
    case "split": {
      const i = before.run.index;
      const t = (mode === "igt" ? after.run.igtSplits : after.run.splits)[i];
      const r = rows(after, mode, 0)[i];
      return fill(text.evSplit, { name: segName(i), time: formatTime(t), delta: formatDelta(r?.delta ?? null) }).trim() + (r?.gold ? " " + text.evGold : "");
    }
    case "finished": {
      const end = mode === "igt" ? after.run.endIgt : after.run.endRta;
      return fill(text.evFinished, { time: formatTime(end) }) + (isNewPb(after, mode) ? " " + text.newPb : "");
    }
    case "skipped":
      return fill(text.evSkipped, { name: segName(before.run.index) });
    case "undone":
      return text.evUndone;
    case "resetAsk":
      return text.evResetAsk;
    case "reset":
      if (before.run.status === "running") return text.evResetAborted;
      return isNewPb(before, "rta") || (before.igtEnabled && isNewPb(before, "igt")) ? text.evResetPb : text.evResetFinished;
    case "igtPaused":
      return text.evIgtPaused;
    case "igtResumed":
      return text.evIgtResumed;
    default:
      return "";
  }
}

function blurOnMouse(event: ReactMouseEvent<HTMLButtonElement>) {
  // Mouse clicks leave no focus on the button, so the next Space goes to the timer.
  // Keyboard activation (detail 0) keeps the focus where it is.
  if (event.detail > 0) event.currentTarget.blur();
}

function TimeTable({ text, timer, mode, now, big = false }: { text: Copy; timer: TimerState; mode: Mode; now: number; big?: boolean }) {
  const list = rows(timer, mode, now);
  return (
    <table className={"split-table w-full" + (big ? " is-big" : "")} data-testid="split-table">
      <thead className={big ? "sr-only" : ""}>
        <tr>
          <th scope="col" className="text-left">{text.colSegment}</th>
          <th scope="col" className="text-right">{text.colDelta}</th>
          <th scope="col" className={"text-right" + (big ? "" : " max-sm:hidden")}>{text.colSeg}</th>
          <th scope="col" className="text-right">{text.colTime}</th>
        </tr>
      </thead>
      <tbody>
        {list.map((r, i) => {
          const cls = r.gold ? "gold" : r.live !== null ? "behind" : deltaClass(r.delta);
          return (
            <tr key={i} data-testid={"row-" + i} data-state={r.skipped ? "skipped" : r.current ? "current" : r.time !== null ? "done" : "open"} data-delta={cls ?? ""} aria-current={r.current ? "step" : undefined} className={r.current ? "is-current" : ""}>
              <th scope="row" className="split-name text-left font-medium">{r.name || fill(text.segmentDefault, { n: i + 1 })}</th>
              <td className={"text-right tabular-nums delta-" + (cls ?? "none")} data-testid={"delta-" + i}>
                {r.skipped ? <span className="text-subtle">{text.skippedMark}</span> : r.live !== null ? formatDelta(r.live) : formatDelta(r.delta)}
                {r.gold ? <span className="sr-only">{" " + text.goldMark}</span> : null}
                {cls === "ahead" ? <span className="sr-only">{" " + text.aheadMark}</span> : cls === "behind" ? <span className="sr-only">{" " + text.behindMark}</span> : null}
              </td>
              <td className={"text-right tabular-nums text-muted" + (big ? "" : " max-sm:hidden")} data-testid={"seg-" + i} title={r.merged ? text.mergedTitle : undefined}>
                {r.segment !== null ? formatTime(r.segment) + (r.merged ? " *" : "") : ""}
                {r.merged ? <span className="sr-only">{" " + text.mergedMark}</span> : null}
              </td>
              <td className="text-right tabular-nums" data-testid={"time-" + i}>
                {r.time !== null ? formatTime(r.time) : formatTime(r.pb, "—")}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function mainClass(timer: TimerState, mode: Mode, now: number): string {
  if (timer.run.status === "finished") return isNewPb(timer, mode) ? "gold" : "behind";
  if (timer.run.status !== "running") return "";
  const list = rows(timer, mode, now);
  const cur = list[timer.run.index];
  if (cur?.live !== null && cur?.live !== undefined) return "behind";
  for (let i = timer.run.index - 1; i >= 0; i -= 1) if (list[i].delta !== null) return (list[i].delta as number) < 0 ? "ahead" : "behind";
  return "";
}

export type OverlayOptions = { bg: "green" | "transparent" | "dark"; pads: boolean };

export function readOverlay(search: string): OverlayOptions | null {
  const p = new URLSearchParams(search);
  if (p.get("overlay") !== "1") return null;
  const bg = p.get("bg");
  return { bg: bg === "transparent" || bg === "dark" ? bg : "green", pads: p.get("pad") === "1" };
}

/** OBS browser source: display only, large font, no controls. Keys still act on the same state. */
export function Overlay({ text, options }: { text: Copy; options: OverlayOptions }) {
  const { model, now } = useTimer({ pads: options.pads });
  const t = model.timer;
  const mode: Mode = model.settings.compare === "igt" && model.settings.igt ? "igt" : "rta";
  const main = mode === "igt" ? igtAt(t, now) : rtaAt(t, now);
  const title = [t.layout.game, t.layout.category].filter(Boolean).join(" · ");
  return (
    <main className={"overlay overlay-" + options.bg} data-testid="overlay" data-bg={options.bg}>
      {title ? <p className="overlay-title font-display">{title}</p> : null}
      <TimeTable text={text} timer={t} mode={mode} now={now} big />
      <p className={"overlay-time font-display tabular-nums main-" + mainClass(t, mode, now)} data-testid="overlay-time">
        {formatTime(main)}
      </p>
      {model.settings.igt ? (
        <p className="overlay-sub tabular-nums" data-testid="overlay-other">
          {(mode === "igt" ? "RTA " + formatTime(rtaAt(t, now)) : "IGT " + formatTime(igtAt(t, now))) + (t.run.igtPausedAt !== null && t.run.status === "running" ? " · " + text.igtPausedBadge : "")}
        </p>
      ) : null}
      <p className="overlay-sub tabular-nums">
        {text.sobLabel + " " + formatTime(sumOfBest(t.layout, mode)) + " · " + text.pbLabel + " " + formatTime(pbTime(t.layout, mode))}
      </p>
    </main>
  );
}

type Preview = { result: Extract<ImportResult, { ok: true }>; name: string } | null;

export function Splits({ text, generation }: { text: Copy; generation: number }) {
  const [live, setLive] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [capture, setCapture] = useState<{ action: ActionId; what: "key" | "pad" } | null>(null);
  const [bindMsg, setBindMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const keyCaptureRef = useRef(false);
  const padCaptureRef = useRef<PadCapture>(null);
  const modeRef = useRef<Mode>("rta");
  const fileRef = useRef<HTMLInputElement>(null);

  const timer = useTimer({
    generation,
    pads: true,
    keyCaptureRef,
    padCaptureRef,
    onChange: (c) => {
      const msg = announce(text, c, modeRef.current);
      if (msg) setLive(msg);
      if (c.after.run.status !== "running") setConfirmReset(false);
    },
  });
  const { model, now, pads, loadStatus, act, resetConfirmed, setSettings, setLayout, setTitle } = timer;
  const t = model.timer;
  const s = model.settings;
  const mode: Mode = s.compare === "igt" && s.igt ? "igt" : "rta";
  modeRef.current = mode;
  const idle = t.run.status === "idle";
  const running = t.run.status === "running";
  const actionName = (a: ActionId) => text.actions[a];

  function finishBind(res: BindResult, action: ActionId, label: string) {
    if (res.ok) {
      setSettings((cur) => ({ ...cur, bindings: res.bindings }));
      setBindMsg({ ok: true, text: fill(text.bindSaved, { action: actionName(action), key: label }) });
    } else if (res.reason === "conflict" && res.with) setBindMsg({ ok: false, text: fill(text.bindConflict, { action: actionName(res.with) }) });
    else setBindMsg({ ok: false, text: text.bindReserved });
  }

  // Key/pad capture for rebinding.
  useEffect(() => {
    keyCaptureRef.current = capture?.what === "key" || capture?.what === "pad";
    if (!capture) {
      padCaptureRef.current = null;
      return;
    }
    const { action, what } = capture;
    function onKey(event: KeyboardEvent) {
      if (event.code === "Escape" || event.key === "Escape") {
        event.preventDefault();
        setCapture(null);
        setBindMsg({ ok: true, text: text.bindCancelled });
        return;
      }
      if (what !== "key") return;
      if (event.code === "Tab") {
        setCapture(null);
        setBindMsg({ ok: false, text: text.bindReserved });
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      finishBind(bindKey(model.settings.bindings, action, event.code), action, codeLabel(event.code, text.space));
      setCapture(null);
    }
    padCaptureRef.current =
      what === "pad"
        ? (button: number) => {
            finishBind(bindPad(model.settings.bindings, action, button), action, padLabel(button));
            setCapture(null);
          }
        : null;
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      padCaptureRef.current = null;
      keyCaptureRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capture]);

  const sob = sumOfBest(t.layout, mode);
  const pb = pbTime(t.layout, mode);
  const rta = rtaAt(t, now);
  const igt = igtAt(t, now);
  const main = mode === "igt" ? igt : rta;
  const lastDone = useMemo(() => {
    const list = rows(t, mode, now);
    for (let i = Math.min(t.run.index, list.length) - 1; i >= 0; i -= 1) if (list[i].segment !== null) return list[i].segment;
    return null;
  }, [t, mode, now]);

  async function onFile(file: File | undefined) {
    setPreview(null);
    setImportMsg(null);
    if (!file) return;
    if (file.size > LSS_MAX_BYTES) {
      setImportMsg({ ok: false, text: text.issues.size });
      return;
    }
    let content = "";
    try {
      content = await file.text();
    } catch {
      setImportMsg({ ok: false, text: text.issues.read });
      return;
    }
    const res = importAny(content, domParse);
    if (!res.ok) {
      setImportMsg({ ok: false, text: text.issues[res.error] + (res.detail && /^\d+$/.test(res.detail) ? " (" + fill(text.issueAt, { n: res.detail }) + ")" : "") });
      return;
    }
    setPreview({ result: res, name: file.name });
  }

  function applyPreview() {
    if (!preview) return;
    if (!setLayout(() => preview.result.layout)) {
      setImportMsg({ ok: false, text: text.importLocked });
      return;
    }
    setPreview(null);
    if (fileRef.current) fileRef.current.value = "";
    setImportMsg({ ok: true, text: text.importDone });
  }

  const base = typeof location !== "undefined" ? location.pathname : "/";
  const previewLayout = preview?.result.layout;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <div className="panel min-w-0 rounded-xl p-4 sm:p-6" data-testid="timer-panel">
        {loadStatus === "corrupt" ? (
          <p className="notice-warn mb-3 text-sm" role="alert" data-testid="storage-corrupt">{text.storageCorrupt}</p>
        ) : loadStatus === "blocked" ? (
          <p className="notice-warn mb-3 text-sm" role="alert" data-testid="storage-blocked">{text.storageBlocked}</p>
        ) : null}
        <p className="text-sm text-muted" data-testid="run-title">
          {[t.layout.game || text.untitled, t.layout.category].filter(Boolean).join(" · ")}
        </p>
        <p className="text-xs text-subtle" data-testid="attempts">{fill(text.attempts, { n: t.layout.attempts, m: t.layout.completed })}</p>
        <TimeTable text={text} timer={t} mode={mode} now={now} />
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-subtle">{mode === "igt" ? text.igt : text.rta}</p>
            <p className={"timer-main font-display tabular-nums main-" + mainClass(t, mode, now)} data-testid="timer-main" role="timer" aria-live="off">
              {formatTime(main)}
            </p>
          </div>
          <div className="text-right text-sm tabular-nums text-muted">
            {s.igt ? <p data-testid="timer-rta">{text.rta + ": " + formatTime(rta)}</p> : null}
            {s.igt ? (
              <p data-testid="timer-igt">
                {text.igt + ": " + formatTime(igt)}
                {running && t.run.igtPausedAt !== null ? <span className="badge-warn ml-2" data-testid="igt-paused">{text.igtPausedBadge}</span> : null}
              </p>
            ) : null}
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-subtle">{text.prevSegLabel}</dt>
            <dd className="tabular-nums" data-testid="prev-seg">{formatTime(lastDone)}</dd>
          </div>
          <div>
            <dt className="text-subtle">{text.sobLabel}</dt>
            <dd className="tabular-nums" data-testid="sob">{formatTime(sob)}</dd>
          </div>
          <div>
            <dt className="text-subtle">{text.pbLabel}</dt>
            <dd className="tabular-nums" data-testid="pb">{formatTime(pb)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted" data-testid="status">
          {idle ? text.statusIdle : running ? fill(text.statusRunning, { n: t.layout.attempts, i: t.run.index + 1, total: t.layout.segments.length }) : text.statusFinished}
          {t.run.status === "finished" && isNewPb(t, mode) ? " " + text.newPb : ""}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary min-w-28" data-testid="act-split" onClick={(e) => { blurOnMouse(e); act("split"); }} disabled={t.run.status === "finished"}>
            {idle ? text.actStart : text.actions.split}
          </button>
          <button type="button" className="btn btn-ghost" data-testid="act-undo" onClick={(e) => { blurOnMouse(e); act("undo"); }} disabled={idle || t.run.undo.length === 0}>
            {text.actions.undo}
          </button>
          <button type="button" className="btn btn-ghost" data-testid="act-skip" onClick={(e) => { blurOnMouse(e); act("skip"); }} disabled={!running || t.run.index >= t.layout.segments.length - 1}>
            {text.actions.skip}
          </button>
          {s.igt ? (
            <button type="button" className="btn btn-ghost" data-testid="act-pause" aria-pressed={running && t.run.igtPausedAt !== null} onClick={(e) => { blurOnMouse(e); act("pause"); }} disabled={!running}>
              {running && t.run.igtPausedAt !== null ? text.actResume : text.actions.pause}
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-bad"
            data-testid="act-reset"
            disabled={idle}
            onClick={(e) => {
              blurOnMouse(e);
              if (running) setConfirmReset(true);
              else act("reset");
            }}
          >
            {text.actions.reset}
          </button>
        </div>
        {confirmReset && running ? (
          <div role="alertdialog" aria-labelledby="reset-ask" className="mt-3 rounded-lg border border-line p-3" data-testid="reset-dialog">
            <p id="reset-ask" className="text-sm">{text.resetConfirm}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn btn-bad" data-testid="reset-yes" autoFocus onClick={() => { setConfirmReset(false); resetConfirmed(); }}>
                {text.resetConfirmYes}
              </button>
              <button type="button" className="btn btn-ghost" data-testid="reset-no" onClick={() => setConfirmReset(false)}>
                {text.resetConfirmNo}
              </button>
            </div>
          </div>
        ) : null}
        <p className="sr-only" aria-live="polite" data-testid="live">{live}</p>
        <p className="mt-2 min-h-5 text-sm text-muted" aria-hidden="true" data-testid="live-visible">{live}</p>
      </div>

      <div className="grid min-w-0 content-start gap-6">
        <section className="panel min-w-0 rounded-xl p-4 sm:p-6" aria-labelledby="settings-h">
          <h3 id="settings-h" className="font-display text-lg font-semibold">{text.settingsHeading}</h3>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-4" data-testid="igt-toggle" checked={s.igt} disabled={!idle} onChange={(e) => { const on = e.target.checked; setSettings((cur) => ({ ...cur, igt: on, compare: on ? cur.compare : "rta" })); }} />
            <span>{text.igtToggle}</span>
          </label>
          <p className="mt-1 text-xs text-subtle">{text.igtHint}</p>
          {!idle ? <p className="mt-1 text-xs text-subtle">{text.lockedRunning}</p> : null}
          <label className="mt-3 block text-sm" htmlFor="compare">{text.compareLabel}</label>
          <select id="compare" className="field mt-1" data-testid="compare" value={mode} onChange={(e) => { const v = e.target.value === "igt" ? "igt" : "rta"; setSettings((cur) => ({ ...cur, compare: v })); }}>
            <option value="rta">{text.compareRta}</option>
            {s.igt ? <option value="igt">{text.compareIgt}</option> : null}
          </select>

          <h4 className="mt-5 font-display text-base font-semibold">{text.bindingsHeading}</h4>
          <div className="mt-2 overflow-x-auto">
            <table className="bind-table w-full text-sm">
              <thead>
                <tr>
                  <th scope="col" className="text-left">{text.bindingAction}</th>
                  <th scope="col" className="text-left">{text.bindingKey}</th>
                  <th scope="col" className="text-left">{text.bindingPad}</th>
                </tr>
              </thead>
              <tbody>
                {ACTIONS.map((a) => (
                  <tr key={a}>
                    <th scope="row" className="text-left font-medium">{actionName(a)}</th>
                    <td>
                      <div className="flex flex-wrap items-center gap-1">
                        <button type="button" className="chip" data-testid={"bind-key-" + a} aria-pressed={capture?.action === a && capture.what === "key"} aria-label={fill(text.bindKey, { action: actionName(a) }) + ": " + codeLabel(s.bindings[a].key, text.space)} disabled={running} onClick={() => { setBindMsg(null); setCapture({ action: a, what: "key" }); }}>
                          {capture?.action === a && capture.what === "key" ? "…" : codeLabel(s.bindings[a].key, text.space)}
                        </button>
                        {s.bindings[a].key !== null ? (
                          <button type="button" className="chip" aria-label={fill(text.bindClearKey, { action: actionName(a) })} disabled={running} onClick={() => setSettings((cur) => ({ ...cur, bindings: unbind(cur.bindings, a, "key") }))}>
                            ×
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1">
                        <button type="button" className="chip" data-testid={"bind-pad-" + a} aria-pressed={capture?.action === a && capture.what === "pad"} aria-label={fill(text.bindPad, { action: actionName(a) }) + ": " + padLabel(s.bindings[a].pad)} disabled={running} onClick={() => { setBindMsg(null); setCapture({ action: a, what: "pad" }); }}>
                          {capture?.action === a && capture.what === "pad" ? "…" : padLabel(s.bindings[a].pad)}
                        </button>
                        {s.bindings[a].pad !== null ? (
                          <button type="button" className="chip" aria-label={fill(text.bindClearPad, { action: actionName(a) })} disabled={running} onClick={() => setSettings((cur) => ({ ...cur, bindings: unbind(cur.bindings, a, "pad") }))}>
                            ×
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {capture ? <p className="mt-2 text-sm notice-warn" data-testid="bind-capture">{capture.what === "key" ? text.bindPress : text.bindPadPress}</p> : null}
          {bindMsg ? (
            <p className={"mt-2 text-sm " + (bindMsg.ok ? "notice-ok" : "notice-bad")} role={bindMsg.ok ? "status" : "alert"} data-testid="bind-msg">{bindMsg.text}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-ghost" data-testid="bind-defaults" disabled={running} onClick={() => { setSettings((cur) => ({ ...cur, bindings: structuredClone(DEFAULT_BINDINGS) })); setBindMsg(null); }}>
              {text.bindDefaults}
            </button>
          </div>
          <p className="mt-2 text-xs text-subtle" data-testid="pads">
            {pads.length ? fill(text.padList, { list: pads.map((p) => p.index + 1 + ": " + p.id.slice(0, 40)).join(", ") }) : text.padNone}
          </p>
        </section>

        <section className="panel min-w-0 rounded-xl p-4 sm:p-6" aria-labelledby="editor-h">
          <h3 id="editor-h" className="font-display text-lg font-semibold">{text.editorHeading}</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              {text.gameLabel}
              <input className="field mt-1" data-testid="game" maxLength={TITLE_MAX} value={t.layout.game} onChange={(e) => setTitle(e.target.value.slice(0, TITLE_MAX), t.layout.category)} />
            </label>
            <label className="block text-sm">
              {text.categoryLabel}
              <input className="field mt-1" data-testid="category" maxLength={TITLE_MAX} value={t.layout.category} onChange={(e) => setTitle(t.layout.game, e.target.value.slice(0, TITLE_MAX))} />
            </label>
          </div>
          <fieldset disabled={!idle} className="mt-3 min-w-0">
            <legend className="sr-only">{text.editorHeading}</legend>
            {!idle ? <p className="text-xs text-subtle">{text.lockedRunning}</p> : null}
            <ol className="grid gap-2">
              {t.layout.segments.map((seg, i) => (
                <li key={i} className="flex min-w-0 items-center gap-1">
                  <span className="w-6 shrink-0 text-right text-xs text-subtle">{i + 1}</span>
                  <input className="field min-w-0 flex-1" data-testid={"seg-name-" + i} aria-label={fill(text.segmentName, { n: i + 1 })} maxLength={60} value={seg.name} onChange={(e) => setLayout((l) => editSegments(l, { kind: "rename", index: i, name: e.target.value }))} />
                  <button type="button" className="btn btn-ghost shrink-0 px-2" data-testid={"seg-up-" + i} aria-label={fill(text.moveUp, { n: i + 1 })} disabled={i === 0} onClick={() => setLayout((l) => editSegments(l, { kind: "move", from: i, to: i - 1 }))}>↑</button>
                  <button type="button" className="btn btn-ghost shrink-0 px-2" data-testid={"seg-down-" + i} aria-label={fill(text.moveDown, { n: i + 1 })} disabled={i === t.layout.segments.length - 1} onClick={() => setLayout((l) => editSegments(l, { kind: "move", from: i, to: i + 1 }))}>↓</button>
                  <button type="button" className="btn btn-bad shrink-0 px-2" data-testid={"seg-remove-" + i} aria-label={fill(text.removeSegment, { n: i + 1 })} disabled={t.layout.segments.length <= 1} onClick={() => setLayout((l) => editSegments(l, { kind: "remove", index: i }))}>×</button>
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn-ghost mt-3" data-testid="seg-add" disabled={t.layout.segments.length >= SEGMENTS_MAX} onClick={() => setLayout((l) => editSegments(l, { kind: "add", name: fill(text.segmentDefault, { n: l.segments.length + 1 }) }))}>
              {text.addSegment}
            </button>
          </fieldset>
          <p className="mt-2 text-xs text-subtle">{text.editorNote}</p>
        </section>

        <section className="panel min-w-0 rounded-xl p-4 sm:p-6" aria-labelledby="io-h">
          <h3 id="io-h" className="font-display text-lg font-semibold">{text.ioHeading}</h3>
          <button type="button" className="btn btn-ghost mt-3" data-testid="export" onClick={() => download(fileName(t.layout.game, t.layout.category), exportJson(t.layout))}>
            {text.exportJson}
          </button>
          <label className="mt-3 block text-sm" htmlFor="import-file">{text.importLabel}</label>
          <input id="import-file" ref={fileRef} type="file" accept=".json,.lss,application/json,application/xml,text/xml" className="mt-1 block w-full max-w-full text-sm" data-testid="import-file" onChange={(e) => void onFile(e.target.files?.[0])} />
          <p className="mt-1 text-xs text-subtle">{text.importHint}</p>
          {importMsg ? (
            <p className={"mt-2 text-sm " + (importMsg.ok ? "notice-ok" : "notice-bad")} role={importMsg.ok ? "status" : "alert"} data-testid={importMsg.ok ? "import-ok" : "import-error"}>{importMsg.text}</p>
          ) : null}
          {preview && previewLayout ? (
            <div className="mt-3 rounded-lg border border-line p-3" data-testid="preview" role="region" aria-label={text.previewTitle}>
              <p className="text-sm font-semibold">{text.previewTitle}</p>
              <p className="mt-1 text-sm" data-testid="preview-text">
                {fill(text.previewText, { game: previewLayout.game || text.untitled, category: previewLayout.category || "—", n: previewLayout.segments.length, pb: formatTime(pbTime(previewLayout, "rta")), sob: formatTime(sumOfBest(previewLayout, "rta")) })}
              </p>
              <p className="text-xs text-subtle">{fill(text.previewSource, { source: preview.result.source === "lss" ? "LiveSplit (.lss) · " + preview.name : "JSON · " + preview.name })}</p>
              {preview.result.warnings.map((w) => (
                <p key={w} className="notice-warn mt-1 text-xs" data-testid={"preview-warn-" + w}>{w === "pbDropped" ? text.warnPbDropped : text.warnTimes}</p>
              ))}
              <ol className="mt-2 max-h-48 overflow-auto text-xs" data-testid="preview-list">
                {previewLayout.segments.map((seg, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span className="min-w-0 truncate">{i + 1 + ". " + (seg.name || fill(text.segmentDefault, { n: i + 1 }))}</span>
                    <span className="tabular-nums">{formatTime(seg.pb)}</span>
                  </li>
                ))}
              </ol>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary" data-testid="preview-apply" disabled={!idle} onClick={applyPreview}>{text.previewApply}</button>
                <button type="button" className="btn btn-ghost" data-testid="preview-cancel" onClick={() => { setPreview(null); if (fileRef.current) fileRef.current.value = ""; }}>{text.previewCancel}</button>
              </div>
              {!idle ? <p className="mt-1 text-xs text-subtle">{text.importLocked}</p> : null}
            </div>
          ) : null}
        </section>

        <section className="panel min-w-0 rounded-xl p-4 sm:p-6" aria-labelledby="overlay-h">
          <h3 id="overlay-h" className="font-display text-lg font-semibold">{text.overlayHeading}</h3>
          <p className="mt-2 text-sm text-muted">{text.overlayText}</p>
          <ul className="mt-2 grid gap-1 text-sm">
            {(["green", "transparent", "dark"] as const).map((bg) => (
              <li key={bg} className="min-w-0">
                <a className="underline" data-testid={"overlay-link-" + bg} href={base + "?overlay=1&bg=" + bg} target="_blank" rel="noopener">
                  {bg === "green" ? text.overlayGreen : bg === "transparent" ? text.overlayTransparent : text.overlayDark}
                </a>
                <code className="ml-2 break-all text-xs text-subtle">{"?overlay=1&bg=" + bg}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
