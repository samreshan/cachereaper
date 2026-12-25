// Big Folders: what the large folders that no cleaning rule explains are, and
// why it says so. Labels come from the scan. Only an unmodified download gets a
// Clean button, and that goes through the same review as everything else.
import { age as ageOf, count, human, plural } from "../core/format.js";
import { icon } from "../core/icons.js";

const LABELS = {
  irreplaceable: "Irreplaceable",
  "in-use": "In use",
  "made-here": "Probably made here",
  "not-sure": "Not sure, keep",
  "maybe-downloadable": "Maybe downloadable",
  rebuildable: "Can be rebuilt",
  downloadable: "Can be downloaded again",
};
const SUBTITLE = "What your largest folders are, and what in them can be downloaded again.";

export default {
  id: "folders",

  mount(root, ctx) {
    Object.assign(this, { ctx, root, open: new Set(), progress: null, shown: null, cleaning: false });
    this.page = ctx.ui.h("div", { class: "page" });
    root.append(this.page);
    this.render();
  },
  show() {},
  hide() {},
  update(change) {
    if (change === "scan" || change === "gone") this.render(change === "gone");
    else if (change === "progress") this.tick();
    else if (change === "config" && this.shown) this.render(true); // a folder may be protected now
  },

  tick() {
    const { progress } = this.ctx.store.state;
    if (!this.progress || !progress) return;
    this.progress.set({ title: progress.label, message: progress.files ? `${count(progress.files)} files` : "" });
  },

  render(force = false) {
    const { ui, scan, store } = this.ctx;
    const s = store.state;
    this.progress = null;
    const state = (node) => { this.shown = null; ui.fill(this.page, ui.h("div", { class: "view-center" }, node)); };
    const start = (label, variant = "primary") => ui.button({ label, variant, size: "lg", disabled: s.scanning, onClick: () => scan.start({ mode: "whole" }) });

    if (s.scanning && !s.payload) {
      this.progress = ui.progressState({ title: "Scanning", action: ui.button({ label: "Stop", onClick: () => scan.cancel() }) });
      this.tick();
      state(this.progress);
    } else if (s.scanError && !s.payload) {
      state(ui.errorState({ title: "The scan did not finish", message: s.scanError, action: start("Try again") }));
    } else if (!s.payload) {
      state(ui.emptyState({ pet: true, title: "Big Folders", message: `${SUBTITLE} Scan to see them.`, action: start("Scan", "brand") }));
    } else if (s.scanMode === "cache") {
      state(ui.emptyState({ icon: "folders", title: "A full scan is needed", message: "The last scan only looked for known caches. A full scan reads names, sizes and dates, and the scripts and notes beside a big folder.", action: start(s.scanning ? "Scanning" : "Scan") }));
    } else if (force || !(s.scanning && this.shown === s.payload)) { // keep the old results in place
      this.shown = s.payload;
      const { scrollTop } = this.root;
      this.results(s);
      this.root.scrollTop = scrollTop;
    }
  },

  results(s) {
    const { ui, selection } = this.ctx;
    this.findings = new Map(s.findings.filter((finding) => finding.to_trash).map((finding) => [finding.path, finding]));
    const folders = s.payload.big_folders || [];
    const ready = [...this.findings.values()].filter((finding) => selection.canSelect(finding.node_id));
    const bytes = ready.reduce((sum, finding) => sum + finding.reclaimable_size, 0);
    ui.fill(this.page,
      ui.pageHeader({
        title: "Big Folders", subtitle: SUBTITLE,
        actions: ready.length ? ui.button({ label: `Review ${human(bytes)} of downloads`, variant: "primary", onClick: () => this.clean(ready) }) : null,
      }),
      folders.length
        ? ui.list(folders.map((folder) => this.folder(folder, 0, "")))
        : ui.h("div", { class: "list" }, ui.emptyState({ icon: "check-circle", compact: true, title: "No big folder to explain", message: "This page looks for folders of 500 MB or more in your projects that are not caches. It leaves out Library, Movies, Music, Pictures, hidden folders, and loose files beside a project or a bigger folder. The Disk Map shows those." })),
      folders.length > 0 && ui.h("p", { class: "folders-foot" }, "Labels are a best guess from what is on this Mac. When unsure, CacheReaper says keep."));
  },

  /** A row, and under it the rows of its parts when it is open. */
  folder(folder, level, within) {
    const { ctx } = this;
    const { ui } = ctx;
    const { h } = ui;
    const name = level ? folder.path.slice(within.length).replace(/^[\\/]/, "") : ctx.format.baseName(folder.path);
    const finding = this.findings.get(folder.path);
    const gone = this.isGone(folder);
    const canClean = finding && ctx.selection.canSelect(finding.node_id);
    const parts = folder.parts || [];
    const inside = this.downloadsIn(folder);
    const isOpen = () => this.open.has(folder.path);

    const holder = h("div", { class: "folders-item" });
    const nested = h("div", { class: "folders-parts" });
    const toggle = parts.length > 0 && h("button", {
      type: "button", class: "folders-toggle", "aria-label": `Parts of ${name}`,
      onclick: () => { this.open[isOpen() ? "delete" : "add"](folder.path); draw(); },
    }, icon("chevron-right", 12));
    const draw = () => {
      if (toggle) toggle.setAttribute("aria-expanded", String(isOpen()));
      nested.hidden = !isOpen();
      if (isOpen() && !nested.childNodes.length) nested.append(...parts.map((part) => this.folder(part, level + 1, folder.path)));
    };
    const age = folder.modified ? ageOf(folder.modified) : "";
    const row = ui.listRow({
      class: `folders-row folders-level-${level}`,
      leading: toggle || h("span", { class: "folders-toggle" }),
      title: h("span", { class: "folders-title" }, h("span", { class: "folders-name" }, name), h("span", { class: `chip folders-label ${gone ? "" : `folders-${folder.label}`}` }, gone ? "Cleaned" : LABELS[folder.label] || LABELS["not-sure"])),
      subtitle: h("div", { class: "folders-why" },
        level === 0 && ui.pathText(folder.path),
        (gone ? ["Scan again to update this list"] : folder.reasons || []).map((reason) => h("div", null, reason)),
        !gone && this.isPartGone(folder) && h("div", null, "Some of it was cleaned. Scan again to update this list"),
        inside > 0 && folder.label !== "downloadable" && h("div", { class: "folders-inside" }, `${human(inside)} inside can be downloaded again`)),
      meta: age && h("span", { dataset: { tip: "Time since anything inside last changed" } }, age),
      size: human(folder.size), tip: folder.path,
      onContext: (event) => ctx.contextMenu(event, { path: folder.path }),
      trailing: [
        canClean && ui.button({ label: "Clean", size: "sm", ariaLabel: `Clean ${name}`, onClick: () => this.clean([finding]) }),
        ui.button({ icon: "reveal", variant: "plain", tip: `Show in ${ctx.fileManager()}`, ariaLabel: `Show ${name} in ${ctx.fileManager()}`, onClick: () => ctx.reveal(folder.path) }),
      ],
    });
    holder.append(row, nested);
    draw();
    return holder;
  },

  /** True for a download that was cleaned since the scan, and a folder that only held those. */
  isGone(folder) {
    const finding = this.findings.get(folder.path);
    if (finding) return this.ctx.tree.isGone(finding.node_id);
    return folder.label === "downloadable" && folder.parts.length > 0 && folder.parts.every((part) => this.isGone(part));
  },

  /** True when something somewhere below a folder was cleaned since the scan. */
  isPartGone(folder) {
    return (folder.parts || []).some((part) => this.isGone(part) || this.isPartGone(part));
  },

  /** Bytes of downloads somewhere below a folder. */
  downloadsIn(folder) {
    return (folder.parts || []).reduce((sum, part) => sum + (this.isGone(part) ? 0 : part.label === "downloadable" && !part.parts.length ? part.size : this.downloadsIn(part)), 0);
  },

  /** Choose these and open the clean sheet. Backing out restores the earlier selection. */
  async clean(findings) {
    const { store, selection, flows, scan, ui } = this.ctx;
    if (this.cleaning) return;
    const busy = scan.busyReason();
    if (busy) { ui.toast(busy); return; }
    this.cleaning = true;
    const { payload } = store.state;
    const before = selection.ids();
    selection.replace(findings.map((finding) => finding.node_id));
    try {
      const cleaned = await flows.clean();
      if (!cleaned && store.state.payload === payload) selection.replace(before);
    } finally {
      this.cleaning = false;
    }
  },
};
