// Time formatting and parsing.

const MINUS = "\u2212";

function pad(n: number, w = 2): string {
  return String(n).padStart(w, "0");
}

/** m:ss.cc or h:mm:ss.cc (centiseconds, truncated like a stopwatch). */
export function formatTime(ms: number | null | undefined, empty = "—"): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return empty;
  const neg = ms < 0;
  const cs = Math.floor(Math.abs(ms) / 10);
  const c = cs % 100;
  const sec = Math.floor(cs / 100) % 60;
  const min = Math.floor(cs / 6000) % 60;
  const h = Math.floor(cs / 360000);
  const body = h ? h + ":" + pad(min) + ":" + pad(sec) + "." + pad(c) : min + ":" + pad(sec) + "." + pad(c);
  return (neg ? MINUS : "") + body;
}

/** Delta with sign and one decimal: +1.2, −0.4, +1:02.3. Zero shows ±0.0. */
export function formatDelta(ms: number | null | undefined, empty = ""): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return empty;
  const ds = Math.floor(Math.abs(ms) / 100);
  const sign = ms > 0 && ds > 0 ? "+" : ms < 0 && ds > 0 ? MINUS : "±";
  const d = ds % 10;
  const sec = Math.floor(ds / 10);
  if (sec < 60) return sign + sec + "." + d;
  const m = Math.floor(sec / 60);
  if (m < 60) return sign + m + ":" + pad(sec % 60) + "." + d;
  return sign + Math.floor(m / 60) + ":" + pad(m % 60) + ":" + pad(sec % 60) + "." + d;
}

/** "ahead" | "behind" | "even" for colouring a delta. */
export function deltaClass(ms: number | null): "ahead" | "behind" | "even" | null {
  if (ms === null) return null;
  if (Math.abs(ms) < 100) return "even";
  return ms < 0 ? "ahead" : "behind";
}

/** Parses a LiveSplit time "[d.]hh:mm:ss[.fffffff]" into ms, or null. */
export function parseLssTime(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const m = /^\s*(-)?(?:(\d+)\.)?(\d{1,2}):(\d{1,2}):(\d{1,2})(?:\.(\d{1,9}))?\s*$/.exec(value);
  if (!m) return null;
  const [, neg, d, h, min, sec, frac] = m;
  if (Number(min) > 59 || Number(sec) > 59) return null;
  const ms = ((Number(d ?? 0) * 24 + Number(h)) * 60 + Number(min)) * 60000 + Number(sec) * 1000 + (frac ? Math.round(Number("0." + frac) * 1000) : 0);
  return neg ? null : ms;
}
