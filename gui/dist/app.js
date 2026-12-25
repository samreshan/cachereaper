// Boot, routing and keyboard. Views and flows are registered here once.
import { initClosing } from "./core/closing.js";
import { call, errorText, inTauri, isDemo, listen } from "./core/ipc.js";
import { config } from "./core/config.js";
import { contextMenu, copyText, FILE_MANAGER, pathMenuItems, reveal } from "./core/context.js";
import * as format from "./core/format.js";
import * as groups from "./core/groups.js";
import { icon } from "./core/icons.js";
import { scan } from "./core/scan.js";
import { selection } from "./core/selection.js";
import { createShell, TITLES, VIEW_IDS } from "./core/shell.js";
import { store } from "./core/store.js";
import { initTheme, theme } from "./core/theme.js";
import { tree } from "./core/tree.js";
import { closeTop, errorState, fill, h, hasModal, hasOverlay, initTooltips, ui } from "./core/ui.js";

import overview from "./views/overview.js";
import map from "./views/map.js";
import { apps, developer, system } from "./views/cleanup.js";
import { large, old } from "./views/files.js";
import duplicates from "./views/duplicates.js";
import folders from "./views/folders.js";
import leftovers from "./views/leftovers.js";
import planner from "./views/planner.js";
import history from "./views/history.js";
import settings from "./views/settings.js";
import { openClean } from "./flows/clean.js";
import { ensureAccess, openOnboarding } from "./flows/onboarding.js";
import { checkForUpdate, initUpdates } from "./flows/update.js";

const VIEWS = new Map([overview, map, apps, developer, system, folders, large, old, duplicates, leftovers, planner, history, settings].map((view) => [view.id, view]));
const host = document.getElementById("views");
const mounted = new Map(); // id -> { view, root, missed:Set }
let active = null;

function guard(work) {
  try {
    return work();
  } catch (error) {
    console.error(error);
    return undefined;
  }
}

function navigate(id, params = {}) {
  if (!VIEWS.has(id)) return;
  const same = active?.view.id === id;
  if (active && !same) {
    guard(() => active.view.hide?.());
    active.root.hidden = true;
    ctx.shell.setImmersive(false);
  }
  let entry = mounted.get(id);
  if (!entry) {
    const root = h("section", { class: "view", id: `view-${id}`, "aria-label": TITLES[id], tabindex: "-1" });
    entry = { view: VIEWS.get(id), root, missed: new Set() };
    mounted.set(id, entry);
    host.append(root);
    root.addEventListener("scroll", () => { if (active === entry) ctx.shell.setScrolled(root.scrollTop > 28); }, { passive: true });
    try {
      entry.view.mount(root, ctx);
    } catch (error) {
      console.error(error);
      fill(root, h("div", { class: "view-center" }, errorState({ title: "This section could not open", message: errorText(error) })));
    }
  }
  active = entry;
  entry.root.hidden = false;
  if (!same) {
    ctx.shell.showView(id);
    ctx.shell.setScrolled(entry.root.scrollTop > 28);
    entry.root.classList.remove("is-entering");
    void entry.root.offsetWidth;
    entry.root.classList.add("is-entering");
  }
  const missed = [...entry.missed];
  entry.missed.clear();
  for (const change of missed) guard(() => entry.view.update?.(change));
  store.set({ view: id }, "view");
  guard(() => entry.view.show?.(params));
}

const ctx = {
  store, call, listen, navigate, scan, selection, ui, icon, theme, tree, groups, config, format,
  human: format.human,
  reveal, copyText, contextMenu, pathMenuItems, fileManager: FILE_MANAGER,
  inTauri,
  flows: {
    clean: (options) => openClean(ctx, options),
    onboarding: (options) => openOnboarding(ctx, options),
    checkForUpdate: (options) => checkForUpdate(ctx, options),
  },
  shell: null,
};
ctx.shell = createShell({ navigate, onReview: () => ctx.flows.clean() });

// Only the visible view hears about changes. A hidden one gets each kind of
// change it missed, once, just before it is shown again.
store.subscribe((change) => {
  if (change === "view") return;
  const focused = active?.root.contains(document.activeElement);
  for (const entry of mounted.values()) {
    if (entry === active) guard(() => entry.view.update?.(change));
    else if (change !== "progress") entry.missed.add(change);
  }
  // Redrawing can remove the control in use. Keep the keyboard in this section.
  if (focused && document.activeElement === document.body) active.root.focus({ preventScroll: true });
});

const isTyping = (target) => target instanceof Element && target.matches("input:not([type=checkbox]), textarea, [contenteditable]");

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  const command = store.state.platform === "macos" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;

  if (event.key === "Escape") {
    if (closeTop()) { event.preventDefault(); return; }
    if (guard(() => active?.view.key?.(event))) { event.preventDefault(); return; }
    if (ctx.shell.isImmersive()) ctx.shell.setImmersive(false);
    else if (!isTyping(event.target)) selection.clear();
    return;
  }
  if (command && !event.altKey && !event.shiftKey) {
    const key = event.key.toLowerCase();
    // Always swallowed: the webview would reload the page and lose the scan.
    if (key === "r") {
      event.preventDefault();
      if (!hasModal()) scan.rescan();
      return;
    }
    if (hasModal()) return;
    if (key >= "1" && key <= "9") { event.preventDefault(); navigate(VIEW_IDS[Number(key) - 1]); return; }
    if (key === ",") { event.preventDefault(); navigate("settings"); return; }
    if (key === "f") {
      event.preventDefault();
      const field = document.querySelector("#toolbar [data-search]") || active?.root.querySelector("[data-search]");
      field?.focus();
      field?.select();
      return;
    }
  }
  if (hasOverlay() || isTyping(event.target)) return;
  if (guard(() => active?.view.key?.(event))) event.preventDefault();
});

// The webview's own menu offers Reload and Back, which would drop the scan.
document.addEventListener("contextmenu", (event) => { if (!isTyping(event.target)) event.preventDefault(); });

async function boot() {
  initTooltips();
  initClosing();
  const flags = new URLSearchParams(isDemo ? location.search : "");
  const wanted = flags.get("view");
  navigate(VIEWS.has(wanted) ? wanted : "overview");

  let saved = null;
  try {
    saved = await config.refresh();
  } catch (error) {
    console.error(error);
    if (!inTauri && !isDemo) {
      fill(document.getElementById("app"), h("div", { class: "view-center" }, errorState({ title: "CacheReaper could not start", message: errorText(error) })));
      return;
    }
  }
  initTheme(saved);
  scan.setPreflight((request) => ensureAccess(ctx, request));
  call("app_version").then((version) => store.set({ version }, "config")).catch(console.error);
  initUpdates(ctx, saved || {});

  const last = saved?.profiles?.find((profile) => profile.id === saved.last_profile_id);
  if (last) store.set({ scope: scan.SCOPES.profile(last) }, "config");

  if (saved && !saved.seen_onboarding) {
    openOnboarding(ctx, { firstRun: true });
    return;
  }
  // Nothing is read until the person asks. Only the browser preview starts itself.
  if (isDemo && !flags.has("empty")) {
    const root = flags.get("root");
    const scope = root === "/" ? scan.SCOPES.disk() : root ? scan.SCOPES.folder(root) : scan.SCOPES.home();
    scan.start({ scope, mode: flags.get("mode") || "whole", skipAccess: true });
  }
}

// The platform decides layout, so it is settled before anything is drawn.
const platform = document.documentElement.getAttribute("data-platform");
store.state.platform = platform;
call("window_chrome").then((chrome) => {
  store.state.chrome = chrome;
  document.documentElement.setAttribute("data-glass", chrome.glass || "none");
}).catch(() => { /* older backend: CSS glass */ });

if (isDemo) window.__cachereaper = { ctx, store }; // for browser-driven checks
boot();
