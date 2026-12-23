// Leftovers: folders with no matching installed app, and projects whose build
// files can be made again. Looking only: nothing here can remove a folder.
import { count, human, plural } from "../core/format.js";
import { icon } from "../core/icons.js";
import { formatDuration, ownershipStateLabel } from "../insights.js";

const FIRST_ROWS = 8;
const COST = {
  low: ["Quick to rebuild", "Rebuilds in seconds, and a lockfile pins the same versions."],
  moderate: ["Some work to rebuild", "Takes a little time, or there is no lockfile to pin the same versions."],
  high: ["Slow to rebuild", "Takes several minutes or a large download."],
};

export default {
  id: "leftovers",

  mount(root, ctx) {
    Object.assign(this, { ctx, root, expanded: new Set(), progress: null, shown: null });
    this.page = ctx.ui.h("div", { class: "page" });
    root.append(this.page);
    this.render();
  },
  show() {},
  hide() {},
  update(change) {
    if (change === "scan") this.render();
    else if (change === "progress") this.tick();
  },

  tick() {
    const { progress } = this.ctx.store.state;
    if (!this.progress || !progress) return;
    this.progress.set({ title: progress.label, message: progress.files ? `${count(progress.files)} files` : "" });
  },

  render() {
    const { ctx, page } = this;
    const { ui, scan } = ctx;
    const s = ctx.store.state;
    this.progress = null;
    const state = (node) => { this.shown = null; ui.fill(page, ui.h("div", { class: "view-center" }, node)); };
    const start = (label, variant = "primary") => ui.button({ label, variant, size: "lg", onClick: () => scan.start({ mode: "whole" }) });

    if (s.scanning && !s.payload) {
      this.progress = ui.progressState({ title: "Scanning", action: ui.button({ label: "Stop", onClick: () => scan.cancel() }) });
      this.tick();
      state(this.progress);
      return;
    }
    if (s.scanError && !s.payload) {
      state(ui.errorState({ title: "The scan did not finish", message: s.scanError, action: start("Try again") }));
      return;
    }
    if (!s.payload) {
      state(ui.emptyState({ pet: true, title: "Leftovers", message: "Folders that may belong to apps you no longer have, and projects you can rebuild. Scan to see them.", action: start("Scan", "brand") }));
      return;
    }
    if (s.scanning && this.shown === s.payload && s.scanMode !== "cache") return; // keep the old results in place
    this.shown = s.payload;
    const { scrollTop } = this.root;
    this.results(s);
    this.root.scrollTop = scrollTop;
  },

  results(s) {
    const { ui } = this.ctx;
    const { ownership = [], projects = [] } = s.payload.intelligence || {};
    const unreadable = Number(s.payload.stats?.unreadable) || 0;
    ui.fill(this.page,
      ui.pageHeader({ title: "Leftovers", subtitle: "Folders that may belong to apps you no longer have, and projects you can rebuild." }),
      ui.h("div", { class: "leftovers-note" }, icon("eye", 14), ui.h("span", null, "View only. CacheReaper never removes anything from this page.")),
      this.apps(s, ownership),
      this.projects(s, projects),
      unreadable > 0 && ui.h("p", { class: "leftovers-foot" }, `${plural(unreadable, "folder")} could not be read, so this page may be incomplete.`));
  },

  // ---- folders without an app ----------------------------------------------

  apps(s, ownership) {
    const { ui, scan } = this.ctx;
    const box = (...content) => ui.h("div", { class: "list" }, ...content);
    if (s.scanMode === "cache") {
      return [ui.sectionHeader("Possible leftovers"), box(ui.emptyState({
        icon: "leftovers", compact: true, title: "A full scan is needed", message: "The last scan only looked for known caches. A full scan reads names, sizes and dates, not contents.",
        action: ui.button({ label: s.scanning ? "Scanning" : "Scan", variant: "primary", disabled: s.scanning, onClick: () => scan.start({ mode: "whole" }) }),
      }))];
    }
    const possible = ownership.filter((item) => item.state === "possible-leftover");
    const others = ownership.filter((item) => item.state !== "possible-leftover");
    const unchecked = others.length > 0 && !possible.length && others.every((item) => item.state === "unresolved");
    const total = possible.reduce((sum, item) => sum + item.allocated_bytes, 0);
    const partialList = possible.some((item) => item.catalog_complete === false);

    return [
      ui.sectionHeader("Possible leftovers", possible.length ? ui.h("span", { class: "tabular" }, human(total)) : null,
        possible.length ? "No installed app matches these names. An app or tool kept somewhere else may still use them, so check before you remove one." : null),
      partialList && ui.h("div", { class: "leftovers-notice" }, ui.notice({ tone: "warning", text: "The list of installed apps was incomplete, so more of these may still be in use." })),
      unchecked
        ? box(ui.emptyState({ icon: "warning", compact: true, title: "Could not check for leftovers", message: "The list of installed apps was not available." }))
        : possible.length
          ? this.rows("possible", possible, (item) => this.appRow(item, false))
          : box(ui.emptyState({ icon: "check-circle", compact: true, title: "No possible leftovers", message: "Every app folder of 10 MB or more matches an installed app." })),
      others.length > 0 && ui.h("div", { class: "leftovers-others" }, ui.disclosure({
        open: this.expanded.has("others"),
        onToggle: (on) => this.expanded[on ? "add" : "delete"]("others"),
        summary: unchecked ? `${plural(others.length, "folder")} not checked` : `${plural(others.length, "other app folder")}`,
        content: ui.list(others.map((item) => this.appRow(item, true))),
      })),
    ];
  },

  appRow(item, showState) {
    const { ctx } = this;
    const state = showState ? { "installed-match": "App installed", unresolved: "Could not tell" }[item.state] || ownershipStateLabel(item.state) : null;
    const meta = state && ctx.ui.h("span", { dataset: { tip: item.explanation || "" } }, state);
    return this.row({ iconName: "folder", title: item.owner_identifier || ctx.format.baseName(item.path), path: item.path, subtitle: ctx.ui.pathText(item.path), meta, bytes: item.allocated_bytes });
  },

  // ---- projects --------------------------------------------------------------

  projects(s, projects) {
    const { ctx } = this;
    const { ui } = ctx;
    const header = ui.sectionHeader("Projects you can rebuild",
      projects.length ? ui.button({ label: "Clean in Developer Junk", size: "sm", onClick: () => ctx.navigate("developer") }) : null,
      projects.length ? "Sizes count only packages and build files, not your source code. Time and download are estimates." : null);
    if (!projects.length) {
      return [header, ui.h("div", { class: "list" }, ui.emptyState({ icon: "code", compact: true, title: "No projects found", message: "No project folder in this scan has build files to recreate." }))];
    }
    return [header, this.rows("projects", projects, (project) => {
      const [cost, why] = COST[project.rebuild_cost] || COST.high;
      const download = Number(project.estimated_bandwidth_bytes) || 0;
      const estimate = `About ${formatDuration(project.estimated_regeneration_seconds)}${download ? `, up to ${human(download)} download` : ""}`;
      return this.row({
        iconName: "code", title: ctx.format.baseName(project.root), path: project.root,
        subtitle: [project.ecosystem, project.manifest, project.lockfile_present ? null : "no lockfile"].filter(Boolean).join(", "),
        meta: ui.h("div", { class: "leftovers-cost", dataset: { tip: why } }, ui.h("div", null, cost), ui.h("div", { class: "row-subtitle tabular" }, estimate)),
        bytes: project.artifact_bytes,
      });
    })];
  },

  // ---- shared ----------------------------------------------------------------

  /** A list that starts short, so one long section never hides the next. */
  rows(id, items, render) {
    const { ui } = this.ctx;
    const el = ui.h("div", { class: "list" });
    const draw = () => {
      const all = this.expanded.has(id) || items.length <= FIRST_ROWS + 1;
      ui.fill(el, (all ? items : items.slice(0, FIRST_ROWS)).map(render),
        !all && ui.h("button", { type: "button", class: "leftovers-more", onclick: () => { this.expanded.add(id); draw(); el.children[FIRST_ROWS]?.querySelector("button")?.focus({ preventScroll: true }); } }, `Show all ${count(items.length)}`));
    };
    draw();
    return el;
  },

  row({ iconName, title, path, subtitle, meta, bytes }) {
    const { ctx } = this;
    const { ui } = ctx;
    const showOnMap = () => {
      const node = this.nodeFor(path);
      if (node === null) ui.toast("This folder is outside the scanned folder.");
      else ctx.navigate("map", { node });
    };
    return ui.listRow({
      class: "leftovers-row",
      leading: ui.h("span", { class: "leftovers-icon" }, icon(iconName, 18)),
      title, subtitle, meta, size: human(bytes), tip: path,
      onContext: (event) => ctx.contextMenu(event, { path }, [{ label: "Show on map", icon: "map", onSelect: showOnMap }]),
      trailing: [
        ui.button({ icon: "map", variant: "plain", tip: "Show on map", ariaLabel: `Show ${title} on map`, onClick: showOnMap }),
        ui.button({ icon: "reveal", variant: "plain", tip: `Show in ${ctx.fileManager()}`, ariaLabel: `Show ${title} in ${ctx.fileManager()}`, onClick: () => ctx.reveal(path) }),
      ],
    });
  },

  /** Deepest scanned folder at or above `path`. Small folders may be folded into their parent. */
  nodeFor(path) {
    const { nodes, rootPath, platform } = this.ctx.store.state;
    if (!nodes.length) return null;
    const parts = (value) => String(value || "").split(platform === "windows" ? /[\\/]+/ : /\/+/).filter(Boolean);
    const root = parts(rootPath);
    const target = parts(path);
    if (root.some((part, i) => part !== target[i])) return null;
    let at = 0;
    for (const part of target.slice(root.length)) {
      const next = (nodes[at].c || []).find((id) => nodes[id].n === part);
      if (next === undefined) break;
      at = next;
    }
    return at;
  },
};
