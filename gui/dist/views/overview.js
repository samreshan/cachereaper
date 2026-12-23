// Overview: what fills the volume, what can be cleaned safely, and where to go
// next. One render() builds every state; "progress" only changes live text.
import { pet, restingPet } from "../core/brand.js";
import { diagnostics, healthWarnings } from "../health.js";

const DAY = 86_400_000;
const KINDS_SHOWN = 6;

const PARTS = {
  cache: ["walking", "summarizing"],
  whole: ["walking", "summarizing"],
  all: ["walking", "hashing", "similar-media"],
};
const PART_LABELS = {
  walking: "Reading folders",
  summarizing: "Sorting results",
  hashing: "Comparing contents",
  "similar-media": "Finding similar media",
};

const sum = (list, size) => list.reduce((total, item) => total + (Number(size(item)) || 0), 0);
const rowsOf = (value) => (Array.isArray(value) ? value : []);

/**
 * Split a volume into parts that always add up to its capacity. Sizes come from
 * different counters (scan, filesystem), so each part is limited to what is left.
 */
export function volumeParts({ capacity, free, scanned, safe }) {
  const total = Math.max(0, Number(capacity) || 0);
  const freeBytes = Math.min(total, Math.max(0, Number(free) || 0));
  const used = total - freeBytes;
  const inScan = Math.min(used, Math.max(0, Number(scanned) || 0));
  const clean = Math.min(inScan, Math.max(0, Number(safe) || 0));
  return { total, free: freeBytes, used, safe: clean, scanned: inScan - clean, rest: used - inScan, limited: Number(scanned) > used };
}

export default {
  id: "overview",

  mount(root, ctx) {
    this.ctx = ctx;
    this.root = root;
    this.host = ctx.ui.h("div", { class: "overview" });
    root.append(this.host);
    this.live = null;      // text nodes of the scanning screen
    this.timer = 0;
    this.payload = null;   // payload the fields below belong to
    this.scannedAt = 0;
    this.skipped = [];     // folders macOS kept out of this scan
    this.detailsOpen = false;
    this.render();
  },

  show() {
    this.visible = true;
    this.syncTimer();
  },
  hide() {
    this.visible = false;
    this.syncTimer();
  },

  update(change) {
    if (change === "scan" || change === "config" || change === "stale") this.render();
    else if (change === "progress") this.updateLive();
  },

  render() {
    const { store, ui } = this.ctx;
    const s = store.state;
    const fresh = s.payload && s.payload !== this.payload;
    if (fresh) {
      this.payload = s.payload;
      this.scannedAt = Date.now();
      this.skipped = [];
      this.checkAccess(s.payload);
    }
    this.live = null;
    if (s.payload) {
      const page = this.results(s, Date.now() - this.scannedAt < 300); // the access check redraws at once; let the bar still fill
      ui.fill(this.host, page);
      setTimeout(() => page.classList.remove("is-fresh"), 700); // the bar must show even where animations do not run
    }
    else if (s.scanning) ui.fill(this.host, this.scanning(s));
    else if (s.scanError) ui.fill(this.host, this.failed(s));
    else ui.fill(this.host, this.welcome(s));
    this.updateLive();
    this.syncTimer();
  },

  // ---- before the first result ------------------------------------------

  welcome(s) {
    const { ui, scan, shell, icon } = this.ctx;
    const { h } = ui;
    const where = s.scope.kind === "home" ? "home folder" : s.scope.name; // a saved profile keeps its own name
    const choose = ui.button({ label: "Scan something else", trailingIcon: "chevron-down", size: "lg", onClick: () => ui.menu(choose, shell.scanMenuItems(), { align: "center", label: "What to scan" }) });
    const actions = h("div", { class: "overview-actions" }, ui.button({ label: `Scan ${where}`, variant: "brand", size: "lg", onClick: () => scan.start({ mode: "whole" }) }), choose);
    return h("div", { class: "view-center" }, h("div", { class: "overview-welcome" },
      h("div", { class: "overview-mark" }, restingPet({ wake: actions }).el),
      h("h1", null, "The reaper is resting"),
      h("p", null, "Scan to see what fills your disk and find the caches you can clear."),
      actions,
      h("div", { class: "overview-assurance" }, icon("lock", 14), "Scanning only reads. Nothing is deleted until you confirm.")));
  },

  failed(s) {
    const { ui, scan } = this.ctx;
    return ui.h("div", { class: "view-center" }, ui.errorState({
      title: "The scan could not finish", message: s.scanError,
      action: [ui.button({ label: "Try again", variant: "primary", onClick: () => scan.start() }), ui.button({ label: "Choose folder…", onClick: () => scan.chooseFolder() })],
    }));
  },

  scanning(s) {
    const { ui, scan } = this.ctx;
    const { h } = ui;
    const parts = PARTS[s.progress?.mode] || PARTS.whole;
    const figure = h("div", { class: "overview-count tabular" });
    const unit = h("div", { class: "overview-count-unit" });
    const facts = h("div", { class: "overview-facts tabular" });
    const phase = h("span", { class: "visually-hidden", role: "status" });
    const steps = parts.map((id) => h("li", { dataset: { phase: id } }, h("i", { "aria-hidden": "true" }), PART_LABELS[id]));
    const cancel = ui.button({ label: "Stop", ariaLabel: "Stop scanning", onClick: () => scan.cancel() });
    this.startedAt = Date.now() - (s.progress?.elapsedMs || 0);
    this.live = { figure, unit, facts, phase, steps, parts, cancel };
    return h("div", { class: "view-center" }, h("div", { class: "overview-scanning" },
      h("div", { class: "overview-mark" }, pet({ size: 64, mood: "scan" }).el),
      h("h1", null, "Looking for ghosts"),
      h("p", null, `Scanning ${this.placeName(s)}`),
      figure, unit, ui.progressBar(null, "Scanning"), h("ol", { class: "overview-steps" }, steps), facts, phase, cancel));
  },

  /** "your home folder", "entire disk", or a folder's own name. */
  placeName(s) {
    const name = s.progress?.name || s.scope.name;
    return { "Home folder": "your home folder", "Entire disk": "the entire disk" }[name] || name;
  },

  updateLive() {
    const { live } = this;
    const { store, human, format } = this.ctx;
    const { progress } = store.state;
    if (!live || !progress) return;
    const { files, bytes, cancelling } = progress;
    live.figure.textContent = format.count(files);
    live.figure.classList.toggle("is-waiting", !files);
    live.unit.textContent = files === 1 ? "file found" : "files found";
    const at = live.parts.indexOf(progress.phase);
    live.steps.forEach((step, i) => {
      step.className = i < at ? "is-done" : i === Math.max(0, at) ? "is-current" : "";
    });
    const phase = progress.label || "";
    if (live.phase.textContent !== phase) live.phase.textContent = phase;
    live.facts.textContent = cancelling ? "Stopping" : `${bytes ? `${human(bytes)} measured in ` : ""}${format.duration(Math.max(1000, Math.floor((Date.now() - this.startedAt) / 1000) * 1000)).replace(".0", "")}`;
    live.cancel.disabled = Boolean(cancelling);
  },

  // The scanner reports in bursts. Only the clock runs between them.
  syncTimer() {
    const on = Boolean(this.visible && this.live);
    if (on && !this.timer) this.timer = setInterval(() => this.updateLive(), 1000);
    if (!on && this.timer) { clearInterval(this.timer); this.timer = 0; }
  },

  // ---- results ----------------------------------------------------------

  results(s, fresh) {
    const { ui, groups, format, selection } = this.ctx;
    const { h } = ui;
    const { payload } = s;
    const stats = payload.stats || {};
    const { findings: safe, bytes: safeBytes } = selection.safe();
    const summary = groups.summarizeGroups(s.findings);
    const parts = volumeParts({
      capacity: stats.volume_capacity, free: stats.volume_free, scanned: payload.nodes?.[0]?.s ?? stats.bytes, safe: safeBytes,
    });
    const time = new Date(this.scannedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const subtitle = s.scanning
      ? `Scanning ${this.placeName(s)}. These are your last results.`
      : `${s.scope.name}, ${format.plural(stats.files || 0, "file")}, scanned at ${time}.${s.stale ? " Files have changed since then." : ""}`; // the toolbar offers the rescan

    return h("div", { class: ["page", "overview-page", fresh && "is-fresh"] },
      ui.pageHeader({ title: "Overview", subtitle }),
      this.hero(s, safe, safeBytes, summary),
      parts.total > 0 && this.volume(s, parts),
      this.coverage(s, stats, parts),
      this.cards(s, summary),
      this.lower(s, payload),
      this.details(s, stats));
  },

  hero(s, safe, bytes, summary) {
    const { ui, format, human, navigate, scan } = this.ctx;
    const { h } = ui;
    if (s.cleaned) {
      return h("section", { class: "overview-hero" }, h("div", { class: "overview-hero-text" },
        h("h2", { class: "overview-clear" }, s.scanning ? "Checking what is left" : "Scan again to see what is left"),
        h("p", null, "You cleaned some of this, so the last results are out of date.")),
      h("div", { class: "overview-hero-actions" }, ui.button({ label: "Rescan", variant: "brand", size: "lg", disabled: s.scanning, onClick: () => scan.rescan() })));
    }
    const later = Math.max(0, summary.total - bytes);
    const biggest = ["apps", "developer", "system"].sort((a, b) => summary[b].bytes - summary[a].bytes)[0];
    if (!bytes) {
      return h("section", { class: "overview-hero" }, h("div", { class: "overview-hero-text" },
        h("h2", { class: "overview-clear" }, later ? "Nothing to clean right now" : "No ghosts here"),
        h("p", null, later ? `${human(later)} more can go, but look through it first.` : "Nothing to clean. No caches were found in this scan.")),
      h("div", { class: "overview-hero-actions" }, later
        ? ui.button({ label: "See what was found", variant: "brand", size: "lg", onClick: () => navigate(biggest) })
        : ui.button({ label: "Open Disk Map", size: "lg", onClick: () => navigate("map") })));
    }
    const { value, unit } = format.sizeParts(bytes);
    return h("section", { class: "overview-hero" },
      h("div", { class: "overview-hero-text" },
        h("h2", { "aria-label": `${human(bytes)} can be cleaned safely` },
          h("span", { class: "overview-figure tabular" }, value, h("small", null, unit)),
          h("span", { class: "overview-figure-label" }, "can be cleaned safely")),
        h("p", null, `Your apps and tools make these files again when they need them.${later ? ` ${human(later)} more needs a look first.` : ""}`)),
      h("div", { class: "overview-hero-actions" },
        ui.button({ label: "Review and clean", variant: "brand", size: "lg", disabled: s.scanning, onClick: () => this.clean(safe) })));
  },

  /** Choose the safe items and open the clean flow. Backing out restores the earlier selection. */
  async clean(safe) {
    const { store, selection, flows } = this.ctx;
    if (this.cleaning || store.state.scanning) return;
    this.cleaning = true;
    const { payload } = store.state;
    const before = selection.ids();
    selection.replace(safe.map((f) => f.node_id));
    try {
      const cleaned = await flows.clean();
      if (!cleaned && store.state.payload === payload) selection.replace(before);
    } finally {
      this.cleaning = false;
    }
  },

  volume(s, parts) {
    const { ui, human } = this.ctx;
    const { h } = ui;
    const rest = s.scope.kind === "disk" ? "System and unread" : "Not in this scan";
    const rows = [
      { value: parts.safe, label: "Safe to clean", tone: "low" },
      { value: parts.scanned, label: "Other scanned", tone: "used" },
      { value: parts.rest, label: rest, tone: "used-soft" },
    ];
    const text = [...rows, { value: parts.free, label: "Free" }].filter((row) => row.value > 0).map((row) => `${row.label} ${human(row.value)}`).join(", ");
    return h("section", { class: "overview-volume" },
      ui.capacityBar({ height: 22, total: parts.total, label: `Disk, ${human(parts.total)}. ${text}`, segments: rows.map((row) => ({ ...row, label: `${row.label}: ${human(row.value)}` })) }),
      h("div", { class: "overview-legend" },
        rows.filter((row) => row.value > 0).map((row) => ui.legend(row.tone, row.label, human(row.value))),
        ui.legend("free", "Free", human(parts.free)),
        h("span", { class: "overview-capacity tabular" }, `${human(parts.total)} disk`)));
  },

  // ---- coverage ---------------------------------------------------------

  /** Protected folders are left out by the scanner without a count, so ask. Never prompts. */
  async checkAccess(payload) {
    const { store, call } = this.ctx;
    if (store.state.platform !== "macos") return;
    try {
      const gates = await call("access_status", { root: payload.root_path || null });
      if (this.payload !== payload) return;
      this.skipped = gates.filter((gate) => gate.state !== "granted").map((gate) => gate.label);
      if (this.skipped.length && !store.state.scanning) this.render();
    } catch (error) {
      console.error(error); // the scan is still good without this note
    }
  },

  coverage(s, stats, parts) {
    const { ui, format, flows } = this.ctx;
    const notes = [];
    if (this.skipped.length) {
      const names = this.skipped.length > 1 ? `${this.skipped.slice(0, -1).join(", ")} and ${this.skipped[this.skipped.length - 1]}` : this.skipped[0];
      notes.push(`${names} ${this.skipped.length > 1 ? "were" : "was"} not scanned because access is off.`);
    }
    if (stats.unreadable) notes.push(`${format.plural(stats.unreadable, "folder")} could not be read.`);
    if (stats.excluded) notes.push(`${format.plural(stats.excluded, "folder")} skipped by your settings.`);
    // healthWarnings covers partial scans first; anything after that is about sizes.
    const partial = stats.unreadable > 0 || stats.excluded > 0;
    const odd = healthWarnings(stats).length > (partial ? 1 : 0) || parts.limited;
    if (odd) notes.push("Some sizes do not add up, so the bar is limited to what the disk reports.");
    if (!notes.length) return null;
    const action = this.skipped.length
      ? ui.button({ label: "Change access", size: "sm", onClick: () => flows.onboarding({ review: true }) })
      : ui.button({ label: "Show details", size: "sm", onClick: () => this.openDetails() });
    const strip = ui.notice({ tone: odd ? "warning" : "info", text: notes.join(" "), action });
    if (!odd) strip.classList.add("overview-coverage");
    return strip;
  },

  openDetails() {
    this.detailsOpen = true;
    this.disclosure?.setOpen(true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.disclosure?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
    this.disclosure?.querySelector("button").focus({ preventScroll: true });
  },

  details(s, stats) {
    const { ui, human, format } = this.ctx;
    const { h } = ui;
    const { payload } = s;
    const fact = (name, value) => [h("dt", null, name), h("dd", { class: "tabular selectable" }, value)];
    const bytes = (value) => (value === null || value === undefined ? "Not available" : human(value));
    const boundary = (title, paths) => rowsOf(paths).length > 0 && h("div", { class: "overview-boundary" },
      h("h3", null, title),
      h("ul", null, paths.slice(0, 20).map((path) => h("li", { class: "selectable" }, format.tildify(path, s.homePath)))),
      paths.length > 20 && h("p", null, `and ${format.count(paths.length - 20)} more`));
    const warnings = [...healthWarnings(stats).slice(stats.unreadable > 0 || stats.excluded > 0 ? 1 : 0), ...rowsOf(payload.analysis?.warnings)];
    const fallback = h("textarea", { class: "overview-report", readonly: "", rows: "8", "aria-label": "Diagnostics" });
    fallback.hidden = true;
    const copy = ui.button({ label: "Copy diagnostics", icon: "copy", size: "sm", onClick: async () => {
      const report = diagnostics(payload, { home: s.homePath, platform: navigator.platform || s.platform, version: s.version || "unknown" });
      try {
        await navigator.clipboard.writeText(report);
        ui.toast("Diagnostics copied. Nothing was sent.");
      } catch (_) {
        fallback.value = report;
        fallback.hidden = false;
        fallback.focus();
        fallback.select();
        ui.toast("Select the text and copy it.");
      }
    } });
    this.disclosure = ui.disclosure({
      summary: "Scan details", open: this.detailsOpen, onToggle: (on) => { this.detailsOpen = on; },
      content: h("div", { class: "overview-details card card-padded" },
        h("dl", null,
          fact("Folder", s.rootPath),
          fact("Files", format.count(stats.files)), fact("Folders", format.count(stats.dirs)),
          fact("Time", format.duration(stats.elapsed_ms)),
          fact("On disk", bytes(payload.nodes?.[0]?.s ?? stats.bytes)), fact("Logical size", bytes(stats.logical_bytes)),
          fact("With shared copies", bytes(stats.allocated_reference_bytes)), fact("Shared by several files", bytes(stats.shared_or_snapshot_bytes)),
          fact("Saved for comparison", payload.snapshot_saved ? "Yes" : "No"), fact("Watching for changes", payload.change_monitoring ? "Yes" : "No")),
        warnings.length > 0 && h("ul", { class: "overview-warnings" }, warnings.map((text) => h("li", null, text))),
        boundary("Could not be read", stats.unreadable_paths), boundary("Skipped by your settings", stats.excluded_paths),
        h("div", { class: "overview-copy" }, copy, h("span", null, "Contains folder paths from this scan. Nothing is sent.")), fallback),
    });
    this.disclosure.classList.add("overview-disclosure");
    return this.disclosure;
  },

  // ---- groups -----------------------------------------------------------

  cards(s, summary) {
    const { ui, groups, human, format, icon, navigate, selection } = this.ctx;
    const { h } = ui;
    const { payload } = s;
    const analysis = payload.analysis || {};
    const cacheOnly = s.scanMode === "cache";
    const card = ({ id, title, size, note, bar }) => ui.card({ class: "overview-card", onClick: () => navigate(id), label: `${title}. ${size}. ${note}` },
      h("span", { class: "overview-card-head" }, icon(id, 20), h("span", null, title), icon("chevron-right", 12)),
      h("span", { class: ["overview-card-size", "tabular", !/^\d/.test(size) && "is-text"] }, size),
      h("span", { class: "overview-card-note" }, note), bar);

    const found = ["apps", "developer", "system"].map((id) => {
      const group = summary[id];
      const only = !group.bytes && group.reviewOnlyBytes > 0;
      const outside = only && group.findings.every((f) => selection.resolve(f.node_id).reason === "outside");
      const note = !group.count ? "Nothing found" : only ? (outside ? "View only, outside your home folder" : "View only")
        : `${format.plural(group.count, "item")}${group.safeBytes >= group.bytes ? ", all safe" : group.safeBytes ? `, ${human(group.safeBytes)} safe` : ", needs a look"}`;
      const bar = ui.capacityBar({ height: 5, total: group.bytes, label: "Split by risk", segments: ["low", "medium", "high"].map((tier) => ({ tone: tier, value: group.tiers[tier], label: `${groups.tierInfo(tier, group.findings.filter((f) => f.tier === tier).map((f) => f.regen)).label}: ${human(group.tiers[tier])}` })) });
      return card({ id, title: groups.GROUPS[id].title, size: !group.count ? "None" : human(only ? group.reviewOnlyBytes : group.bytes), note, bar });
    });

    const large = rowsOf(analysis.largest_files);
    const largeCard = cacheOnly ? { size: "Not scanned", note: "Needs a full scan" } : !large.length ? { size: "None", note: "Nothing found" }
      : { size: human(sum(large, (f) => f.reclaimable_size)), note: large.length === 1 ? "1 file" : `The ${format.count(large.length)} largest files` };

    const twins = rowsOf(analysis.duplicate_groups);
    const twinCard = !analysis.content_analysis_complete ? { size: "Not checked", note: "Needs a deeper scan" }
      : !twins.length ? { size: "None", note: "No exact copies found" }
        : { size: human(analysis.duplicate_reclaimable_bytes), note: `${format.plural(twins.length, "set")} of exact copies` };

    const left = rowsOf(payload.intelligence?.ownership).filter((item) => item.state === "possible-leftover");
    const leftCard = cacheOnly ? { size: "Not scanned", note: "Needs a full scan" } : !left.length ? { size: "None", note: "Nothing found" }
      : { size: human(sum(left, (item) => item.allocated_bytes)), note: `${format.plural(left.length, "folder")} to look through` };

    return h("section", { class: "overview-cards", "aria-label": "What was found" }, found,
      card({ id: "large", title: "Large Files", ...largeCard }), card({ id: "duplicates", title: "Duplicates", ...twinCard }), card({ id: "leftovers", title: "Leftovers", ...leftCard }));
  },

  // ---- kinds and growth -------------------------------------------------

  lower(s, payload) {
    const kinds = this.kinds(rowsOf(payload.analysis?.categories));
    const changes = this.changes(payload, payload.growth, payload.intelligence?.forecast);
    if (!kinds && !changes) return null;
    return this.ctx.ui.h("div", { class: ["overview-lower", !(kinds && changes) && "is-single"] }, kinds, changes);
  },

  kinds(categories) {
    const { ui, human, format } = this.ctx;
    const { h } = ui;
    const rows = categories.filter((row) => row.reclaimable_size > 0).sort((a, b) => b.reclaimable_size - a.reclaimable_size);
    if (!rows.length) return null;
    const top = rows.length > KINDS_SHOWN + 1 ? rows.slice(0, KINDS_SHOWN) : rows;
    const tail = rows.slice(top.length);
    const shown = tail.length ? [...top, { category: "All others", files: sum(tail, (r) => r.files), reclaimable_size: sum(tail, (r) => r.reclaimable_size) }] : top;
    const most = Math.max(...shown.map((row) => row.reclaimable_size));
    const all = ui.button({ label: "Show all", variant: "plain", size: "sm", onClick: () => ui.sheet({
      title: "Storage by kind", subtitle: "Shared and compressed files can take less space than their logical size.", width: 600,
      content: this.table(["Kind", "Files", "On disk", "Logical size"], rows.map((row) => [row.category, format.count(row.files), human(row.reclaimable_size), human(row.logical_size)])),
      actions: this.doneButton(),
    }) });
    return h("section", null, ui.sectionHeader("Storage by kind", all), ui.card({ class: "overview-kinds" }, h("ul", null, shown.map((row) => h("li", { dataset: { tip: format.plural(row.files, "file") } },
      h("span", { class: "overview-kind-name" }, row.category),
      h("span", { class: "overview-kind-track", "aria-hidden": "true" }, h("i", { style: { width: `${Math.max(1, (row.reclaimable_size / most) * 100)}%` } })),
      h("span", { class: "overview-kind-size tabular" }, human(row.reclaimable_size)))))));
  },

  changes(payload, growth, forecast) {
    const { ui, format } = this.ctx;
    const { h } = ui;
    if (!growth && !forecast) {
      if (!payload.snapshot_saved) return null;
      return h("section", null, ui.sectionHeader("Changes"), ui.card({ class: "overview-changes is-empty" }, h("p", null, "Scan again another day to see what grew.")));
    }
    const body = [];
    if (growth) {
      const days = Number(growth.elapsed_ms || 0) / DAY;
      const files = Number(growth.file_delta) || 0;
      const moved = rowsOf(growth.directories).filter((row) => Number(row.allocated_delta)).sort((a, b) => Math.abs(b.allocated_delta) - Math.abs(a.allocated_delta)).slice(0, 3);
      body.push(h("div", { class: "overview-change-total" }, h("strong", { class: "tabular" }, format.signed(growth.allocated_delta)),
        h("span", null, `${days < 1 ? "in less than a day" : `in ${format.plural(Math.round(days), "day")}`}${files ? `, ${format.plural(Math.abs(files), files > 0 ? "more file" : "fewer file", files > 0 ? "more files" : "fewer files")}` : ""}`)),
      moved.length > 0 && h("ul", { class: "overview-moved" }, moved.map((row) => h("li", null, h("span", null, row.label), h("b", { class: "tabular" }, format.signed(row.allocated_delta))))));
    }
    if (forecast) body.push(h("div", { class: "overview-forecast" }, h("strong", null, this.outlook(forecast)), h("p", null, this.outlookBasis(forecast))));
    const more = ui.button({ label: "Show all", variant: "plain", size: "sm", onClick: () => this.openChanges(growth, forecast) });
    return h("section", null, ui.sectionHeader(growth ? "Since your last scan" : "Forecast", more), ui.card({ class: "overview-changes" }, body));
  },

  outlook(forecast) {
    const { format } = this.ctx;
    const days = forecast.days_until_low_space;
    if (days === null || days === undefined) return "Not on track to run low";
    if (Number(days) < 1) return "Low on space now, or within a day";
    return `Low on space in about ${format.plural(days, "day")}`;
  },
  outlookBasis(forecast) {
    const { format, human } = this.ctx;
    const perDay = Number(forecast.growth_bytes_per_day) || 0;
    const trend = perDay ? `${perDay > 0 ? "Growing" : "Shrinking"} ${human(Math.abs(perDay))} a day` : "No steady growth";
    return `${trend}. An estimate from ${format.plural(forecast.snapshot_count || 0, "scan")}.`;
  },

  openChanges(growth, forecast) {
    const { ui, format, human } = this.ctx;
    const { h } = ui;
    const deltas = (title, rows) => rowsOf(rows).length > 0 && [h("h3", null, title), this.table(["Name", "Files", "On disk"], rows.slice(0, 12).map((row) => {
      const files = Number(row.file_delta) || 0;
      return [row.label, files ? `${files > 0 ? "+" : "−"}${format.count(Math.abs(files))}` : "0", format.signed(row.allocated_delta)];
    }))];
    const odd = rowsOf(forecast?.anomalies);
    ui.sheet({
      title: growth ? "Since your last scan" : "Forecast", width: 600, class: "overview-sheet", actions: this.doneButton(),
      content: [
        forecast && h("div", { class: "overview-forecast" }, h("strong", null, this.outlook(forecast)),
          h("p", null, `${this.outlookBasis(forecast)} They cover ${format.plural(Math.max(1, Math.round((forecast.span_days_millis || 0) / 1000)), "day")}. Confidence ${Math.round((forecast.confidence_millis || 0) / 10)}%.${forecast.low_space_threshold_bytes ? ` Low means under ${human(forecast.low_space_threshold_bytes)} free.` : ""}`)),
        odd.length > 0 && [h("h3", null, "Unusual growth"), this.table(["Name", "Usual change", "This time"], odd.map((row) => [row.label, format.signed(row.baseline_delta_bytes), format.signed(row.observed_delta_bytes)]))],
        deltas("Folders", growth?.directories), deltas("Kinds", growth?.categories),
      ],
    });
  },

  doneButton() {
    const { ui } = this.ctx;
    return ui.button({ label: "Done", variant: "primary", onClick: () => ui.closeTop() });
  },

  table(head, rows) {
    const { h } = this.ctx.ui;
    return h("table", { class: "overview-table" }, h("thead", null, h("tr", null, head.map((text) => h("th", { scope: "col" }, text)))),
      h("tbody", null, rows.map((row) => h("tr", null, row.map((text) => h("td", null, text))))));
  },
};
