// Text formatting shared by every view. Pure.
//
// Sizes are 1024-based, like the CLI, the planner's targets and the query
// language, so a number typed into one part of the app matches the number shown
// in another. BASE is the single place to change that.
export const BASE = 1024;
const UNITS = ["bytes", "KB", "MB", "GB", "TB", "PB"];

/** Split a byte count for display: { value: "4.2", unit: "GB" }. */
export function sizeParts(bytes) {
  let value = Number(bytes) || 0;
  let unit = 0;
  // Move up a unit early enough that rounding never prints "1024 MB".
  while (Math.abs(value) >= BASE - 0.5 && unit < UNITS.length - 1) {
    value /= BASE;
    unit += 1;
  }
  const digits = unit === 0 || Math.abs(value) >= 99.95 ? 0 : 1;
  let text = value.toFixed(digits);
  if (digits && text.endsWith(".0") && unit < 3) text = text.slice(0, -2);
  return { value: text, unit: unit === 0 && Math.abs(value) === 1 ? "byte" : UNITS[unit] };
}

/** "4.2 GB" */
export function human(bytes) {
  const { value, unit } = sizeParts(bytes);
  return `${value} ${unit}`;
}

/** "+4.2 GB", "−310 MB", "no change" */
export function signed(bytes) {
  const value = Number(bytes) || 0;
  if (!value) return "no change";
  return `${value > 0 ? "+" : "−"}${human(Math.abs(value))}`;
}

export function count(value) {
  return (Number(value) || 0).toLocaleString();
}

/** plural(3, "item") -> "3 items"; plural(2, "copy", "copies") -> "2 copies" */
export function plural(value, one, many = `${one}s`) {
  return `${count(value)} ${Number(value) === 1 ? one : many}`;
}

/** Age of a unix-seconds timestamp: "today", "12 days", "5 months", "2 years". */
export function age(mtime, now = Date.now() / 1000) {
  if (!mtime) return "";
  const days = Math.max(0, Math.floor((now - Number(mtime)) / 86400));
  if (days < 1) return "today";
  if (days < 60) return plural(days, "day");
  if (days < 730) return plural(Math.round(days / 30.4), "month");
  return plural(Math.floor(days / 365), "year");
}

/** Date from unix milliseconds: "Dec 23, 2026, 5:22 PM". */
export function dateTime(ms) {
  const date = new Date(Number(ms) || 0);
  return date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

export function duration(ms) {
  const seconds = (Number(ms) || 0) / 1000;
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} sec`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} sec`;
}

/** Replace the home folder with ~ for display only. Never send the result back. */
export function tildify(path, home) {
  const value = String(path || "");
  if (!home) return value;
  if (value === home) return "~";
  return value.startsWith(`${home}/`) || value.startsWith(`${home}\\`) ? `~${value.slice(home.length)}` : value;
}

export function baseName(path) {
  const parts = String(path || "").split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(path || "");
}

export function dirName(path) {
  const value = String(path || "").replace(/[\\/]+$/, "");
  const at = Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\"));
  return at > 0 ? value.slice(0, at) : value.slice(0, 1);
}
