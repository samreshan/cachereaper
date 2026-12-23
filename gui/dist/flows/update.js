// App updates and the support card.
//
// Looking for an update is automatic when the setting allows it. Installing one
// never is: it replaces the app, so it always waits for a click.
//
// One small state object is shared by the sidebar card, the notes sheet and the
// Settings pane, so they can never disagree about a download.
import { human } from "../core/format.js";
import { updateGaveUp } from "../core/closing.js";
import { errorText } from "../core/ipc.js";

const listeners = new Set();
let shared = null; // ctx from initUpdates, for the sidebar card
let checking = null;
let progressBound = null;
let dismissed = false; // "Later" lasts until the app is opened again
let supportShown = false;
let supportTimer = 0;
let drawn = ""; // what the sidebar card shows now
let drawnSync = null;

/**
 * status: "idle" | "checking" | "current" | "available" | "installing"
 * info: { version, current, notes } once an update is found
 * progress: { downloaded, total } while installing
 */
export const updates = {
  state: { status: "idle", info: null, progress: null, error: "", checkedAt: 0 },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

function set(patch) {
  Object.assign(updates.state, patch);
  drawNotice();
  for (const fn of [...listeners]) fn(updates.state);
}

/** "Downloading 42%", or the amount when the server does not say how much there is. */
export function progressLabel(progress) {
  if (!progress) return "Starting download";
  const { downloaded = 0, total } = progress;
  if (!total) return `Downloading ${human(downloaded)}`;
  return downloaded >= total ? "Installing" : `Downloading ${Math.floor((downloaded / total) * 100)}%`;
}
export const progressValue = (progress) => (progress?.total ? Math.min(1, progress.downloaded / progress.total) : null);

/**
 * Look for a newer version.
 * manual: the person asked, so say so when there is nothing or it failed.
 * quiet: the caller shows the outcome itself (the Settings pane).
 */
export async function checkForUpdate(ctx, { manual = false, quiet = false } = {}) {
  if (updates.state.status === "installing") return updates.state.info;
  if (manual) dismissed = false;
  if (!checking) {
    const before = updates.state.info ? "available" : updates.state.status === "current" ? "current" : "idle";
    set({ status: "checking", error: "" });
    checking = ctx.call("update_check").then((info) => {
      set({ status: info ? "available" : "current", info: info || null, checkedAt: Date.now() });
      return info || null;
    }).catch((error) => {
      console.error(error);
      set({ status: before, error: errorText(error) });
      throw error;
    }).finally(() => { checking = null; });
  }
  try {
    const info = await checking;
    if (manual && !quiet) {
      if (info) openNotes(ctx);
      else ctx.ui.toast("You have the newest version.", { tone: "success" });
    }
    return info;
  } catch (_) {
    // Being offline at launch is not news. The error is kept only for a manual check.
    if (!manual) set({ error: "" });
    else if (!quiet) ctx.ui.toast("Could not check for updates.", { tone: "error" });
    return null;
  }
}

/** Download, verify and install the waiting update. On success the app restarts. */
export async function installUpdate(ctx) {
  if (updates.state.status === "installing" || !updates.state.info) return;
  // Installing restarts the app, which must not happen in the middle of a delete.
  if (ctx.store.state.changing || ctx.store.state.closing) { ctx.ui.toast(ctx.scan.busyReason()); return; }
  ctx.store.state.updating = true;
  set({ status: "installing", progress: null, error: "" });
  try {
    progressBound = progressBound || ctx.listen("update-progress", (progress) => {
      if (updates.state.status === "installing") set({ progress });
    }).catch((error) => { progressBound = null; console.error(error); });
    await progressBound;
    await ctx.call("update_install");
  } catch (error) {
    const refused = ctx.scan.refusal(error);
    const message = errorText(error);
    if (!refused) console.error(error);
    ctx.store.state.updating = false;
    updateGaveUp();
    dismissed = false;
    set({ status: "available", progress: null, error: refused ? "" : message });
    ctx.ui.toast(refused || `Update failed: ${message}`, { tone: refused ? "info" : "error" });
  }
}

/** Release notes as plain elements. Understands headings, bullets and paragraphs only. */
export function notesBody(ui, notes) {
  const plain = (line) => line.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const blocks = [];
  for (const raw of String(notes || "").split(/\r?\n/)) {
    const line = raw.trim();
    const last = blocks[blocks.length - 1];
    if (!line) blocks.push(null);
    else if (/^#{1,6}\s/.test(line)) blocks.push(ui.h("h3", null, plain(line.replace(/^#+\s*/, ""))));
    else if (/^[-*]\s/.test(line)) {
      const item = ui.h("li", null, plain(line.slice(2)));
      if (last && last.tagName === "UL") last.append(item);
      else blocks.push(ui.h("ul", null, item));
    } else if (last && last.tagName === "UL" && /^\s/.test(raw)) last.lastChild.append(` ${plain(line)}`);
    else if (last && last.tagName === "P") last.append(` ${plain(line)}`);
    else blocks.push(ui.h("p", null, plain(line)));
  }
  return ui.h("div", { class: "update-notes selectable" }, blocks);
}

/** Install button that follows the download. Returns { nodes, sync }. */
function installControls(ctx, { size = "sm", label = "Install" } = {}) {
  const { ui } = ctx;
  const progress = ui.progressBar(null, "Update download");
  const install = ui.button({ label, variant: "primary", size, onClick: () => installUpdate(ctx) });
  progress.classList.add("update-progress");
  return {
    install, progress,
    sync() {
      const { status, progress: at } = updates.state;
      const busy = status === "installing";
      install.setBusy(busy, progressLabel(at));
      progress.hidden = !busy;
      progress.set(progressValue(at));
    },
  };
}

function openNotes(ctx) {
  const { ui } = ctx;
  const { info } = updates.state;
  if (!info) return;
  const controls = installControls(ctx, { size: "md", label: "Install and restart" });
  let sheet = null;
  const later = ui.button({ label: "Later", onClick: () => { dismissed = true; sheet.close(); drawNotice(); } });
  const sync = () => { controls.sync(); later.disabled = updates.state.status === "installing"; };
  const stop = updates.subscribe(sync);
  sheet = ui.sheet({
    title: `Version ${info.version}`,
    subtitle: `You have ${info.current}. The download is verified before it is installed.`,
    content: [notesBody(ui, info.notes || "No notes for this version."), controls.progress],
    actions: [later, controls.install],
    width: 480,
    onClose: stop,
  });
  sync();
}

// ---------------------------------------------------------------------------
// sidebar card: one at a time, and an update goes first
// ---------------------------------------------------------------------------

function drawNotice() {
  if (!shared) return;
  const { status, info } = updates.state;
  const wantsUpdate = Boolean(info) && (status === "installing" || !dismissed);
  const next = wantsUpdate ? `update ${info.version}` : supportShown ? "support" : "";
  if (next !== drawn) {
    drawn = next;
    drawnSync = null;
    shared.shell.setNotice(wantsUpdate ? updateCard(shared) : supportShown ? supportCard(shared) : null);
  }
  drawnSync?.();
}

function updateCard(ctx) {
  const { ui } = ctx;
  const { h } = ui;
  const { info } = updates.state;
  const controls = installControls(ctx);
  const later = ui.button({ label: "Later", size: "sm", variant: "plain", onClick: () => { dismissed = true; drawNotice(); } });
  const news = h("button", { type: "button", class: "notice-link", onclick: () => openNotes(ctx) }, "What is new");
  drawnSync = () => {
    controls.sync();
    later.hidden = updates.state.status === "installing";
    news.hidden = later.hidden;
  };
  return h("section", { class: "notice-card", "aria-label": "Update available" },
    h("strong", null, `Version ${info.version} is ready`),
    news,
    controls.progress,
    h("div", { class: "notice-card-actions" }, controls.install, later));
}

function supportCard(ctx) {
  const { ui } = ctx;
  const { h } = ui;
  const link = (text, onclick) => h("button", { type: "button", class: "notice-link", onclick }, text);
  return h("section", { class: "notice-card", "aria-label": "Support CacheReaper" },
    h("strong", null, "Has this been useful?"),
    h("p", null, "Free and open source."),
    h("div", { class: "notice-card-actions" },
      ui.button({ label: "Buy me a coffee", size: "sm", onClick: () => followSupport(ctx, "coffee") }),
      ui.button({ label: "Star", tip: "Star on GitHub", ariaLabel: "Star on GitHub", size: "sm", onClick: () => followSupport(ctx, "github") })),
    h("div", { class: "notice-card-dismiss" }, link("Later", () => supportLater(ctx)), link("Do not show again", () => supportNever(ctx))));
}

/** Open a support page. destination: "coffee" | "github". */
export async function openSupport(ctx, destination) {
  try {
    await ctx.call("open_support_page", { destination });
    return true;
  } catch (error) {
    console.error(error);
    ctx.ui.toast(`Could not open the page: ${errorText(error)}`, { tone: "error" });
    return false;
  }
}

async function followSupport(ctx, destination) {
  // Following a link settles the question for good. The links in About stay.
  if (await openSupport(ctx, destination)) await supportNever(ctx);
}

async function supportLater(ctx) {
  try {
    const prompt = await ctx.call("support_prompt_later");
    hideSupport();
    queueSupport(ctx, prompt.next_at);
  } catch (error) { supportError(ctx, error); }
}

async function supportNever(ctx) {
  try {
    await ctx.call("support_prompt_never");
    hideSupport();
    queueSupport(ctx, null);
  } catch (error) { supportError(ctx, error); }
}

function hideSupport() {
  supportShown = false;
  drawNotice();
}

function supportError(ctx, error) {
  console.error(error);
  ctx.ui.toast("Could not save that choice.", { tone: "error" });
}

function queueSupport(ctx, nextAt) {
  clearTimeout(supportTimer);
  if (nextAt === null || nextAt === undefined) return;
  // setTimeout takes at most a 32-bit delay.
  supportTimer = setTimeout(() => checkSupport(ctx), Math.min(Math.max(1000, nextAt * 1000 - Date.now()), 2_147_000_000));
}

async function checkSupport(ctx) {
  try {
    const prompt = await ctx.call("support_prompt_status");
    supportShown = Boolean(prompt.show);
    drawNotice();
    queueSupport(ctx, prompt.show ? null : prompt.next_at);
  } catch (error) {
    // Never let this get in the way of the tool itself.
    console.error(error);
    hideSupport();
  }
}

/** Called once at launch. */
export function initUpdates(ctx, config) {
  shared = ctx;
  if (config.auto_update !== false) void checkForUpdate(ctx);
  void checkSupport(ctx);
}
