// Large Files and Old Files: one list, two sources. Looking only: nothing here
// can remove a file.
import { age, count, dirName, human, plural, tildify } from "../core/format.js";
import { categoryIcon, icon } from "../core/icons.js";

const ROW = 56;
const DAY = 86400;
const LIST_CAP = 500; // MAX_FILE_INSIGHTS in the scanner
const KIND_LABELS = { "Text & Data": "Text and data", Applications: "Installers" };
const kindLabel = (category) => KIND_LABELS[category] || category || "Other";
const ago = (mtime) => {
  const text = age(mtime);
  return !text ? "Unknown" : text === "today" ? "Today" : `${text} ago`;
};

const COPY = {
  large: {
    title: "Large Files",
    blurb: "The biggest files in one list, largest first.",
    source: (analysis) => analysis?.largest_files,
    subtitle: (files, bytes, place) => `The ${files.length >= LIST_CAP ? `${count(LIST_CAP)} ` : ""}largest files in ${place}. Together they use ${human(bytes)}.`,
    emptyTitle: "No large files",
    emptyMessage: "This scan did not find any files worth listing.",
  },
  old: {
    title: "Old Files",
    blurb: "Files of 10 MB or more that have not changed in 90 days.",
    source: (analysis) => analysis?.old_large_files,
    subtitle: (files, bytes) => `${files.length >= LIST_CAP ? `The ${count(LIST_CAP)} largest files` : plural(files.length, "file")} of 10 MB or more, not changed in 90 days. Together they use ${human(bytes)}.`,
    emptyTitle: "No old files",
    emptyMessage: "Every file of 10 MB or more has changed in the last 90 days.",
  },
};

const AGES = [
  { value: "90", label: "Any age" },
  { value: "180", label: "Over 6 months" },
  { value: "365", label: "Over 1 year" },
  { value: "730", label: "Over 2 years" },
  { value: "1825", label: "Over 5 years" },
];

function placeName({ scope }) {
  if (scope?.kind === "home") return "your home folder";
  if (scope?.kind === "disk") return "this disk";
  return `“${scope?.name || "this folder"}”`;
}

/** Deepest scanned folder that holds `path`. Small folders may be folded into their parent. */
function folderNode({ nodes, rootPath, platform }, path) {
  if (!nodes?.length) return null;
  const windows = platform === "windows";
  const parts = (value) => String(value || "").split(windows ? /[\\/]+/ : /\/+/).filter(Boolean);
  const root = parts(rootPath);
  const target = parts(dirName(path));
  if (root.some((part, i) => part !== target[i])) return null;
  let at = 0;
  for (const part of target.slice(root.length)) {
    const next = (nodes[at].c || []).find((id) => nodes[id].n === part);
    if (next === undefined) break;
    at = next;
  }
  return at;
}

function createView(id) {
  const copy = COPY[id];
  return {
    id,

    mount(root, ctx) {
      const { ui } = ctx;
      Object.assign(this, { ctx, root, visible: false, kind: "all", query: "", sort: "size", direction: "desc", minAge: "90", files: [], progress: null });
      this.page = ui.h("div", { class: "page" });
      root.append(this.page);
      this.search = ui.searchField({ placeholder: "Search files", width: 200, onInput: (text) => { this.query = text; this.apply(); } });
      this.render();
    },
    show() {
      this.visible = true;
      this.toolbar();
      this.list?.refresh();
    },
    hide() { this.visible = false; },
    update(change) {
      if (change === "scan") {
        this.render();
        if (this.visible) this.toolbar();
      } else if (change === "progress") this.tick();
    },

    toolbar() {
      const wanted = Boolean(this.list);
      if (wanted && this.search.isConnected) return; // moving it would drop the caret
      this.ctx.shell.setToolbar({ trailing: wanted ? this.search : null });
    },

    // ---- states ----------------------------------------------------------

    render() {
      const { ctx, page } = this;
      const { ui, scan } = ctx;
      const s = ctx.store.state;
      if (s.scanning && s.payload && this.list && this.shown === s.payload) return; // old results stay while rescanning
      const { scrollTop } = this.root; // read before the list goes and the page gets short
      this.list?.destroy();
      this.list = null;
      this.progress = null;
      this.shown = null;

      const state = (node) => ui.fill(page, ui.h("div", { class: "view-center" }, node));
      if (s.scanning && (!s.payload || s.scanMode === "cache")) {
        this.progress = ui.progressState({ title: "Scanning", action: ui.button({ label: "Stop", onClick: () => scan.cancel() }) });
        this.tick();
        state(this.progress);
        return;
      }
      if (s.scanError && !s.payload) {
        state(ui.errorState({ title: "The scan did not finish", message: s.scanError, action: ui.button({ label: "Try again", variant: "primary", onClick: () => scan.start({ mode: "whole" }) }) }));
        return;
      }
      if (!s.payload || s.scanMode === "cache") {
        const message = s.payload
          ? "The last scan only looked for known caches. Run a full scan to list files. It reads names, sizes and dates, not contents."
          : `${copy.blurb} Scan to see them.`;
        state(ui.emptyState({ icon: id, title: copy.title, message, action: ui.button({ label: "Scan", variant: "primary", size: "lg", onClick: () => scan.start({ mode: "whole" }) }) }));
        return;
      }
      this.files = (copy.source(s.payload.analysis) || []).map((file) => ({ ...file, haystack: `${file.name} ${tildify(file.path, s.homePath)}`.toLowerCase() }));
      if (!this.files.length) {
        state(ui.emptyState({ icon: id, title: copy.emptyTitle, message: copy.emptyMessage }));
        return;
      }
      this.shown = s.payload;
      this.results(s);
      this.root.scrollTop = scrollTop;
    },

    tick() {
      const { progress } = this.ctx.store.state;
      if (!this.progress || !progress) return;
      this.progress.set({ title: progress.label, message: progress.files ? `${count(progress.files)} files` : "" });
    },

    // ---- results ---------------------------------------------------------

    results(s) {
      const { ctx, page } = this;
      const { ui } = ctx;
      const total = this.files.reduce((sum, file) => sum + file.reclaimable_size, 0);
      this.largest = Math.max(1, ...this.files.map((file) => file.reclaimable_size));
      this.now = Date.now() / 1000;

      const kinds = new Map();
      for (const file of this.files) kinds.set(file.category, (kinds.get(file.category) || 0) + 1);
      if (this.kind !== "all" && !kinds.has(this.kind)) this.kind = "all";
      this.kinds = [["all", "All"], ...[...kinds].sort((a, b) => b[1] - a[1]).map(([category]) => [category, kindLabel(category)])].map(([value, label]) => {
        const number = ui.h("span", { class: "files-kind-count" });
        const el = ui.h("button", {
          type: "button", class: "files-kind", onclick: () => { this.kind = value; this.apply(); },
        }, value !== "all" && icon(categoryIcon(value), 15), ui.h("span", null, label), number);
        return { value, el, number };
      });

      this.list = ui.virtualList({
        items: [], rowHeight: ROW, key: (file) => file.path, role: "rowgroup",
        render: (file) => this.row(file),
        onActivate: (file) => ctx.reveal(file.path),
      });
      this.header = ui.tableHeader({
        columns: [
          { id: "name", label: "Name", sortable: true, first: "asc" },
          { id: "bar", label: "" },
          { id: "size", label: "Size", align: "end", sortable: true },
          { id: "age", label: "Last changed", align: "end", sortable: true, first: "asc" },
          { id: "actions", label: "", ariaLabel: "Actions" },
        ],
        sort: this.sort, direction: this.direction,
        onSort: (sort, direction) => { this.sort = sort; this.direction = direction; this.apply(); },
      });
      this.table = ui.h("div", { class: "files-table", role: "table", "aria-label": copy.title }, this.header, ui.h("div", { class: "list" }, this.list.el));
      this.none = ui.h("div");
      this.tally = ui.h("span", { class: "tabular", role: "status" });

      const unreadable = Number(s.payload.stats?.unreadable) || 0;
      ui.fill(page,
        ui.pageHeader({
          title: copy.title, subtitle: copy.subtitle(this.files, total, placeName(s)),
          actions: id === "old" ? ui.select({ label: "Age", options: AGES, value: this.minAge, onChange: (value) => { this.minAge = value; this.apply(); } }) : null,
        }),
        ui.h("div", { class: "files-kinds", role: "group", "aria-label": "Kind" }, this.kinds.map((kind) => kind.el)),
        ui.h("div", { class: "files-note" }, icon("eye", 14),
          ui.h("span", null, "View only. CacheReaper never removes these files."), this.tally),
        this.table, this.none,
        unreadable > 0 && ui.h("p", { class: "files-foot" }, `${plural(unreadable, "folder")} could not be read, so some files may be missing.`));
      this.apply();
    },

    apply() {
      if (!this.list) return;
      const { ui } = this.ctx;
      const words = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const cutoff = id === "old" ? this.now - Number(this.minAge) * DAY : Infinity;
      const found = this.files.filter((file) => (id !== "old" || this.minAge === "90" || file.mtime <= cutoff) && words.every((word) => file.haystack.includes(word)));
      // Counts follow the search and the age, so a chip never promises an empty list.
      const counts = new Map([["all", found.length]]);
      for (const file of found) counts.set(file.category, (counts.get(file.category) || 0) + 1);
      for (const { value, el, number } of this.kinds) {
        const n = counts.get(value) || 0;
        number.textContent = count(n);
        el.setAttribute("aria-pressed", String(this.kind === value));
        el.disabled = !n && this.kind !== value;
      }

      const shown = this.kind === "all" ? found : found.filter((file) => file.category === this.kind);
      const flip = this.direction === "asc" ? 1 : -1;
      const by = {
        name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
        size: (a, b) => a.reclaimable_size - b.reclaimable_size,
        age: (a, b) => a.mtime - b.mtime,
      }[this.sort];
      shown.sort((a, b) => flip * by(a, b) || b.reclaimable_size - a.reclaimable_size || (a.path < b.path ? -1 : 1));

      this.table.hidden = !shown.length;
      this.table.setAttribute("aria-rowcount", String(shown.length + 1)); // with the header
      this.list.setItems(shown);
      const narrowed = shown.length !== this.files.length;
      this.tally.textContent = narrowed && shown.length ? `${plural(shown.length, "file")}, ${human(shown.reduce((sum, file) => sum + file.reclaimable_size, 0))}` : "";
      ui.fill(this.none, !shown.length && ui.emptyState({
        icon: "search", compact: true, title: "No matching files", message: "Try another word, kind or age.",
        action: ui.button({ label: "Clear filters", onClick: () => this.clear() }),
      }));
    },

    clear() {
      this.query = "";
      this.kind = "all";
      this.minAge = "90";
      this.search.setValue("");
      this.render();
    },

    row(file) {
      const { ctx } = this;
      const { ui } = ctx;
      const showOnMap = () => {
        const node = folderNode(ctx.store.state, file.path);
        if (node === null) ctx.ui.toast("This file is outside the scanned folder.");
        else ctx.navigate("map", { node, path: file.path });
      };
      const share = Math.max(0.012, file.reclaimable_size / this.largest);
      return ui.h("div", {
        class: "row files-row",
        ondblclick: (event) => { if (!event.target.closest("button")) ctx.reveal(file.path); },
        oncontextmenu: (event) => ctx.contextMenu(event, { path: file.path, isFolder: false }, [{ label: "Show on map", icon: "map", onSelect: showOnMap }]),
      },
      ui.h("div", { class: "files-name", role: "cell" },
        ui.h("span", { class: "files-icon", dataset: { tip: kindLabel(file.category) } }, icon(categoryIcon(file.category), 18)),
        ui.h("div", { class: "row-text" },
          ui.h("div", { class: "row-title", dataset: { tip: file.name } }, file.name),
          ui.h("div", { class: "row-subtitle" }, ui.pathText(dirName(file.path))))),
      ui.h("div", { class: "files-bar", "aria-hidden": "true" }, ui.h("i", { style: { transform: `scaleX(${share})` } })),
      ui.h("div", { class: "files-size tabular", role: "cell" }, human(file.reclaimable_size)),
      ui.h("div", { class: "files-age tabular", role: "cell", dataset: file.mtime ? { tip: new Date(file.mtime * 1000).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) } : {} }, ago(file.mtime)),
      ui.h("div", { class: "files-actions", role: "cell" },
        ui.button({ icon: "map", variant: "plain", tip: "Show on map", ariaLabel: `Show ${file.name} on map`, onClick: showOnMap }),
        ui.button({ icon: "reveal", variant: "plain", tip: `Show in ${ctx.fileManager()}`, ariaLabel: `Show ${file.name} in ${ctx.fileManager()}`, onClick: () => ctx.reveal(file.path) })));
    },
  };
}

export const large = createView("large");
export const old = createView("old");
