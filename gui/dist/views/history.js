// History: what was cleaned, what can be put back, and how storage changed.
// Everything here is read from records on this computer.
import { signedBytes } from "../receipts.js";
import { expiryPresentation } from "../quarantine.js";
import { howBack } from "../core/groups.js";
import { errorText } from "../core/ipc.js";

const PAGE = 60;
const ITEMS = 200;
const RETENTION = [
  { value: null, label: "Never" }, { value: 7, label: "After 7 days" }, { value: 30, label: "After 30 days" },
  { value: 90, label: "After 90 days" }, { value: 365, label: "After 1 year" },
];
/** Record states in plain words. */
const STATES = {
  quarantined: "In quarantine", restored: "Returned", expired: "Deleted for good", planned: "Interrupted", "expiry-planned": "Interrupted",
  "recovery-required": "Needs attention", failed: "Did not finish", "rolled-back": "Undone", interrupted: "Interrupted", trashed: "In the Trash",
};
const RESTORABLE = new Set(["quarantined", "recovery-required", "planned"]);
const day = (ms) => new Date(Number(ms) || 0).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const month = (ms) => new Date(Number(ms) || 0).toLocaleDateString(undefined, { year: "numeric", month: "long" });

function svg(tag, attrs = {}, text) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Round gridline values that cover min..max, in the 1024-based units the labels use. */
export function gridValues(min, max, unit) {
  const low = min / unit;
  const high = max / unit;
  const span = Math.max(high - low, high * 0.02, 0.1);
  const raw = (span * 1.15) / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= raw);
  const from = Math.max(0, Math.floor((low - span * 0.05) / step) * step);
  const values = [from];
  while (values[values.length - 1] < high) values.push(values[values.length - 1] + step);
  return values.map((value) => value * unit);
}

/** A cleaning that moved downloads to the Trash. */
const inTrash = (entry) => entry.action === "cache-purge" && Boolean(entry.recoverable);

export default {
  id: "history",

  mount(root, ctx) {
    const { ui } = ctx;
    this.ctx = ctx;
    this.tab = "activity";
    this.root = null; // which scanned folder the chart shows
    this.limit = PAGE;
    this.run = 0;
    this.tabs = ui.segmented({
      label: "History", value: this.tab,
      options: [{ value: "activity", label: "Activity" }, { value: "quarantine", label: "Quarantine" }, { value: "storage", label: "Storage" }],
      onChange: (tab) => { this.tab = tab; this.limit = PAGE; this.load(); },
    });
    this.body = ui.h("div");
    root.append(ui.h("div", { class: "page" }, ui.pageHeader({ title: "History", subtitle: "What was cleaned, and what you can put back.", actions: this.tabs }), this.body));
  },

  show(params = {}) {
    if (["activity", "quarantine", "storage"].includes(params.tab)) {
      this.tab = params.tab;
      this.tabs.setValue(params.tab);
    }
    this.wanted = params.receiptId || null; // opened once the list is in
    if (this.wanted) {
      this.tab = "activity";
      this.tabs.setValue("activity");
    }
    this.load();
  },

  update(change) {
    // A finished scan adds a snapshot. Reading again also picks up a cleaning.
    if (change === "scan" && !this.ctx.store.state.scanning) this.load();
  },

  hide() { this.observer?.disconnect(); this.wanted = null; },

  async load() {
    const run = (this.run += 1);
    const { ui, call } = this.ctx;
    const tab = this.tab;
    try {
      const work = {
        activity: () => call("action_history_list"),
        quarantine: () => Promise.all([call("quarantine_history"), this.ctx.config.refresh()]),
        storage: () => call("snapshot_history"),
      }[tab];
      const data = await work();
      if (run !== this.run) return;
      this.observer?.disconnect();
      if (tab === "activity") {
        this.drawActivity(data);
        this.openWanted(data);
      }
      else if (tab === "quarantine") this.drawQuarantine(data[0], data[1]);
      else this.drawStorage(data);
    } catch (error) {
      if (run !== this.run) return;
      console.error(error);
      ui.fill(this.body, ui.errorState({ title: "Could not read the history", message: errorText(error), action: ui.button({ label: "Try again", onClick: () => this.load() }) }));
    }
  },

  /** Open the receipt another section asked for. */
  openWanted(entries) {
    const id = this.wanted;
    if (!id) return;
    this.wanted = null;
    const entry = entries.find((each) => each.id === id);
    if (entry) this.openEntry(entry);
    else this.ctx.ui.toast("That receipt is no longer in the history.");
  },

  // ---- activity -----------------------------------------------------------

  drawActivity(entries) {
    const { ui, format } = this.ctx;
    const { h } = ui;
    if (!entries.length) {
      ui.fill(this.body, ui.emptyState({ pet: true, title: "Nothing buried yet", message: "No cleaning is on record. Each time you clean, a receipt is kept here with every item and its size." }));
      return;
    }
    const receipts = entries.filter((entry) => entry.action === "cache-purge").length;
    const groups = new Map();
    for (const entry of entries.slice(0, this.limit)) {
      const key = month(entry.at);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    ui.fill(this.body,
      h("div", { class: "history-bar" },
        h("p", null, receipts ? (entries.some(inTrash) ? "Receipts are a record. Only what went to the Trash can be put back, from there." : "Receipts are a record. They cannot undo a cleaning.") : "These records help you put files back."),
        receipts > 0 && ui.button({ label: "Clear receipts…", onClick: () => this.clear(receipts, entries.some(inTrash)) })),
      [...groups].map(([title, rows]) => h("section", { class: "history-group" }, h("h2", null, title), ui.list(rows.map((entry) => this.activityRow(entry))))),
      entries.length > this.limit && h("div", { class: "history-more" }, ui.button({ label: `Show ${format.count(Math.min(PAGE, entries.length - this.limit))} more`, variant: "plain", onClick: () => { this.limit += PAGE; this.drawActivity(entries); } })));
  },

  describe(entry) {
    const { format } = this.ctx;
    const items = entry.items || [];
    const removed = items.filter((item) => item.state === "removed").length;
    const name = format.baseName(items[0]?.path || "");
    if (entry.action === "quarantine") return { icon: "archive", title: `Quarantined ${name}` };
    if (entry.action === "trash") return { icon: "trash", title: `Moved ${name} to the Trash` };
    const count = removed || items.length;
    return { icon: "check-circle", title: count === 1 ? `Cleaned ${this.placeName((items.find((item) => item.state === "removed") || items[0]).path)}` : `Cleaned ${format.plural(count, "item")}` };
  },

  /** "target in pixel-forge": the last folder alone says little for build output. */
  placeName(path) {
    const { format } = this.ctx;
    const parent = format.baseName(format.dirName(path));
    return parent ? `${format.baseName(path)} in ${parent}` : format.baseName(path);
  },

  activityRow(entry) {
    const { ui, icon, format, human } = this.ctx;
    const { icon: name, title } = this.describe(entry);
    const skipped = (entry.items || []).filter((item) => item.state === "skipped").length;
    const notes = [format.dateTime(entry.at)];
    if (skipped) notes.push(`${skipped} skipped`);
    const odd = STATES[entry.state] && !["trashed"].includes(entry.state) ? STATES[entry.state] : "";
    const row = ui.listRow({
      leading: icon(name, 18), title, subtitle: notes.join(", "), meta: odd ? ui.chip(odd) : null, size: human(entry.estimated_bytes || 0),
      trailing: icon("chevron-right", 12), onClick: () => this.openEntry(entry),
    });
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); this.openEntry(entry); } });
    return row;
  },

  async openEntry(entry) {
    const { ui, call, human, format, navigate, contextMenu } = this.ctx;
    const { h } = ui;
    const purge = entry.action === "cache-purge";
    let receipt = null;
    if (purge) {
      // The timeline has paths and sizes; the receipt adds how to get each one back.
      try { receipt = await call("history_detail", { receiptId: entry.id }); } catch (error) { console.error(error); }
    }
    const items = receipt?.items?.length
      ? receipt.items.map((item) => ({ path: item.path, state: item.status, size: item.estimated_bytes, reason: item.reason, regen: item.regen, tier: item.tier, contents: item.contents || [], trashed: Boolean(item.trashed_to) }))
      : (entry.items || []).map((item) => ({ path: item.path, state: item.state, size: item.logical_size, reason: item.detail, regen: "" }));
    const line = (item) => h("div", { class: "receipt-item", oncontextmenu: (event) => contextMenu(event, { path: item.path, isFolder: false }) },
      h("div", null, ui.pathText(item.path), item.state === "skipped" ? h("small", null, `Skipped: ${item.reason || "no reason recorded"}`) : item.regen && h("small", null, howBack(item.regen, item.tier).lead, howBack(item.regen, item.tier).text),
        item.trashed && h("small", null, "Moved to the Trash. Put it back from there until you empty it."),
        item.contents?.length > 0 && ui.disclosure({ summary: "What was in it", content: h("small", { class: "receipt-contents" }, item.contents.join("\n")) })),
      h("b", null, human(item.size || 0)));
    const skipped = items.filter((item) => item.state === "skipped");
    const done = items.filter((item) => item.state !== "skipped");
    const section = (title, list) => list.length > 0 && [h("h3", null, title), list.slice(0, ITEMS).map(line), list.length > ITEMS && h("p", { class: "history-note" }, `and ${format.count(list.length - ITEMS)} more`)];
    const change = entry.actual_free_space_change;
    const facts = purge
      ? [["Cleaned", human(entry.estimated_bytes || 0)], ["Free space change", change === null || change === undefined ? "Not measured" : signedBytes(change, human)], ["Items", skipped.length ? `${done.length} of ${items.length}` : String(items.length)]]
      : [["Size", human(entry.estimated_bytes || 0)], ["Status", STATES[entry.state] || entry.state], ["Free space change", entry.action === "trash" ? "When Trash is emptied" : "None yet"]];

    const actions = [ui.button({ label: "Done", variant: "primary", onClick: () => sheet.close() })];
    if (purge) actions.unshift(ui.button({ label: "Delete receipt…", variant: "plain", onClick: () => { sheet.close(); this.deleteEntry(entry); } }));
    else if (entry.action === "quarantine" && RESTORABLE.has(entry.state)) actions.unshift(ui.button({ label: "Open Quarantine", onClick: () => { sheet.close(); navigate("history", { tab: "quarantine" }); } }));
    const home = this.ctx.store.state.homePath;
    const where = entry.root === "/" ? "the entire disk" : home && entry.root === home ? "your home folder" : format.tildify(entry.root, home);
    const sheet = ui.sheet({
      title: this.describe(entry).title, subtitle: `${format.dateTime(entry.at)}${where ? `, scanned ${where}` : ""}`,
      width: 580, class: "receipt",
      content: [
        purge && entry.state === "interrupted" && ui.notice({ tone: "warning", text: "This cleaning stopped before it finished, so the list may be incomplete." }),
        entry.warning && ui.notice({ tone: "warning", text: entry.warning }),
        h("dl", { class: "receipt-facts" }, facts.map(([label, value]) => h("div", null, h("dt", null, label), h("dd", null, value)))),
        entry.action === "trash" && entry.recoverable && h("p", { class: "history-note" }, `To bring it back, open the ${this.ctx.store.state.platform === "windows" ? "Recycle Bin" : "Trash"} and restore it there.`),
        h("div", { class: "receipt-items" }, section(purge ? "Cleaned" : "File", done), section("Skipped", skipped)),
      ],
      actions,
    });
  },

  async deleteEntry(entry) {
    const { ui, call } = this.ctx;
    if (!(await ui.confirmDialog({ title: "Delete this receipt?", message: `Only the record is deleted. Your files are not affected.${inTrash(entry) ? " It holds the list of what was in the downloads you moved to the Trash, which you may need to download them again." : ""}`, confirmLabel: "Delete receipt", danger: true }))) return;
    try {
      await call("history_delete", { receiptId: entry.id });
      ui.toast("Receipt deleted");
    } catch (error) {
      ui.toast(`Could not delete the receipt: ${errorText(error)}`, { tone: "error" });
    }
    this.load();
  },

  async clear(count, trashed) {
    const { ui, call, format } = this.ctx;
    const ok = await ui.confirmDialog({
      title: `Clear ${format.plural(count, "receipt")}?`, message: `This deletes the records of past cleaning. Quarantine and Trash records stay, so you can still put duplicate files back.${trashed ? " It also deletes the lists of packages and models in the downloads you moved to the Trash. You may need those lists to download them again." : ""}`,
      confirmLabel: "Clear receipts", danger: true,
    });
    if (!ok) return;
    try {
      await call("history_clear");
      ui.toast("Receipts cleared");
    } catch (error) {
      ui.toast(`Could not clear receipts: ${errorText(error)}`, { tone: "error" });
    }
    this.load();
  },

  // ---- quarantine ---------------------------------------------------------

  drawQuarantine(records, config) {
    const { ui, human, format } = this.ctx;
    const { h } = ui;
    const days = config?.quarantine_retention_days ?? null;
    const held = records.filter((record) => RESTORABLE.has(record.state));
    const past = records.filter((record) => !RESTORABLE.has(record.state));
    const options = RETENTION.some((option) => option.value === days) ? RETENTION : [...RETENTION, { value: days, label: `After ${format.plural(days, "day")}` }];
    const total = held.reduce((sum, record) => sum + (record.logical_size || 0), 0);
    ui.fill(this.body,
      h("div", { class: "history-bar" },
        h("p", null, held.length ? `${format.plural(held.length, "file")} still on disk, using ${human(total)}.` : "Duplicates you quarantine wait here until you decide."),
        h("div", { class: "history-control" }, h("span", null, "Allow deleting"),
          ui.select({ label: "Allow deleting", value: days, options, onChange: (value) => this.setRetention(value) }))),
      held.length > 0 ? ui.list(held.map((record) => this.quarantineRow(record, days)))
        : ui.emptyState({ icon: "archive", compact: true, title: "Quarantine is empty", message: "When you quarantine a duplicate, you can put it back from here." }),
      held.length > 0 && h("p", { class: "history-note" }, "Nothing is deleted on its own. After the waiting time you can delete a file by hand, and CacheReaper first checks that another exact copy still exists."),
      past.length > 0 && h("section", { class: "history-group" }, h("h2", null, "Earlier"),
        ui.list(past.slice(0, PAGE).map((record) => ui.listRow({
          title: format.baseName(record.original_path), subtitle: ui.pathText(record.original_path), meta: [ui.chip(STATES[record.state] || record.state)], size: human(record.logical_size || 0),
        })))));
  },

  quarantineRow(record, days) {
    const { ui, human, format, icon } = this.ctx;
    const expiry = expiryPresentation(record, days);
    let when = "";
    if (record.state !== "quarantined") when = "This move was interrupted. You can put the file back.";
    else if (expiry.eligible) when = "The waiting time is over.";
    else if (expiry.eligibleAt) when = `Can be deleted from ${day(expiry.eligibleAt)}.`;
    else if (days !== null && !record.quarantined_at) when = "There is no record of another copy, so it can only be put back.";
    else if (days !== null) when = "It can only be put back.";
    const notes = [record.quarantined_at ? `Quarantined ${day(record.quarantined_at)}.` : "", when, record.reason ? `${record.reason.replace(/\.$/, "")}.` : "", record.parse_warning || ""];
    const restore = ui.button({ label: "Put back", size: "sm", onClick: () => this.restore(record, restore) });
    return ui.listRow({
      class: "history-row", leading: icon("file", 18), title: format.baseName(record.original_path), tip: record.original_path,
      subtitle: [ui.pathText(record.original_path), ui.h("div", null, notes.filter(Boolean).join(" "))], size: human(record.logical_size || 0),
      trailing: [expiry.eligible && ui.button({ label: "Delete…", size: "sm", variant: "plain", onClick: () => this.expire(record, expiry) }), restore],
      onContext: (event) => this.ctx.contextMenu(event, { path: record.original_path, isFolder: false }),
    });
  },

  async setRetention(days) {
    const { ui, config } = this.ctx;
    try {
      await config.change("quarantine_retention_set", { days });
    } catch (error) {
      ui.toast(`Could not save that: ${errorText(error)}`, { tone: "error" });
    }
    this.load();
  },

  async restore(record, button) {
    const { ui, call, format, scan } = this.ctx;
    button.setBusy(true, "Putting back");
    try {
      await scan.changeFiles(() => call("quarantine_restore", { id: record.id }));
      ui.toast(`${format.baseName(record.original_path)} is back in its folder`, { tone: "success", action: { label: "Show", onSelect: () => this.ctx.reveal(record.original_path) } });
      this.load();
    } catch (error) {
      button.setBusy(false);
      const refused = scan.refusal(error);
      if (refused) ui.toast(refused);
      else ui.alertDialog({ title: "Could not put the file back", message: errorText(error), detail: record.original_path });
    }
  },

  async expire(record, expiry) {
    const { ui, call, human, format, scan } = this.ctx;
    const ok = await ui.confirmDialog({
      title: `Delete ${format.baseName(record.original_path)} for good?`,
      message: `This frees ${human(record.logical_size || 0)} and cannot be undone. CacheReaper reads another copy first to make sure it still matches.`,
      detail: record.original_path, phrase: expiry.phrase, confirmLabel: "Delete for good", danger: true,
    });
    if (!ok) return;
    try {
      await scan.changeFiles(() => call("quarantine_expire", { id: record.id, confirmation: expiry.phrase }));
      ui.toast(`Freed ${human(record.logical_size || 0)}`, { tone: "success" });
    } catch (error) {
      const refused = scan.refusal(error);
      if (refused) ui.toast(`${refused} The file was not deleted.`);
      else ui.alertDialog({ title: "The file was not deleted", message: errorText(error), detail: record.original_path });
    }
    this.load();
  },

  // ---- storage ------------------------------------------------------------

  drawStorage(snapshots) {
    const { ui, human, format, store, scan } = this.ctx;
    const { h } = ui;
    // Only the same folder compares with itself, and a cache-only scan never
    // with a full one.
    const series = new Map();
    for (const snap of [...snapshots].sort((a, b) => a.finished_at - b.finished_at)) {
      const key = `${snap.mode === "cache" ? "cache" : "full"}:${snap.root}`;
      if (!series.has(key)) series.set(key, []);
      series.get(key).push(snap);
    }
    if (!series.size) {
      ui.fill(this.body, ui.emptyState({
        pet: true, title: "No scans to compare yet", message: "Each scan saves its totals here, so you can see how storage grows.",
        action: ui.button({ label: "Scan", variant: "brand", disabled: store.state.scanning, onClick: () => scan.start() }),
      }));
      return;
    }
    const keys = [...series.keys()].sort((a, b) => series.get(b).length - series.get(a).length);
    const current = `${store.state.scanMode === "cache" ? "cache" : "full"}:${store.state.rootPath}`;
    const key = [this.root, current, keys[0]].find((value) => series.has(value));
    const points = series.get(key);
    const last = points[points.length - 1];
    const first = points[0];
    const nameOf = (value) => {
      const root = value.slice(value.indexOf(":") + 1);
      const name = root === store.state.homePath ? "Home folder" : root === "/" ? "Entire disk" : format.tildify(root, store.state.homePath);
      return value.startsWith("cache:") ? `${name}, known caches only` : name;
    };
    const chart = h("div", { class: "growth-chart", tabindex: "0", role: "img" });
    ui.fill(this.body,
      ui.card({ class: "growth-card", padded: false },
        h("div", { class: "growth-head" },
          h("div", null, h("div", { class: "growth-value" }, human(last.allocated_bytes)),
            h("p", null, points.length > 1 ? `${format.signed(last.allocated_bytes - first.allocated_bytes)} since ${day(first.finished_at)}` : "One scan so far. The next one gives you a comparison.")),
          keys.length > 1 ? ui.select({ label: "Folder", value: key, options: keys.map((value) => ({ value, label: nameOf(value) })), onChange: (value) => { this.root = value; this.drawStorage(snapshots); } })
            : h("p", null, nameOf(key))),
        points.length > 1 && chart),
      ui.sectionHeader("Scans"),
      ui.list([...points].reverse().slice(0, PAGE).map((snap, i, shown) => {
        const before = shown[i + 1] || (points.length > PAGE ? points[points.length - PAGE - 1] : null);
        return ui.listRow({
          title: format.dateTime(snap.finished_at), subtitle: `${format.count(snap.files)} files, ${human(snap.reclaimable_bytes)} could be cleaned`,
          meta: before ? h("span", { class: "tabular" }, format.signed(snap.allocated_bytes - before.allocated_bytes)) : "First scan", size: human(snap.allocated_bytes),
        });
      })));
    if (points.length > 1) this.drawChart(chart, points);
  },

  drawChart(host, points) {
    const { ui, human, format } = this.ctx;
    const values = points.map((point) => point.allocated_bytes);
    const top = Math.max(...values);
    const unit = 1024 ** Math.max(1, Math.min(4, Math.floor(Math.log(Math.max(top, 1024)) / Math.log(1024))));
    const grid = gridValues(Math.min(...values), top, unit);
    const [lo, hi] = [grid[0], grid[grid.length - 1]];
    const from = points[0].finished_at;
    const span = Math.max(1, points[points.length - 1].finished_at - from);
    const height = 210;
    const pad = { top: 8, right: 10, bottom: 26, left: 58 };
    const tip = ui.h("div", { class: "growth-tip" });
    let at = -1;
    let place = () => {};
    host.setAttribute("aria-label", `Storage used over ${format.plural(points.length, "scan")}, from ${human(values[0])} on ${day(from)} to ${human(values[values.length - 1])} on ${day(points[points.length - 1].finished_at)}. The list below has every scan.`);

    const draw = () => {
      const width = host.clientWidth;
      if (!width) return;
      const x = (time) => pad.left + ((time - from) / span) * (width - pad.left - pad.right);
      const y = (value) => pad.top + (1 - (value - lo) / (hi - lo || 1)) * (height - pad.top - pad.bottom);
      const root = svg("svg", { width, height, "aria-hidden": "true" });
      for (const value of grid) {
        root.append(svg("line", { class: "growth-grid", x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value) }),
          svg("text", { x: pad.left - 12, y: y(value) + 4, "text-anchor": "end" }, human(value)));
      }
      const labels = width > 520 ? 4 : 3;
      const short = (time) => new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
      let previous = "";
      for (let i = 0; i < labels; i += 1) {
        const time = from + (span * i) / (labels - 1);
        const text = short(time);
        if (text !== previous) root.append(svg("text", { x: x(time), y: height - 4, "text-anchor": i === 0 ? "start" : i === labels - 1 ? "end" : "middle" }, text));
        previous = text;
      }
      root.append(svg("path", { class: "growth-line", d: points.map((point, i) => `${i ? "L" : "M"}${x(point.finished_at).toFixed(1)} ${y(point.allocated_bytes).toFixed(1)}`).join("") }));
      // One dot per scan while there is room, since scans are not evenly spaced.
      if (points.length <= 30) for (const point of points) root.append(svg("circle", { class: "growth-scan", cx: x(point.finished_at), cy: y(point.allocated_bytes), r: 3 }));
      const cross = svg("line", { class: "growth-cross", y1: pad.top, y2: height - pad.bottom, visibility: "hidden" });
      const dot = svg("circle", { class: "growth-dot", r: 5 });
      root.append(cross, dot);
      place = () => {
        const point = points[at < 0 ? points.length - 1 : at];
        const cx = x(point.finished_at);
        dot.setAttribute("cx", cx);
        dot.setAttribute("cy", y(point.allocated_bytes));
        cross.setAttribute("x1", cx);
        cross.setAttribute("x2", cx);
        cross.setAttribute("visibility", at < 0 ? "hidden" : "visible");
        tip.classList.toggle("is-open", at >= 0);
        if (at < 0) return;
        ui.fill(tip, ui.h("b", null, human(point.allocated_bytes)), day(point.finished_at));
        const left = cx + 14 + tip.offsetWidth > width ? cx - 14 - tip.offsetWidth : cx + 14;
        tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(0, y(point.allocated_bytes) - tip.offsetHeight - 10))}px)`;
      };
      ui.fill(host, root, tip);
      place();
      this.nearest = (clientX) => {
        const mouse = clientX - host.getBoundingClientRect().left;
        let best = 0;
        points.forEach((point, i) => { if (Math.abs(x(point.finished_at) - mouse) < Math.abs(x(points[best].finished_at) - mouse)) best = i; });
        return best;
      };
    };
    host.addEventListener("pointermove", (event) => { at = this.nearest ? this.nearest(event.clientX) : -1; place(); });
    host.addEventListener("pointerleave", () => { at = -1; place(); });
    host.addEventListener("blur", () => { at = -1; place(); });
    host.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      at = Math.max(0, Math.min(points.length - 1, (at < 0 ? points.length - 1 - (step < 0 ? 0 : 1) : at) + step));
      place();
    });
    draw();
    if (window.ResizeObserver) {
      this.observer = new ResizeObserver(draw);
      this.observer.observe(host);
    }
  },
};
