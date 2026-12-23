// Settings. Every change saves at once; there is no Apply button.
import { diagnostics } from "../health.js";
import { offloadSummary } from "../insights.js";
import { exclusionSections } from "../profiles.js";
import { logo } from "../core/brand.js";
import { addReference, excludePath, removeReference } from "../core/context.js";
import { errorText } from "../core/ipc.js";
import { reapPixels } from "../core/reaper.js";
import { SCOPES } from "../core/scan.js";
import { store } from "../core/store.js";
import { checkForUpdate, installUpdate, notesBody, openSupport, progressLabel, progressValue, updates } from "../flows/update.js";

const PANES = [
  ["appearance", "Appearance", "sun"], ["scanning", "Scanning", "scan"], ["permissions", "Permissions", "lock"],
  ["updates", "Updates", "download"], ["privacy", "Privacy & Data", "shield"], ["about", "About", "info"],
];
const RETENTION = [
  { value: null, label: "Never" }, { value: 7, label: "After 7 days" }, { value: 30, label: "After 30 days" },
  { value: 90, label: "After 90 days" }, { value: 365, label: "After 1 year" },
];

// ---------------------------------------------------------------------------
// where the first scan of a session starts
//
// The backend remembers only the last profile, so this choice lives with the
// page, like the theme does before the config arrives. It holds until the first
// result: after that the Scan button repeats what the person scanned last.
// ---------------------------------------------------------------------------

const DEFAULT_KEY = "cachereaper.scan-default";

export function scanDefault() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(DEFAULT_KEY)) || {}; } catch (_) { /* first run, or blocked */ }
  return { scope: typeof saved.scope === "string" ? saved.scope : "auto", mode: saved.mode === "cache" ? "cache" : "whole" };
}

function applyScanDefault() {
  const s = store.state;
  if (s.payload || s.scanning || !s.config) return;
  const { scope: choice, mode } = scanDefault();
  s.scanMode = mode;
  const profile = (id) => (s.config.profiles || []).find((value) => value.id === id);
  // A deleted profile falls back to the automatic choice.
  const picked = choice === "home" ? SCOPES.home() : choice === "disk" ? SCOPES.disk() : profile(choice) ? SCOPES.profile(profile(choice)) : null;
  if (picked && (picked.kind !== s.scope.kind || picked.profileId !== s.scope.profileId)) store.set({ scope: picked }, "config");
}
store.subscribe((change) => { if (change === "config") applyScanDefault(); });

function saveScanDefault(patch) {
  localStorage.setItem(DEFAULT_KEY, JSON.stringify({ ...scanDefault(), ...patch }));
  applyScanDefault();
}

// ---------------------------------------------------------------------------

export default {
  id: "settings",

  mount(root, ctx) {
    const { ui, icon } = ctx;
    this.ctx = ctx;
    this.pane = "appearance";
    this.rules = null;
    this.access = null;
    const { h } = ui;
    this.tabs = PANES.map(([id, label, name]) => h("button", {
      type: "button", role: "tab", id: `settings-tab-${id}`, class: "settings-tab", "aria-controls": "settings-pane", onclick: () => this.open(id),
    }, icon(name, 20), label));
    const bar = h("div", {
      class: "settings-tabs", role: "tablist", "aria-label": "Settings",
      onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = (PANES.findIndex(([id]) => id === this.pane) + step + PANES.length) % PANES.length;
        this.open(PANES[next][0]);
        this.tabs[next].focus();
      },
    }, this.tabs);
    this.body = h("div", { class: "settings-pane", id: "settings-pane", role: "tabpanel", tabindex: "-1" });
    root.append(h("div", { class: "page settings-page" }, ui.pageHeader({ title: "Settings" }), bar, this.body));
    updates.subscribe(() => { if (this.visible && this.pane === "updates") this.syncUpdate?.(); });
    // Coming back from System Settings is when a permission has just changed.
    window.addEventListener("focus", () => { if (this.visible && this.pane === "permissions") this.loadAccess(); });
  },

  show(params = {}) {
    this.visible = true;
    this.open(PANES.some(([id]) => id === params.pane) ? params.pane : this.pane);
  },
  hide() { this.visible = false; },

  update(change) {
    if (!this.visible) return;
    if (change === "theme") this.syncTheme?.();
    else if (change === "config" && (this.pane === "scanning" || this.pane === "about")) this.draw();
    else if (change === "scan" && this.pane === "privacy") this.draw();
  },

  open(id) {
    this.pane = id;
    PANES.forEach(([pane], i) => {
      this.tabs[i].setAttribute("aria-selected", String(pane === id));
      this.tabs[i].tabIndex = pane === id ? 0 : -1;
    });
    this.body.setAttribute("aria-labelledby", `settings-tab-${id}`);
    this.draw();
  },

  draw() {
    const hadFocus = this.body.contains(document.activeElement);
    this.syncTheme = null;
    this.syncUpdate = null;
    this.ctx.ui.fill(this.body, this[this.pane]());
    if (hadFocus) this.body.focus({ preventScroll: true });
  },

  /** Save something, and say so only when it fails. */
  async save(command, args) {
    try {
      await this.ctx.config.change(command, args);
      return true;
    } catch (error) {
      this.ctx.ui.toast(`Could not save that: ${errorText(error)}`, { tone: "error" });
      return false;
    }
  },

  // ---- appearance ---------------------------------------------------------

  appearance() {
    const { ui, theme } = this.ctx;
    const { h } = ui;
    const shot = (...classes) => h("span", { class: ["look-window", ...classes] }, h("i", { class: "look-side" }), h("i"), h("i"), h("i"), h("i"), h("i"));
    const options = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
    const buttons = options.map(([value, label]) => h("button", {
      type: "button", role: "radio", class: "look-option",
      onclick: () => theme.set(value).catch(() => ui.toast("Could not save that setting.", { tone: "error" })),
      onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = buttons[(buttons.indexOf(event.currentTarget) + step + 3) % 3];
        next.click();
        next.focus();
      },
    }, h("span", { class: "look-shot", "aria-hidden": "true" }, value !== "dark" && shot(), value !== "light" && shot("look-dark", value === "system" && "look-half")), h("span", { class: "look-name" }, label)));
    this.syncTheme = () => options.forEach(([value], i) => {
      const on = theme.get() === value;
      buttons[i].setAttribute("aria-checked", String(on));
      buttons[i].tabIndex = on ? 0 : -1;
    });
    this.syncTheme();
    return [ui.sectionHeader("Theme", null, "System follows the light or dark setting of this computer."),
      h("div", { class: "list look", role: "radiogroup", "aria-label": "Theme" }, buttons)];
  },

  // ---- scanning -----------------------------------------------------------

  scanning() {
    const { ctx } = this;
    const { ui, icon, config } = ctx;
    const saved = config.get();
    const profiles = config.profiles();
    const chosen = scanDefault();
    const known = chosen.scope === "auto" || chosen.scope === "home" || chosen.scope === "disk" || profiles.some((profile) => profile.id === chosen.scope);
    const keep = (patch) => { try { saveScanDefault(patch); } catch (_) { ui.toast("Could not save that setting.", { tone: "error" }); } };
    const roots = config.referenceRoots();
    const add = (label, onClick) => ui.button({ label, icon: "plus", size: "sm", onClick });
    if (!this.rules) {
      this.rules = new Set();
      ctx.call("rule_ids").then((ids) => { this.rules = new Set(ids); if (this.pane === "scanning") this.draw(); }).catch(console.error);
    }
    return [
      ui.sectionHeader("When CacheReaper opens"),
      ui.list(
        ui.listRow({ title: "Scan button starts with", subtitle: "Nothing is scanned until you press Scan.", trailing: ui.select({
          size: "sm", label: "Scan button starts with", value: known ? chosen.scope : "auto", onChange: (scope) => keep({ scope }),
          options: [{ value: "auto", label: "Automatic", detail: "Your last profile, or your home folder" }, { value: "home", label: "Home folder" }, { value: "disk", label: "Entire disk", detail: "Outside your home folder is view only" },
            ...profiles.map((profile) => ({ value: profile.id, label: profile.name }))],
        }) }),
        ui.listRow({ title: "How deep to look", subtitle: "Neither choice reads what is inside your files.", trailing: ui.select({
          size: "sm", label: "How deep to look", value: chosen.mode, onChange: (mode) => keep({ mode }),
          options: [{ value: "whole", label: "Everything", detail: "Caches, large files, old files and the map" }, { value: "cache", label: "Known caches only", detail: "Faster, and skips personal files" }],
        }) })),
      ui.sectionHeader("Profiles", add("New profile", () => this.editProfile()), "Folders you scan often, each with its own exclusions."),
      ui.list(profiles.length ? profiles.map((profile) => ui.listRow({
        leading: icon("bookmark", 18), title: profile.name, subtitle: ui.pathText(profile.root),
        trailing: [
          ui.button({ label: "Scan", size: "sm", disabled: store.state.scanning, onClick: () => { ctx.scan.start({ scope: SCOPES.profile(profile), mode: "whole" }); ctx.navigate("overview"); } }),
          ui.button({ label: "Edit", size: "sm", variant: "plain", onClick: () => this.editProfile(profile) }),
          ui.button({ icon: "trash", size: "sm", variant: "plain", tip: "Delete profile", ariaLabel: `Delete profile ${profile.name}`, onClick: () => this.deleteProfile(profile) })],
      })) : ui.h("p", { class: "settings-empty" }, "No profiles yet.")),
      ui.sectionHeader("Exclusions", [add("Folder", () => this.pick(excludePath)), ui.h("span", { style: { width: "6px" } }), add("Cache type", () => this.pickRule())], "Folders CacheReaper skips and cache types it does not suggest."),
      this.exclusions(saved),
      ui.sectionHeader("Reference folders", add("Folder", () => this.pick(addReference)), "Master copies and archives. They still count when comparing duplicates, but nothing inside is ever removed or moved."),
      ui.list(roots.length ? roots.map((path) => ui.listRow({
        leading: icon("lock", 18), title: ui.pathText(path), trailing: ui.button({ label: "Remove", size: "sm", variant: "plain", ariaLabel: `Remove protection from ${path}`, onClick: () => removeReference(path) }),
      })) : ui.h("p", { class: "settings-empty" }, "No reference folders.")),
    ];
  },

  exclusions(saved) {
    const { ui, icon, groups } = this.ctx;
    const labels = new Map(store.state.findings.map((finding) => [finding.rule_id, finding.label]));
    const ruleIds = this.rules?.size ? this.rules : new Set(labels.keys());
    const names = new Map((saved.profiles || []).map((profile) => [profile.id, profile.name]));
    const sections = exclusionSections(saved, ruleIds).filter((section) => section.paths.length || section.rules.length);
    if (!sections.length) return ui.list(ui.h("p", { class: "settings-empty" }, "Nothing is excluded."));
    const remove = (label, onClick) => ui.button({ label: "Remove", size: "sm", variant: "plain", ariaLabel: `Stop excluding ${label}`, onClick });
    return ui.list(sections.map((section) => [
      sections.length > 1 || section.profileId ? ui.h("div", { class: "settings-group" }, section.profileId ? `Only in ${names.get(section.profileId)}` : "Everywhere") : null,
      section.paths.map((path) => ui.listRow({
        leading: icon("folder", 18), title: ui.pathText(path), trailing: remove(path, () => this.include("exclusion_remove_path", [{ path, profileId: section.profileId }], path)),
      })),
      this.byTitle(section.rules, (rule) => groups.ruleTitle(rule.id, labels.get(rule.id))).map(([title, rules]) => ui.listRow({
        leading: icon("eye-off", 18), title, tip: rules.map((rule) => rule.id).join(", "),
        subtitle: this.rules?.size && rules.every((rule) => !rule.available) ? "This type no longer exists in this version." : null,
        trailing: remove(title, () => this.include("exclusion_remove_rule", rules.map((rule) => ({ ruleId: rule.id, profileId: section.profileId })), title)),
      })),
    ]));
  },

  /** Several rules can share one name, such as one per platform. People choose by name. */
  byTitle(rules, titleOf) {
    const found = new Map();
    for (const rule of rules) {
      const title = titleOf(rule);
      if (!found.has(title)) found.set(title, []);
      found.get(title).push(rule);
    }
    return [...found];
  },

  /** Save a few related changes. The results on screen are then out of date, so scan again. */
  async saveAll(command, changes) {
    for (const args of changes) if (!(await this.save(command, args))) return;
    if (store.state.payload) this.ctx.scan.rescan();
  },

  /** Take an exclusion away. */
  async include(command, changes, name) {
    const { ui } = this.ctx;
    if (store.state.payload && !(await ui.confirmDialog({ title: "Remove this exclusion?", message: "CacheReaper will include it again and rescan.", detail: name, confirmLabel: "Remove and rescan" }))) return;
    await this.saveAll(command, changes);
  },

  async pick(then) {
    try {
      const path = await this.ctx.call("pick_folder");
      if (path) await then(path);
    } catch (error) {
      this.ctx.ui.toast(`Could not open that folder: ${errorText(error)}`, { tone: "error" });
    }
  },

  async pickRule() {
    const { ui, groups, call } = this.ctx;
    const { h } = ui;
    let ids = [];
    try { ids = await call("rule_ids"); } catch (error) { ui.toast(`Could not list cache types: ${errorText(error)}`, { tone: "error" }); return; }
    const taken = new Set(this.ctx.config.get().global_excluded_rules || []);
    const labels = new Map(store.state.findings.map((finding) => [finding.rule_id, finding.label]));
    const all = this.byTitle(ids.filter((id) => !taken.has(id)), (id) => groups.ruleTitle(id, labels.get(id)))
      .map(([title, same]) => ({ title, ids: same, group: groups.GROUPS[groups.groupOf(same[0])].title }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const list = h("div", { class: "rule-picker-list" });
    const draw = (text) => {
      const words = text.trim().toLowerCase();
      const rows = all.filter((rule) => !words || `${rule.title} ${rule.ids.join(" ")} ${rule.group}`.toLowerCase().includes(words));
      ui.fill(list, rows.length ? rows.map((rule) => h("button", { type: "button", dataset: { tip: rule.ids.join(", ") }, onclick: () => { sheet.close(); this.excludeRules(rule); } }, h("span", null, rule.title), h("small", null, rule.group)))
        : h("p", { class: "settings-empty" }, "No cache type matches."));
    };
    const search = ui.searchField({ placeholder: "Search cache types", onInput: draw });
    const sheet = ui.sheet({ title: "Stop suggesting a cache type", width: 460, class: "rule-picker", content: [search, list], actions: ui.button({ label: "Cancel", onClick: () => sheet.close() }) });
    draw("");
    search.input.focus();
  },

  async excludeRules({ title, ids }) {
    const ok = await this.ctx.ui.confirmDialog({
      title: `Stop suggesting ${title}?`, message: "CacheReaper will no longer list these. You can undo this here.",
      confirmLabel: store.state.payload ? "Stop and rescan" : "Stop suggesting",
    });
    if (ok) await this.saveAll("exclusion_add_rule", ids.map((ruleId) => ({ ruleId, profileId: null })));
  },

  /** Make a profile, or rename one and move its folder. */
  editProfile(profile = null) {
    const { ui, call } = this.ctx;
    const { h } = ui;
    let root = profile?.root || "";
    const name = ui.textField({ value: profile?.name || "", placeholder: "Work projects", label: "Name", onInput: () => sync(), onEnter: () => { if (!save.disabled) save.click(); } });
    const shown = h("div", { class: "path" });
    const problem = h("div");
    const save = ui.button({ label: profile ? "Save" : "Create profile", variant: "primary", onClick: async () => {
      save.setBusy(true);
      try {
        if (profile) await this.ctx.config.change("profile_update", { id: profile.id, name: name.value.trim(), root });
        else await this.ctx.config.change("profile_create", { name: name.value.trim(), root });
        const { scope } = store.state;
        if (profile && scope.profileId === profile.id) store.set({ scope: SCOPES.profile({ id: profile.id, name: name.value.trim(), root }) }, "config");
        sheet.close();
      } catch (error) {
        save.setBusy(false);
        ui.fill(problem, ui.notice({ tone: "error", text: errorText(error) }));
      }
    } });
    const sync = () => {
      save.disabled = !name.value.trim() || !root;
      ui.fill(problem);
      ui.fill(shown, root ? ui.pathText(root) : "No folder chosen");
    };
    const choose = ui.button({ label: "Choose…", size: "sm", onClick: async () => {
      try {
        const picked = await call("pick_folder");
        if (picked) { root = picked; sync(); }
      } catch (error) { ui.fill(problem, ui.notice({ tone: "error", text: errorText(error) })); }
    } });
    const sheet = ui.sheet({
      title: profile ? "Edit profile" : "New profile", width: 440,
      content: h("div", { class: "profile-form" }, h("label", null, "Name"), name, h("label", null, "Folder"), h("div", { class: "profile-folder" }, shown, choose), problem),
      actions: [ui.button({ label: "Cancel", onClick: () => sheet.close() }), save],
    });
    sync();
    name.focus();
  },

  async deleteProfile(profile) {
    const { ui } = this.ctx;
    if (!(await ui.confirmDialog({ title: `Delete the profile “${profile.name}”?`, message: "Its own exclusions go with it. The folder and its files are not touched.", detail: profile.root, confirmLabel: "Delete profile", danger: true }))) return;
    if (!(await this.save("profile_delete", { id: profile.id }))) return;
    // The scan button must not point at a profile that is gone.
    if (store.state.scope.profileId === profile.id) store.set({ scope: store.state.payload ? SCOPES.folder(profile.root) : SCOPES.home() }, "config");
  },

  // ---- permissions --------------------------------------------------------

  permissions() {
    const { ui, icon, call } = this.ctx;
    if (!this.access) {
      this.loadAccess();
      return ui.list(ui.h("p", { class: "settings-empty" }, "Checking permissions…"));
    }
    const { gates, fullDisk, error } = this.access;
    const settings = (pane) => ui.button({ label: "Open System Settings", trailingIcon: "external", size: "sm", onClick: () => call("open_privacy_settings", { pane }).catch((reason) => ui.toast(`Could not open System Settings: ${errorText(reason)}`, { tone: "error" })) });
    if (error) return ui.errorState({ title: "Could not check permissions", message: error, action: ui.button({ label: "Try again", onClick: () => { this.access = null; this.draw(); } }) });
    if (store.state.platform !== "macos") return ui.list(ui.listRow({ leading: icon("check-circle", 18), title: "No extra permissions needed", subtitle: "CacheReaper can read the folders your account can read." }));
    const words = { granted: "Allowed", denied: "Not allowed. macOS will not ask again, so change it in System Settings.", unknown: "Not asked yet" };
    return [
      ui.sectionHeader("Folders", null, "macOS asks before an app reads these. A folder you do not allow is skipped."),
      ui.list(gates.length ? gates.map((gate) => ui.listRow({
        leading: icon("folder", 18), title: gate.label, subtitle: words[gate.state] || gate.state, tip: gate.path,
        trailing: gate.state === "denied" ? settings("files") : ui.toggle({ checked: gate.state === "granted", label: `Allow ${gate.label}`, onChange: (on) => this.setGate(gate, on) }),
      })) : ui.h("p", { class: "settings-empty" }, "No folders need permission.")),
      ui.sectionHeader("Full Disk Access", null, "Optional. Without it, Safari, Mail and similar app data in your Library cannot be measured."),
      ui.list(ui.listRow({
        leading: icon("disk", 18), title: fullDisk === "granted" ? "On" : "Off",
        subtitle: fullDisk === "granted" ? "CacheReaper can measure all of your Library." : "Turn on CacheReaper in the list that opens, then come back here.", trailing: settings("full-disk"),
      })),
    ];
  },

  async loadAccess() {
    const { call } = this.ctx;
    try {
      const [gates, fullDisk] = await Promise.all([call("access_status", { root: null }), call("full_disk_status")]);
      this.access = { gates, fullDisk };
    } catch (error) {
      console.error(error);
      this.access = { gates: [], fullDisk: "denied", error: errorText(error) };
    }
    if (this.visible && this.pane === "permissions") this.draw();
  },

  async setGate(gate, allow) {
    const updated = await this.ctx.call(allow ? "request_access" : "revoke_access", { id: gate.id });
    this.access.gates = this.access.gates.map((each) => (each.id === updated.id ? updated : each));
    // Let the switch finish moving before the row is drawn again.
    setTimeout(() => { if (this.visible && this.pane === "permissions") this.draw(); }, 260);
  },

  // ---- updates ------------------------------------------------------------

  updates() {
    const { ctx } = this;
    const { ui, config } = ctx;
    const { h } = ui;
    const title = h("h3");
    const line = h("p");
    const check = ui.button({ label: "Check now", onClick: () => checkForUpdate(ctx, { manual: true, quiet: true }) });
    const install = ui.button({ label: "Install and restart", variant: "primary", onClick: () => installUpdate(ctx) });
    const bar = ui.progressBar(null, "Update download");
    bar.classList.add("update-progress");
    const notes = h("div");
    let shownNotes = null;
    this.syncUpdate = () => {
      const { status, info, progress, error, checkedAt } = updates.state;
      const version = store.state.version;
      title.textContent = info ? `Version ${info.version} is ready` : status === "current" ? "You have the newest version" : version ? `CacheReaper ${version}` : "CacheReaper";
      line.textContent = error ? (info ? `Update failed: ${error}` : `Could not check: ${error}`)
        : status === "installing" ? progressLabel(progress)
          : status === "checking" ? "Checking…"
            : info ? `You have ${info.current}. The download is verified before it is installed.`
              : checkedAt ? `${version ? `Version ${version}. ` : ""}Checked today at ${new Date(checkedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}.` : "Not checked since you opened the app.";
      const busy = status === "installing";
      check.hidden = Boolean(info);
      check.setBusy(status === "checking");
      install.hidden = !info;
      install.setBusy(busy, "Installing");
      bar.hidden = !busy;
      bar.set(progressValue(progress));
      if (shownNotes !== (info?.notes || "")) {
        shownNotes = info?.notes || "";
        ui.fill(notes, shownNotes && notesBody(ui, shownNotes));
      }
    };
    this.syncUpdate();
    return ui.list(
      h("div", { class: "settings-update" }, h("div", { class: "settings-update-head" }, h("div", { "aria-live": "polite" }, title, line), check, install), bar, notes),
      ui.listRow({
        title: "Check automatically", subtitle: "Looks once each time the app opens. Installing always waits for you.",
        trailing: ui.toggle({ checked: config.get().auto_update !== false, label: "Check for updates automatically", onChange: (on) => config.change("set_auto_update", { on }) }),
      }));
  },

  // ---- privacy ------------------------------------------------------------

  privacy() {
    const { ctx } = this;
    const { ui, icon, config, call, copyText } = ctx;
    const { h } = ui;
    const days = config.get().quarantine_retention_days ?? null;
    const options = RETENTION.some((option) => option.value === days) ? RETENTION : [...RETENTION, { value: days, label: `After ${days} days` }];
    const retention = ui.select({ size: "sm", label: "Allow deleting quarantined files", value: days, options, onChange: async (value) => { if (!(await this.save("quarantine_retention_set", { days: value }))) retention.setValue(days); } });
    const { payload } = store.state;
    const report = diagnostics(payload || {}, { home: payload?.home_path || store.state.homePath || "", platform: navigator.platform, version: store.state.version || "unknown" });
    const local = ui.list(ui.listRow({ leading: icon("shield", 18), title: "Scans stay here", subtitle: "File names, sizes and results are never sent anywhere. CacheReaper only goes online to check for updates and download them. Suggestions come from fixed rules." }));
    // Only builds that have these features mention them.
    const mention = (name, title, subtitle) => local.append(ui.listRow({ leading: icon(name, 18), title, subtitle }));
    call("offload_status").then((status) => { if (status.compiled) mention("external", "Moving files to other storage", offloadSummary(status)); }).catch(console.error);
    call("local_ai_status").then((status) => { if (status.enabled) mention("bolt", "Local AI model", "On, and only on this computer. It can help with wording. It cannot choose what is cleaned."); }).catch(console.error);
    return [
      ui.sectionHeader("On this computer"),
      local,
      ui.sectionHeader("Records"),
      ui.list(
        ui.listRow({ title: "Allow deleting quarantined files", subtitle: "Nothing is deleted on its own. This only sets when you may do it.", trailing: retention }),
        ui.listRow({ title: "Receipts and quarantine", subtitle: "See, restore or clear what is stored.", trailing: ui.button({ label: "Open History", size: "sm", onClick: () => ctx.navigate("history", { tab: "activity" }) }) })),
      ui.sectionHeader("Diagnostics"),
      ui.list(
        ui.listRow({ title: "Copy a report for a bug", subtitle: payload ? "Totals from the last scan. Your home folder name is replaced with ~." : "Scan first for a useful report.", trailing: ui.button({ label: "Copy", icon: "copy", size: "sm", onClick: () => copyText(report, "Report copied. Nothing was sent.") }) }),
        h("div", { class: "settings-disclosure" }, ui.disclosure({ summary: "See exactly what is copied", content: h("pre", { class: "settings-report" }, report) }))),
    ];
  },

  // ---- about --------------------------------------------------------------

  /** Seven quick clicks startle him. Nothing else happens. */
  aboutLogo() {
    const { ui } = this.ctx;
    const mark = logo({ size: 64 });
    let clicks = [];
    return ui.h("div", { class: "about-logo", onclick: () => {
      const now = Date.now();
      clicks = [...clicks.filter((at) => now - at < 3000), now];
      if (clicks.length < 7) return;
      clicks = [];
      mark.pet.reap();
      reapPixels(mark.el, { count: 24, cell: 4 });
      ui.toast("Boo. Nothing was touched.");
    } }, mark.el);
  },

  about() {
    const { ctx } = this;
    const { ui, icon } = ctx;
    const { h } = ui;
    const open = (destination, label) => ui.button({ label, trailingIcon: "external", size: "sm", onClick: () => openSupport(ctx, destination) });
    return [
      h("div", { class: "about" }, this.aboutLogo(), h("h2", { class: "visually-hidden" }, "CacheReaper"),
        h("p", { class: "about-line" }, "Reap what your tools have sown."),
        h("p", null, "Finds old caches and leftovers, and says which ones you can get back."),
        h("p", { class: "selectable" }, store.state.version ? `Version ${store.state.version}` : "")),
      ui.list(
        ui.listRow({ leading: icon("star", 18), title: "Source code", subtitle: "Read it, report a problem or star it on GitHub.", trailing: open("github", "GitHub") }),
        ui.listRow({ leading: icon("cup", 18), title: "Support the developer", subtitle: "CacheReaper is free. A coffee helps keep it that way.", trailing: open("coffee", "Buy a coffee") }),
        ui.listRow({ leading: icon("document", 18), title: "License", subtitle: "MIT License. Copyright 2026 Samreshan Sahani. Provided without warranty." })),
    ];
  },
};
