// Duplicates: exact copies, removed one at a time with the evidence of the last
// "all" scan, and similar media, which can only be reviewed.
import { age, count, human, plural } from "../core/format.js";
import { categoryIcon, icon } from "../core/icons.js";
import { errorText } from "../core/ipc.js";
import { referenceRootFor } from "../profiles.js";

const FIRST_ROWS = 24; // a group can have hundreds of copies
const KINDS = { image: ["Images", "photo", "photos"], video: ["Video", "video", "videos"], audio: ["Audio", "recording", "recordings"] };
const ago = (mtime) => {
  const text = age(mtime);
  return !text ? "" : text === "today" ? "Changed today" : `Changed ${text} ago`;
};

const slashes = (path) => String(path || "").replace(/\\/g, "/").replace(/\/+$/, "");
const inside = (path, root) => Boolean(root) && (path === root || path.startsWith(`${slashes(root)}/`));

/**
 * The scan covered the disk home is on. validate_scan_root() in quarantine.rs
 * then refuses to move any copy, even one in the home folder.
 */
function wholeDisk({ homePath, rootPath }) {
  const root = slashes(rootPath);
  return !root || (/^[A-Za-z]:$/.test(root) && inside(slashes(homePath), root)) || inside("/System/Volumes/Data", root);
}

/** Same limits as allowed_roots() in purge.rs: home, or the scanned folder. */
const outsideReach = (path, s) => wholeDisk(s) || !(inside(slashes(path), slashes(s.homePath)) || inside(slashes(path), slashes(s.rootPath)));

// Lower is more likely to be the original: not in a drop folder, not named like
// a copy, then the oldest, then the shortest path.
function copyScore(file) {
  const path = slashes(file.path);
  return (/\/(Downloads|Desktop|\.?Trash|tmp|Temp)\//i.test(path) ? 2 : 0)
    + (/(\(\d+\)|[ _-]copy( ?\d+)?|[ _-]\d)\.[^./]+$/i.test(path) ? 1 : 0);
}
const likelyOriginal = (a, b) => copyScore(a) - copyScore(b) || a.mtime - b.mtime || a.path.length - b.path.length || (a.path < b.path ? -1 : 1);

export default {
  id: "duplicates",

  mount(root, ctx) {
    Object.assign(this, {
      ctx, root, tab: "exact", shown: null, progress: null,
      keep: new Map(), // hash -> path the person chose to keep
      open: new Map(), // group id -> disclosure state
      moved: new Map(), // path -> what happened, until the next scan
      busy: null, // path being checked
      spent: null, // scan_id whose evidence was used up by an action
    });
    this.page = ctx.ui.h("div", { class: "page" });
    root.append(this.page);
    this.render();
  },
  /** With { path }, open the group that holds this copy and point at it. */
  show({ path } = {}) {
    const group = path && this.shown?.analysis?.duplicate_groups?.find((each) => each.files.some((file) => file.path === path));
    if (!group) return;
    this.tab = "exact";
    this.open.set(group.hash, true);
    this.target = path;
    this.render();
    const row = [...this.host.querySelectorAll(".duplicates-copy")].find((el) => el.dataset.path === path);
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row.focus({ preventScroll: true });
  },
  hide() { this.target = null; },
  update(change) {
    if (change === "progress") this.tick();
    else if (change === "scan" || change === "config") this.render();
  },

  // ---- states ------------------------------------------------------------

  render() {
    const { ctx, page } = this;
    const { ui, scan, store } = ctx;
    const s = store.state;
    const ready = Boolean(s.payload) && s.scanMode === "all";
    const state = (node) => { this.shown = null; ui.fill(page, ui.h("div", { class: "view-center" }, node)); };
    this.progress = null;

    if (s.scanning && !ready) {
      this.progress = ui.progressState({ title: "Scanning", action: ui.button({ label: "Stop", onClick: () => scan.cancel() }) });
      this.tick();
      state(this.progress);
      return;
    }
    const start = (label, variant = "primary") => ui.button({ label, variant, size: "lg", onClick: () => scan.start({ mode: "all" }) });
    if (s.scanError && !s.payload) {
      state(ui.errorState({ title: "The scan did not finish", message: s.scanError, action: start("Try again") }));
      return;
    }
    if (!ready) {
      state(ui.emptyState({
        pet: true, title: "Find duplicate files",
        message: "CacheReaper reads the contents of files that could match. This happens on your computer and nothing is uploaded.",
        action: start("Find duplicates", "brand"),
      }));
      return;
    }
    if (this.shown !== s.payload) {
      if (this.spent !== s.payload.scan_id) this.moved.clear();
      this.shown = s.payload;
    }
    const { scrollTop } = this.root;
    const focused = this.page.contains(document.activeElement);
    this.results(s);
    this.root.scrollTop = scrollTop;
    if (focused && document.activeElement === document.body) this.root.focus({ preventScroll: true });
  },

  tick() {
    const { progress } = this.ctx.store.state;
    if (!this.progress || !progress) return;
    this.progress.set({ title: progress.label, message: progress.files ? `${count(progress.files)} files` : "" });
  },

  // ---- results -----------------------------------------------------------

  results(s) {
    const { ui } = this.ctx;
    const { analysis = {}, stats = {} } = s.payload;
    const media = s.payload.media || {};
    const groups = analysis.duplicate_groups || [];
    const similar = media.groups || [];
    const unreadable = Number(stats.unreadable) || 0;

    const tabs = ui.segmented({
      label: "Show", value: this.tab,
      options: [{ value: "exact", label: "Exact copies" }, { value: "similar", label: "Similar media" }],
      onChange: (value) => { this.tab = value; this.body(s, groups, similar); },
    });
    this.host = ui.h("div");
    this.head = ui.pageHeader({ title: "Duplicates", subtitle: " ", actions: tabs });
    ui.fill(this.page, this.head, this.host,
      unreadable > 0 && ui.h("p", { class: "duplicates-foot" }, `${plural(unreadable, "folder")} could not be read, so some copies may be missing.`));
    this.body(s, groups, similar);
  },

  body(s, groups, similar) {
    const { ui } = this.ctx;
    const exact = this.tab === "exact";
    this.head.setSubtitle(exact
      ? "Files with exactly the same contents. Every byte was compared."
      : "Files that look or sound alike but are not identical. View only.");
    ui.fill(this.host, exact ? this.exact(s, groups) : this.similar(s.payload.media || {}, similar));
  },

  exact(s, groups) {
    const { ctx } = this;
    const { ui, scan } = ctx;
    const { analysis = {}, scan_id } = s.payload;
    const warnings = (analysis.warnings || []).map((text) => ui.notice({ tone: "warning", text }));
    if (!analysis.content_analysis_complete) {
      return [...warnings, ui.errorState({
        title: "The comparison did not finish", message: "No files can be moved until every copy has been checked.",
        action: ui.button({ label: "Try again", variant: "primary", disabled: s.scanning, onClick: () => scan.start({ mode: "all" }) }),
      })];
    }
    if (!groups.length) {
      return [...warnings, ui.emptyState({ pet: true, title: "No duplicates", message: "No two files of 1 MB or more have the same contents." })];
    }
    const spent = this.spent === scan_id;
    const status = wholeDisk(s) && !s.scanning
      ? ui.notice({ text: "An entire disk scan can only show copies. Scan your home folder to move them.", action: ui.button({ label: "Scan home folder", size: "sm", onClick: () => scan.start({ scope: scan.SCOPES.home(), mode: "all" }) }) })
      : spent && !s.scanning
      ? ui.notice({ text: "The files changed, so they need to be compared again before you move another one.", action: ui.button({ label: "Compare again", size: "sm", onClick: () => scan.rescan() }) })
      : null;
    const { value, unit } = ctx.format.sizeParts(analysis.duplicate_reclaimable_bytes);
    const extra = groups.reduce((sum, group) => sum + group.files.length - 1, 0);
    return [
      status && ui.h("div", { class: "duplicates-status" }, status),
      warnings.length ? ui.h("div", { class: "duplicates-status" }, warnings) : null,
      ui.h("div", { class: "duplicates-total" },
        ui.h("div", { class: "duplicates-figure tabular" }, value, ui.h("span", null, unit)),
        ui.h("p", null, ui.h("strong", null, `used by ${plural(extra, "extra copy", "extra copies")}`),
          s.scanning
            ? ui.h("span", { class: "duplicates-wait", role: "status" }, ui.spinner(12), "Checking your files again. You can move another one when this finishes.")
            : ui.h("span", null, "Keep one file from each group. Files in the Trash use space until you empty it. Quarantined files use space until you delete them in History."))),
      ui.h("div", { class: "duplicates-groups" }, groups.map((group, i) => this.group(s, group, i === 0, s.scanning || spent))),
    ];
  },

  /** Which copy to keep, and why each of the others can or cannot be moved. */
  arrange(s, group) {
    const roots = s.config?.reference_roots || [];
    const files = group.files.map((file) => ({ file, reference: referenceRootFor(file.path, roots), outside: outsideReach(file.path, s) }));
    const chosen = this.keep.get(group.hash);
    const rank = (entry) => (entry.reference ? 0 : entry.file.path === chosen ? 1 : entry.outside ? 2 : 3);
    files.sort((a, b) => Number(this.moved.has(a.file.path)) - Number(this.moved.has(b.file.path)) || rank(a) - rank(b) || likelyOriginal(a.file, b.file));
    files.forEach((entry, i) => { entry.kept = i === 0; });
    return files;
  },

  group(s, group, first, locked) {
    const { ui } = this.ctx;
    const files = this.arrange(s, group);
    const keeper = files[0].file;
    const isOpen = this.open.has(group.hash) ? this.open.get(group.hash) : first;
    const rows = ui.h("div", { class: "duplicates-rows" });
    let built = false;
    const build = (all) => {
      built = true;
      const visible = all ? files : files.slice(0, FIRST_ROWS);
      ui.fill(rows, visible.map((entry) => this.copyRow(group, entry, files, locked)),
        visible.length < files.length && ui.h("div", { class: "duplicates-more" }, ui.button({ label: `Show all ${count(files.length)} copies`, size: "sm", onClick: () => build(true) })));
    };
    if (isOpen) build(files.findIndex((entry) => entry.file.path === this.target) >= FIRST_ROWS);
    return ui.card({ padded: false, class: "duplicates-card" }, ui.disclosure({
      open: isOpen,
      onToggle: (on) => { this.open.set(group.hash, on); if (on && !built) build(false); },
      summary: this.summary(keeper.category, keeper.name, `${plural(files.length, "identical file")}, ${human(group.logical_size)} each`, human(group.reclaimable_size), "extra"),
      content: rows,
    }));
  },

  summary(category, title, detail, figure, unit, tip) {
    const { ui } = this.ctx;
    return ui.h("span", { class: "duplicates-summary" },
      ui.h("span", { class: "duplicates-icon" }, icon(categoryIcon(category), 18)),
      ui.h("span", { class: "row-text" }, ui.h("span", { class: "row-title" }, title), ui.h("span", { class: "row-subtitle" }, detail)),
      ui.h("span", { class: "duplicates-size tabular", dataset: tip ? { tip } : {} }, ui.h("strong", null, figure), unit && ` ${unit}`));
  },

  copyRow(group, entry, files, locked) {
    const { ctx } = this;
    const { ui } = ctx;
    const { file, reference, outside, kept } = entry;
    const moved = this.moved.get(file.path);
    const busy = this.busy === file.path;
    const movable = !reference && !outside && !kept && !moved;
    const canKeep = movable && !files[0].reference;
    const extra = canKeep
      ? [{ label: "Keep this one instead", icon: "check-circle", onSelect: () => { this.keep.set(group.hash, file.path); this.open.set(group.hash, true); this.render(); } }]
      : [];
    const menu = (event) => ctx.contextMenu(event, { path: file.path, isFolder: false }, extra);

    let action;
    if (moved) action = ui.chip(moved, "check");
    else if (busy) action = ui.h("span", { class: "duplicates-checking" }, ui.spinner(14), "Checking");
    else if (reference) action = this.tag("Protected", "lock", `In your reference folder ${reference}`);
    else if (outside) action = this.tag("View only", "eye", wholeDisk(ctx.store.state) ? "Scan your home folder to move copies." : "Outside your home folder. CacheReaper will not move it.");
    else if (kept) action = this.tag("Keep", "check", "Suggested copy to keep. You can choose another one.");
    else {
      const disabled = locked || Boolean(this.busy);
      action = [
        ui.button({ label: "Move to Trash", size: "sm", disabled, ariaLabel: `Move ${file.path} to Trash`, onClick: () => this.move("trash", group, file, files) }),
        ui.button({ label: "Quarantine", size: "sm", variant: "plain", disabled, tip: "Set aside in CacheReaper. You can restore it from History.", ariaLabel: `Quarantine ${file.path}`, onClick: () => this.move("quarantine", group, file, files) }),
      ];
    }
    return ui.h("div", { class: ["duplicates-copy", kept && !moved && "is-kept", moved && "is-moved", file.path === this.target && "is-target"], dataset: { path: file.path }, tabindex: "-1", oncontextmenu: menu },
      ui.h("div", { class: "row-text" },
        ui.h("div", { class: "duplicates-path" }, ui.pathText(file.path)),
        ui.h("div", { class: "row-subtitle" }, ago(file.mtime))),
      ui.h("div", { class: "duplicates-actions" }, action,
        ui.button({ icon: "reveal", size: "sm", variant: "plain", disabled: Boolean(moved), tip: `Show in ${ctx.fileManager()}`, ariaLabel: `Show ${file.path} in ${ctx.fileManager()}`, onClick: () => ctx.reveal(file.path) }),
        ui.button({ icon: "more", size: "sm", variant: "plain", disabled: Boolean(moved), tip: "More", ariaLabel: `More actions for ${file.path}`, onClick: menu })));
  },

  tag(text, name, tip) {
    const el = this.ctx.ui.chip(text, name);
    el.dataset.tip = tip;
    return el;
  },

  // ---- moving one copy ---------------------------------------------------

  async move(action, group, file, files) {
    const { ctx } = this;
    const { ui, store, scan } = ctx;
    const trash = action === "trash";
    const { payload } = store.state;
    if (this.busy || this.spent === payload.scan_id) return;
    const wait = scan.busyReason();
    if (wait) { ui.toast(wait); return; }
    const stays = files.find((entry) => entry.file.path !== file.path && !this.moved.has(entry.file.path)).file;
    const line = (label, path) => ui.h("div", null, ui.h("dt", null, label), ui.h("dd", null, path));
    const agreed = await ui.confirmDialog({
      title: trash ? `Move “${file.name}” to the Trash?` : `Quarantine “${file.name}”?`,
      message: trash
        ? "CacheReaper compares the copies again first and stops if anything changed. You can restore the file from the Trash. If the Trash is not available, it goes to Quarantine instead."
        : "CacheReaper compares the copies again first and stops if anything changed. You can restore the file from History. This does not free space yet.",
      content: ui.h("dl", { class: "duplicates-confirm" }, line(trash ? "Move" : "Quarantine", file.path), line("Keep", stays.path)),
      confirmLabel: trash ? "Move to Trash" : "Quarantine",
    });
    // A scan may have started or finished while the question was open.
    if (!agreed || this.busy) return;
    if (store.state.scanning || store.state.payload !== payload) {
      ui.toast("The results changed. Nothing was moved.");
      return;
    }

    this.busy = file.path;
    this.render();
    let result;
    try {
      const input = { scan_id: payload.scan_id, hash: group.hash, path: file.path };
      result = await scan.changeFiles(() => (trash
        ? ctx.call("trash_duplicate", { input, fallbackToQuarantine: true })
        : ctx.call("quarantine_duplicate", { input })));
    } catch (error) {
      const message = errorText(error);
      this.busy = null;
      const refused = scan.refusal(error);
      if (refused) {
        this.render();
        ui.toast(`${refused} Nothing was moved.`);
        return;
      }
      console.error(error);
      if (/scan again/i.test(message)) this.spent = payload.scan_id;
      this.render();
      ui.alertDialog({ title: `Could not move “${file.name}”`, message: "CacheReaper stopped because something did not check out.", detail: message });
      return;
    }

    this.busy = null;
    this.spent = payload.scan_id; // one move uses up the evidence; only a new scan allows another
    const fellBack = trash && result?.action === "quarantine";
    this.moved.set(file.path, trash && !fellBack ? "In Trash" : "Quarantined");
    this.open.set(group.hash, true);
    this.render();
    if (fellBack) {
      ui.alertDialog({ title: "Moved to Quarantine instead", message: "The Trash was not available. You can restore the file from History.", detail: result.trash_error });
    } else {
      ui.toast(trash ? `Moved “${file.name}” to the Trash` : `“${file.name}” is in Quarantine`, { tone: "success", action: { label: "Show History", onSelect: () => ctx.navigate("history") } });
    }
    if (!store.state.scanning) scan.rescan();
  },

  // ---- similar media -----------------------------------------------------

  similar(media, groups) {
    const { ctx } = this;
    const { ui } = ctx;
    const compared = ["image", "video", "audio"].map((kind) => [Number(media[`${kind}_candidates`]) || 0, KINDS[kind]]).filter(([n]) => n)
      .map(([n, [, one, many]]) => plural(n, one, many));
    const skipped = Number(media.skipped) || 0;
    const warnings = media.warnings || [];
    const foot = [
      compared.length && `Compared ${compared.join(", ")}.`,
      skipped > 0 && !warnings.length && `${plural(skipped, "file")} could not be read.`,
      ...warnings,
    ].filter(Boolean).join(" ");
    if (!media.complete && !groups.length) {
      return ui.emptyState({ icon: "warning", title: "The comparison did not finish", message: warnings.join(" ") || "Scan again to look for similar photos, videos and audio." });
    }
    if (!groups.length) return [ui.emptyState({ pet: true, title: "No similar media", message: "No photos, videos or recordings look or sound alike." }), foot && ui.h("p", { class: "duplicates-foot" }, foot)];

    return [
      !media.complete && ui.h("div", { class: "duplicates-status" }, ui.notice({ tone: "warning", text: "This comparison is incomplete. There may be more matches." })),
      ui.h("div", { class: "duplicates-groups" }, groups.map((group, i) => {
        const [category, one, many] = KINDS[group.kind] || ["Other", "file", "files"];
        const files = [...(group.files || [])].sort((a, b) => b.allocated_bytes - a.allocated_bytes);
        const id = `similar:${group.id}`;
        const rows = files.map((file) => ui.h("div", { class: "duplicates-copy", oncontextmenu: (event) => ctx.contextMenu(event, { path: file.path, isFolder: false }) },
          ui.h("div", { class: "row-text" }, ui.h("div", { class: "duplicates-path" }, ui.pathText(file.path)), ui.h("div", { class: "row-subtitle" }, ago(file.modified_at))),
          ui.h("div", { class: "duplicates-actions" }, ui.h("strong", { class: "tabular" }, human(file.allocated_bytes)),
            ui.button({ icon: "reveal", size: "sm", variant: "plain", tip: `Show in ${ctx.fileManager()}`, ariaLabel: `Show ${file.path} in ${ctx.fileManager()}`, onClick: () => ctx.reveal(file.path) }))));
        const match = `${Math.round(Number(group.similarity_millis || 0) / 10)}%`;
        return ui.card({ padded: false, class: "duplicates-card" }, ui.disclosure({
          open: this.open.has(id) ? this.open.get(id) : i === 0,
          onToggle: (on) => this.open.set(id, on),
          summary: this.summary(category, files.length ? ctx.format.baseName(files[0].path) : "", `${plural(files.length, `similar ${one}`, `similar ${many}`)}`, match, "alike", `Lowest match in this group. Method: ${group.algorithm}`),
          content: ui.h("div", { class: "duplicates-rows" }, rows),
        }));
      })),
      foot && ui.h("p", { class: "duplicates-foot" }, foot),
    ];
  },
};
