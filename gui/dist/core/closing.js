// A quit or an update that waits for file changes to finish. The backend holds
// it back and carries it out by itself (gui/src-tauri/src/closing.rs); this
// only says so, in one line that stays until the app is gone.
import { plural } from "./format.js";
import { listen } from "./ipc.js";
import { store } from "./store.js";
import { fill, h, spinner } from "./ui.js";

// A quit stops waiting when one item takes longer than the limit: that disk may
// never answer again. An update never interrupts anything, so it has no "or".
const WORDS = {
  quit: (limit) => `Finishing with your files first. CacheReaper will quit by itself when it is done, or when one item takes over ${limit}.`,
  quitUpdate: (limit) => `Finishing the update first. CacheReaper will quit by itself when it is done, or after ${limit}.`,
  update: () => "Finishing with your files first. CacheReaper will install the update and restart when it is done.",
};

let line = null;

function draw() {
  const { closing } = store.state;
  const words = closing && (closing.reason === "update" ? WORDS.update : closing.activity === "update" ? WORDS.quitUpdate : WORDS.quit);
  const text = words && words(plural(Math.max(1, Math.round((closing.limit || 300000) / 60000)), "minute"));
  line.classList.toggle("is-open", Boolean(text));
  const busy = text && spinner(14);
  if (busy) { busy.removeAttribute("role"); busy.setAttribute("aria-hidden", "true"); }
  fill(line, text && [busy, h("span", null, text)]);
}

/** Call before anything else at launch: a quit can come before the first scan. */
export function initClosing() {
  // In the page from the start, or a screen reader would miss its first words.
  line = h("div", { id: "closing", class: "closing-note glass", role: "status" });
  document.body.append(line);
  return listen("waiting-to-close", ({ reason, activity, limit_ms: limit } = {}) => {
    const now = store.state.closing;
    // Sent again for every attempt to close. A quit is final; an update never replaces it.
    if (now && (now.reason === "quit" || now.reason === reason)) return;
    store.set({ closing: { reason: reason === "update" ? "update" : "quit", activity, limit } }, "closing");
    draw();
  }).catch(console.error);
}

/** The update was not installed after all. A waiting quit stays. */
export function updateGaveUp() {
  if (store.state.closing?.reason !== "update") return;
  store.set({ closing: null }, "closing");
  draw();
}
