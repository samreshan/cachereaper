// Sidebar, toolbar, scan control, volume gauge and selection bar.
import { logo } from "./brand.js";
import { changeConfig } from "./config.js";
import { count, human, plural } from "./format.js";
import { summarizeGroups } from "./groups.js";
import { icon } from "./icons.js";
import { errorText, inTauri } from "./ipc.js";
import { cancelScan, chooseFolder, rescan, SCOPES, startScan } from "./scan.js";
import { selection } from "./selection.js";
import { store } from "./store.js";
import { button, capacityBar, fill, floatingBar, h, menu, promptDialog, spinner, toast } from "./ui.js";

export const NAV = [
  { items: [["overview", "Overview"], ["map", "Disk Map"]] },
  { title: "Clean", items: [["apps", "App Caches"], ["developer", "Developer Junk"], ["system", "System Junk"]] },
  { title: "Files", items: [["folders", "Big Folders"], ["large", "Large Files"], ["old", "Old Files"], ["duplicates", "Duplicates"], ["leftovers", "Leftovers"]] },
  { title: "Tools", items: [["planner", "Planner"], ["history", "History"]] },
];
export const VIEW_IDS = [...NAV.flatMap((section) => section.items.map(([id]) => id)), "settings"];
export const TITLES = Object.fromEntries([...NAV.flatMap((section) => section.items), ["settings", "Settings"]]);

// Views where chosen items make sense; elsewhere the bar would hide content. The
// Overview has its own Review and clean, for a different amount.
const SELECTION_VIEWS = new Set(["map", "apps", "developer", "system", "planner"]);
const DRAG = { "data-tauri-drag-region": "" };
const root = document.documentElement;

export function keyLabel(key) {
  return store.state.platform === "macos" ? `⌘${key}` : `Ctrl+${key}`;
}

/** Save the scanned folder under a name. */
export async function saveProfile() {
  const { rootPath, payload, scope } = store.state;
  if (!payload) return;
  const name = await promptDialog({
    title: "Save as a profile", message: "Scan this folder again later with one click.", value: scope.kind === "home" ? "" : scope.name, placeholder: "Name",
  });
  if (!name) return;
  try {
    const profile = await changeConfig("profile_create", { name, root: rootPath });
    store.set({ scope: SCOPES.profile(profile) }, "config");
    toast(`Saved “${name}”`, { tone: "success" });
  } catch (error) {
    toast(`Could not save the profile: ${errorText(error)}`, { tone: "error" });
  }
}

/** Items of the scan menu, also useful for an empty state's button. */
export function scanMenuItems() {
  const { scope, scanMode, payload, config, platform } = store.state;
  const profiles = config?.profiles || [];
  const at = (kind) => Boolean(payload) && scope.kind === kind;
  const items = [
    { label: "Home folder", icon: "home", checked: at("home"), onSelect: () => startScan({ scope: SCOPES.home(), mode: "whole" }) },
    { label: "Entire disk", icon: "disk", detail: "Everything outside your home folder is view only", checked: at("disk"), onSelect: () => startScan({ scope: SCOPES.disk(), mode: "whole" }) },
    { label: "Choose folder…", icon: "folder", checked: at("folder"), onSelect: () => chooseFolder({ mode: "whole" }) },
  ];
  if (profiles.length) {
    items.push({ separator: true }, { heading: "Profiles" });
    for (const profile of profiles) {
      items.push({ label: profile.name, icon: "bookmark", checked: at("profile") && scope.profileId === profile.id, onSelect: () => startScan({ scope: SCOPES.profile(profile), mode: "whole" }) });
    }
  }
  if (payload && scope.kind !== "profile") items.push({ label: "Save as a profile…", icon: "plus", checked: false, onSelect: saveProfile });
  items.push(
    { separator: true }, { heading: "Advanced" },
    { label: "Known caches only", icon: "bolt", detail: "Faster. Skips personal files.", checked: Boolean(payload) && scanMode === "cache", onSelect: () => startScan({ mode: "cache" }) },
    { label: "Compare file contents", icon: "duplicates", detail: `Reads files on this ${platform === "macos" ? "Mac" : "PC"} to find exact copies`, checked: Boolean(payload) && scanMode === "all", onSelect: () => startScan({ mode: "all" }) },
  );
  return items;
}

function buildSidebar(navigate) {
  const host = document.getElementById("sidebar");
  const entries = new Map();
  const item = (id, label, index) => {
    const size = h("span", { class: "nav-size" });
    const el = h("button", {
      type: "button", class: "nav-item", onclick: () => navigate(id),
      "aria-keyshortcuts": id === "settings" ? "Meta+," : index < 9 ? `Meta+${index + 1}` : null,
    }, icon(id, 18), h("span", { class: "nav-label" }, label), size);
    entries.set(id, { el, size });
    return el;
  };
  let index = 0;
  const nav = h("nav", { class: "sidebar-nav", "aria-label": "Sections" }, NAV.map((section) => [
    section.title && h("div", { class: "nav-section" }, section.title),
    section.items.map(([id, label]) => item(id, label, index++)),
  ]));
  const notice = h("div", { class: "sidebar-notice" });
  const free = h("span");
  const meter = h("div");
  const volume = h("button", { type: "button", class: "volume", onclick: () => navigate("overview") }, h("div", { class: "volume-line" }, h("b", null, "Storage"), free), meter);
  volume.hidden = true;
  const mark = logo({ label: "CacheReaper" });
  fill(host,
    h("div", { class: "sidebar-top", ...DRAG }, mark.el),
    !inTauri && store.state.platform === "macos" && h("div", { class: "traffic", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
    nav, h("div", { class: "sidebar-bottom" }, notice, volume, item("settings", "Settings", 99)));

  return {
    notice,
    select(id) {
      for (const [key, entry] of entries) {
        if (key === id) {
          entry.el.setAttribute("aria-current", "page");
          entry.el.scrollIntoView({ block: "nearest" });
        }
        else entry.el.removeAttribute("aria-current");
      }
    },
    sync() {
      const { payload, findings, scanning } = store.state;
      mark.pet.setMood(scanning ? "scan" : "idle");
      const groups = summarizeGroups(findings);
      const stats = payload?.stats;
      const sizes = {
        apps: groups.apps.bytes, developer: groups.developer.bytes, system: groups.system.bytes,
        duplicates: payload?.analysis?.content_analysis_complete ? payload.analysis.duplicate_reclaimable_bytes : 0,
      };
      for (const [id, entry] of entries) entry.size.textContent = payload && sizes[id] ? human(sizes[id]) : "";
      const total = stats?.volume_capacity;
      volume.hidden = !total;
      if (!total) return;
      const used = Math.max(0, total - (stats.volume_free || 0));
      const safe = Math.min(selection.safe().bytes, used); // the same number as the Overview
      free.textContent = `${human(stats.volume_free || 0)} free`;
      volume.setAttribute("aria-label", `Storage. ${human(stats.volume_free || 0)} free of ${human(total)}. Open Overview.`);
      fill(meter, capacityBar({
        height: 6, total, label: "Storage",
        segments: [{ value: used - safe, label: `${human(used - safe)} used`, tone: "used" }, { value: safe, label: `${human(safe)} safe to clean`, tone: "low" }],
      }));
    },
  };
}

function buildToolbar() {
  const host = document.getElementById("toolbar");
  const title = h("div", { class: "toolbar-title", ...DRAG });
  const leading = h("div", { class: "toolbar-leading", ...DRAG });
  const viewTools = h("div", { class: "toolbar-view" });
  const control = h("div", { class: "scan-control", role: "group", "aria-label": "Scan" });
  fill(host, title, leading, h("div", { class: "toolbar-trailing" }, viewTools, control));

  const progressText = h("span", { class: "tabular" });
  let shown = null;
  let again = null; // the Rescan button, which also says when files have changed
  function sync() {
    const { scanning, payload, progress } = store.state;
    // The first scan fills the Overview with its own count and Stop button.
    control.hidden = Boolean(scanning && !payload && store.state.view === "overview");
    const mode = scanning ? "busy" : payload ? "again" : "first";
    if (mode !== shown) {
      shown = mode;
      if (scanning) {
        fill(control, h("div", { class: "scan-progress" }, spinner(14), progressText),
          h("button", { type: "button", class: "scan-stop", "aria-label": "Stop scanning", onclick: cancelScan }, icon("stop", 14), "Stop"));
      } else {
        const more = h("button", { type: "button", class: "scan-more", "aria-haspopup": "menu", "aria-label": "Choose what to scan" }, icon("chevron-down", 12));
        more.addEventListener("click", () => menu(control, scanMenuItems(), { align: "end", label: "What to scan" }));
        again = h("button", { type: "button", onclick: () => rescan() }, icon(payload ? "refresh" : "scan", 16), payload ? "Rescan" : "Scan");
        fill(control, again, more);
      }
    }
    if (!scanning) {
      const changed = Boolean(payload && store.state.stale);
      again.classList.toggle("is-stale", changed);
      again.dataset.tip = changed ? "Files changed on disk since this scan. Scan again to update." : `${payload ? "Scan again" : "Scan your home folder"} ${keyLabel("R")}`;
      if (changed) again.setAttribute("aria-label", "Rescan, files changed");
      else again.removeAttribute("aria-label");
    }
    if (scanning) progressText.textContent = progress?.cancelling ? progress.label : progress?.files ? `${count(progress.files)} files` : "Scanning";
  }
  return {
    sync,
    host,
    setTitle: (text) => { title.textContent = text; },
    set({ leading: left = null, trailing: right = null } = {}) {
      fill(leading, left);
      fill(viewTools, right);
      host.classList.toggle("has-leading", Boolean(left));
    },
  };
}

function buildSelectionBar(onReview) {
  const bar = floatingBar({
    label: "Selected items",
    actions: [button({ label: "Clear", variant: "plain", onClick: () => selection.clear() }), button({ label: "Review and clean", variant: "primary", onClick: onReview })],
  });
  document.getElementById("selection-host").append(bar);
  return function sync() {
    const { bytes, count: total } = selection.stats();
    const on = total > 0 && !store.state.scanning && SELECTION_VIEWS.has(store.state.view);
    if (total > 0) bar.set({ title: human(bytes), detail: `${plural(total, "item")} selected` });
    bar.setOpen(on);
    root.toggleAttribute("data-selecting", on);
  };
}

/** Build the window. Returns the `shell` part of the view context. */
export function createShell({ navigate, onReview }) {
  const sidebar = buildSidebar(navigate);
  const toolbar = buildToolbar();
  const syncSelection = buildSelectionBar(onReview);
  sidebar.sync();
  toolbar.sync();

  store.subscribe((change) => {
    if (change === "scan" || change === "config" || change === "stale") sidebar.sync();
    if (change === "scan" || change === "progress" || change === "stale" || change === "view") toolbar.sync();
    if (change === "scan" || change === "selection" || change === "view") syncSelection();
  });

  return {
    /** Put a view's own controls in the toolbar. Call from show(); cleared when leaving the view. */
    setToolbar: toolbar.set,
    /** Hide all chrome so only the view is left. */
    setImmersive(on) {
      root.toggleAttribute("data-immersive", Boolean(on));
      document.getElementById("sidebar").setAttribute("aria-hidden", String(Boolean(on)));
      toolbar.host.setAttribute("aria-hidden", String(Boolean(on)));
    },
    isImmersive: () => root.hasAttribute("data-immersive"),
    /** Small card above the storage gauge, or null to remove it. */
    setNotice: (node) => fill(sidebar.notice, node),
    scanMenuItems,
    saveProfile,
    // used by app.js
    showView(id) {
      root.setAttribute("data-section", id);
      sidebar.select(id);
      toolbar.setTitle(TITLES[id]);
      toolbar.set();
    },
    setScrolled: (on) => toolbar.host.classList.toggle("is-scrolled", on),
  };
}
