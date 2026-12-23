// App Caches, Developer Junk and System Junk. One module, three sections.
//
// The list is flat for the virtual list: a row per rule, and when a rule is
// open, a row that says how to get it back followed by a row per folder.
import { excludeRule } from "../core/context.js";
import { howBack } from "../core/groups.js";
import { filterSortFindings } from "../findings.js";

const TIERS = ["low", "medium", "high"];
const TIER_RANK = { low: 0, medium: 1, high: 2 };
const SORTS = [
  { value: "size", label: "Largest first" },
  { value: "age", label: "Oldest first" },
  { value: "name", label: "Name" },
  { value: "tier", label: "Safest first" },
];
const HEIGHT = { group: 60, item: 48, heading: 64 };

const createView = (id) => ({
  id,

  mount(root, ctx) {
    const { ui, groups } = ctx;
    this.ctx = ctx;
    this.root = root;
    this.info = groups.GROUPS[id];
    this.tier = "all";
    this.sort = "size";
    this.query = "";
    this.open = new Set();        // groups the person opened
    this.shut = new Set();        // groups closed while searching, where all start open
    this.heights = new Map();     // detail row heights at the current width
    this.offered = false;         // preselecting happens once per launch
    this.visible = false;
    this.search = ui.searchField({
      placeholder: `Search ${this.info.title.toLowerCase()}`, width: 210,
      onInput: (value) => { this.query = value; this.shut.clear(); this.rebuild(); },
    });
    this.render();
  },

  show(params = {}) {
    this.visible = true;
    this.syncToolbar();
    const { tier, query, ruleId } = params;
    if (tier || query !== undefined || ruleId) {
      this.tier = TIERS.includes(tier) ? tier : "all";
      this.query = query || "";
      this.search.setValue(this.query);
      this.tierControl?.setValue(this.tier);
      if (ruleId) this.open.add(ruleId);
      this.rebuild();
      if (ruleId) this.list?.scrollToIndex(this.rows.findIndex((row) => row.type === "group" && row.group.ruleId === ruleId));
    }
    this.preselect();
  },

  // Nothing to search until there are results.
  syncToolbar() {
    const want = Boolean(this.ctx.store.state.payload);
    if (want !== this.search.isConnected) this.ctx.shell.setToolbar(want ? { trailing: this.search } : {});
  },

  hide() { this.visible = false; },

  update(change) {
    if (change === "scan") {
      this.render();
      if (this.visible) { this.syncToolbar(); this.preselect(); }
    } else if (change === "progress") this.syncProgress();
    else if (change === "selection") this.syncSelection();
    else if (change === "config" && this.list) { this.gather(); this.rebuild(); }
  },

  // ---- states -------------------------------------------------------------

  render() {
    const { store, ui, scan } = this.ctx;
    const s = store.state;
    if (s.payload && this.list) { this.gather(); this.rebuild(); return; }
    this.list?.destroy();
    this.list = null;
    this.progress = null;
    const center = (node) => ui.fill(this.root, ui.h("div", { class: "view-center" }, node));
    if (s.scanning && !s.payload) {
      this.progress = ui.progressState({ title: `Looking for ${this.info.title.toLowerCase()}`, message: "Starting" });
      center(this.progress);
      this.syncProgress();
    } else if (!s.payload && s.scanError) {
      center(ui.errorState({ title: "The scan did not finish", message: s.scanError, action: ui.button({ label: "Try again", variant: "primary", onClick: () => scan.rescan() }) }));
    } else if (!s.payload) {
      center(ui.emptyState({
        pet: true, title: this.info.title, message: `${this.info.blurb} Scan to see what is here. Nothing is removed until you say so.`,
        action: ui.button({ label: "Scan home folder", variant: "brand", size: "lg", onClick: () => scan.start({ scope: scan.SCOPES.home() }) }),
      }));
    } else {
      this.build();
    }
  },

  syncProgress() {
    if (!this.progress) return;
    const { progress } = this.ctx.store.state;
    if (progress) this.progress.set({ message: progress.files ? `${progress.label}. ${this.ctx.format.plural(progress.files, "file")} so far.` : progress.label });
  },

  // ---- results ------------------------------------------------------------

  build() {
    const { ui } = this.ctx;
    const { h } = ui;
    this.total = h("strong", { class: "cleanup-total tabular" });
    this.count = h("span", { class: "cleanup-count" });
    this.meter = h("div", { class: "cleanup-meter" });
    this.summary = h("section", { class: "cleanup-summary", "aria-label": "Summary" }, h("div", { class: "cleanup-figure" }, this.total, this.count), this.meter);
    this.tierControl = null; // made by gather(), which knows what each tier holds
    this.safeButton = ui.button({ label: "Select all safe", onClick: () => this.toggleSafe() });
    this.sortControl = ui.select({ label: "Sort", options: SORTS, value: this.sort, onChange: (value) => { this.sort = value; this.rebuild(); } });
    this.controls = h("div", { class: "cleanup-controls" }, h("div", { class: "cleanup-controls-end" }, this.safeButton, this.sortControl));
    this.list = ui.virtualList({
      items: [], label: this.info.title, role: "tree",
      key: (row) => row.key,
      rowHeight: (row) => (row.type === "detail" ? this.detailHeight(row.group) : HEIGHT[row.type]),
      render: (row) => this[`${row.type}Row`](row),
      patch: (el, row) => el.sync?.(row),
      focusable: (row) => row.type === "group" || row.type === "item" || (row.type === "detail" && row.group.findings.length === 1),
      onActivate: (row) => (row.type === "group" ? this.toggleOpen(row.group) : row.type === "item" ? this.toggleItem(row.finding) : this.ctx.reveal(row.group.findings[0].path)),
      onToggle: (row) => (row.type === "item" ? this.toggleItem(row.finding) : this.toggleGroup(row.group)),
    });
    this.list.el.addEventListener("keydown", (event) => this.arrow(event));
    // Off-screen copy used to learn how tall a wrapped note will be.
    this.measure = h("div", { class: "cleanup-measure", "aria-hidden": "true" });
    this.card = h("div", { class: "list cleanup-list" }, this.measure, this.list.el);
    this.nothing = h("div");
    ui.fill(this.root, h("div", { class: "page" }, ui.pageHeader({ title: this.info.title, subtitle: this.info.blurb }), this.summary, this.controls, this.card, this.nothing));
    if (window.ResizeObserver) {
      this.observer?.disconnect();
      let width = 0;
      this.observer = new ResizeObserver(() => {
        if (!this.card.clientWidth || this.card.clientWidth === width) return;
        width = this.card.clientWidth;
        this.heights.clear();
        this.list?.setItems(this.rows);
      });
      this.observer.observe(this.card);
    }
    this.gather();
    this.rebuild();
  },

  /** Facts that change only with the scan or the settings. */
  gather() {
    const { store, groups, selection, format, human, ui, flows } = this.ctx;
    const s = store.state;
    const mine = groups.summarizeGroups(s.findings)[id];
    this.findings = mine.findings;
    this.blocked = new Map();
    for (const finding of mine.findings) {
      const reason = selection.blockedReason(finding.node_id);
      if (reason) this.blocked.set(finding.node_id, reason);
    }
    const tiers = { low: 0, medium: 0, high: 0 };
    let bytes = 0;
    let count = 0;
    let viewOnly = 0;
    const unreadable = s.payload?.stats?.unreadable || 0;
    for (const finding of mine.findings) {
      const size = Number(finding.reclaimable_size) || 0;
      if (selection.resolve(finding.node_id).reason === "gone") continue; // cleaned, and only a scan takes it off the list
      if (this.blocked.has(finding.node_id)) { viewOnly += size; continue; }
      bytes += size;
      count += 1;
      tiers[TIERS.includes(finding.tier) ? finding.tier : "high"] += size;
    }
    const info = Object.fromEntries(TIERS.map((tier) => [tier, groups.tierInfo(tier, mine.findings.filter((finding) => finding.tier === tier).map((finding) => finding.regen))]));
    this.syncTiers(info);
    this.total.textContent = human(bytes);
    this.count.textContent = `in ${format.plural(count, "item")}`;
    ui.fill(this.meter,
      ui.capacityBar({ height: 10, total: bytes, label: TIERS.map((tier) => `${info[tier].label} ${human(tiers[tier])}`).join(", "), segments: TIERS.map((tier) => ({ value: tiers[tier], tone: tier, label: `${info[tier].label}: ${human(tiers[tier])}` })) }),
      ui.h("div", { class: "cleanup-legend" },
        TIERS.filter((tier) => tiers[tier] > 0).map((tier) => ui.legend(tier, info[tier].label, human(tiers[tier]))),
        viewOnly > 0 && ui.legend("free", "View only", human(viewOnly)),
        unreadable > 0 && ui.button({
          label: `${format.plural(unreadable, "folder")} not read`, icon: "info", variant: "plain", size: "sm", class: "cleanup-unread",
          tip: "CacheReaper could not open these, so there may be more here. Click to review access.", onClick: () => flows.onboarding({ review: true }),
        })));
    this.summary.hidden = !mine.count;
    this.controls.hidden = !mine.count;
  },

  /** The risk filter. Made again only when a tier's wording changes, so focus stays put. */
  syncTiers(info) {
    const wording = TIERS.map((tier) => info[tier].label).join();
    if (this.tierControl && this.tierWording === wording) return;
    this.tierWording = wording;
    const next = this.ctx.ui.segmented({
      label: "Risk", value: this.tier,
      options: [{ value: "all", label: "All" }, ...TIERS.map((tier) => ({ value: tier, label: info[tier].label, tip: info[tier].hint }))],
      onChange: (value) => { this.tier = value; this.rebuild(); },
    });
    if (this.tierControl) this.tierControl.replaceWith(next);
    else this.controls.prepend(next);
    this.tierControl = next;
  },

  /** Apply search, filter and sort, then hand the rows to the list. */
  rebuild() {
    if (!this.list) return;
    const { groups, ui } = this.ctx;
    const query = this.query.trim();
    const options = { tiers: this.tier === "all" ? TIERS : [this.tier], sort: this.sort === "name" ? "path" : this.sort, direction: this.sort === "size" || this.sort === "age" ? "desc" : "asc" };
    let found = filterSortFindings(this.findings, options);
    if (query) {
      // The shared filter knows paths, rules and labels. People also type the names on screen.
      const words = query.toLocaleLowerCase();
      const hits = new Set(filterSortFindings(this.findings, { ...options, query }));
      found = found.filter((finding) => hits.has(finding) || groups.ruleTitle(finding.rule_id, finding.label).toLocaleLowerCase().includes(words) || this.itemName(finding).toLocaleLowerCase().includes(words));
    }
    this.found = found;
    const order = new Map(found.map((finding, index) => [finding, index]));
    const make = (findings, suffix) => {
      const made = groups.groupByRule(findings).map((group) => ({
        ...group, key: group.ruleId + suffix, viewOnly: Boolean(suffix),
        findings: group.findings.sort((a, b) => order.get(a) - order.get(b)),
      }));
      for (const group of made) {
        group.ids = group.findings.map((finding) => finding.node_id);
        group.names = this.names(group);
      }
      const by = {
        size: (a, b) => b.bytes - a.bytes,
        age: (a, b) => order.get(a.findings[0]) - order.get(b.findings[0]),
        name: (a, b) => a.title.localeCompare(b.title),
        tier: (a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.bytes - a.bytes,
      }[this.sort];
      return made.sort(by);
    };
    const rows = [];
    const add = (group, at, peers) => {
      rows.push({ type: "group", key: `g:${group.key}`, group, at: [at + 1, peers.length] });
      if (!this.isOpen(group)) return;
      rows.push({ type: "detail", key: `d:${group.key} ${group.findings.length === 1}`, group });
      // One item is already on the row above, path and size included.
      if (group.findings.length > 1) group.findings.forEach((finding, i) => rows.push({ type: "item", key: finding.node_id, finding, group, at: [i + 1, group.findings.length] }));
    };
    make(found.filter((finding) => !this.blocked.has(finding.node_id)), "").forEach(add);
    const viewOnly = make(found.filter((finding) => this.blocked.has(finding.node_id)), ":view");
    if (viewOnly.length) {
      rows.push({ type: "heading", key: "h:view" });
      viewOnly.forEach(add);
    }
    this.rows = rows;
    this.card.hidden = !rows.length;
    this.readSelection();
    this.list.setItems(rows);
    if (rows.length) ui.fill(this.nothing);
    else if (!this.findings.length) ui.fill(this.nothing, ui.emptyState({ pet: true, title: "No ghosts here", message: "The last scan found nothing to clean in this section." }));
    else {
      ui.fill(this.nothing, ui.emptyState({
        compact: true, icon: "search", title: "No matches", message: query ? `Nothing here matches “${query}”.` : "Nothing in this category.",
        action: ui.button({ label: "Show everything", onClick: () => { this.query = ""; this.tier = "all"; this.search.setValue(""); this.tierControl.setValue("all"); this.rebuild(); } }),
      }));
    }
  },

  /** App, project or tool. Falls back to the folder, so rows never all read the same. */
  itemName(finding) {
    const { groups, format } = this.ctx;
    const name = groups.findingName(finding);
    return name && name !== groups.ruleTitle(finding.rule_id, finding.label) ? name : format.baseName(finding.path);
  },

  /** "Spotify, Slack and 3 more". One item shows its path. */
  names(group) {
    const { format, store } = this.ctx;
    if (group.findings.length === 1) return format.tildify(group.findings[0].path, store.state.homePath);
    const names = [...new Set(group.findings.map((finding) => this.itemName(finding)))];
    const first = names.slice(0, 3);
    const rest = names.length - first.length;
    if (rest) return `${first.join(", ")} and ${format.count(rest)} more`;
    return first.length > 1 ? `${first.slice(0, -1).join(", ")} and ${first[first.length - 1]}` : first[0];
  },

  // ---- selection ----------------------------------------------------------

  /**
   * As the command line picker does, safe items start out chosen. Once per
   * launch, and never on top of a choice the person already made.
   */
  preselect() {
    const { selection, store } = this.ctx;
    if (this.offered || !store.state.payload || store.state.scanning || store.state.cleaned || !this.list) return;
    this.offered = true;
    const cleared = !selection.size && preselected.size && preselected.payload === store.state.payload;
    if (cleared) return; // they said no in another section
    if (selection.size && !selection.ids().every((node) => preselected.has(node))) return;
    if (store.state.payload !== preselected.payload) { preselected.clear(); preselected.payload = store.state.payload; }
    const ids = this.safeIds(this.findings);
    if (!ids.length) return;
    for (const node of ids) preselected.add(node);
    selection.setMany(ids, true);
  },

  safeIds(findings) {
    return findings.filter((finding) => finding.tier === "low" && !this.blocked.has(finding.node_id)).map((finding) => finding.node_id);
  },

  toggleSafe() {
    const ids = this.safeIds(this.found);
    this.ctx.selection.setMany(ids, this.stateOf(ids) !== "all");
  },

  /** On when chosen itself or through a folder above it, part when only something inside it is. */
  checkOf(node) {
    const { store, tree } = this.ctx;
    if (store.state.selected.has(node)) return "all";
    if (!this.loose.length) return "none";
    const above = tree.selectedAncestor(node);
    if (above !== null) return "above";
    return this.loose.some((other) => tree.covers(node, other)) ? "some" : "none";
  },

  stateOf(ids) {
    let on = 0;
    let part = false;
    for (const node of ids) {
      const state = this.checkOf(node);
      if (state === "all" || state === "above") on += 1;
      else if (state === "some") part = true;
    }
    return ids.length && on === ids.length ? "all" : on || part ? "some" : "none";
  },

  toggleItem(finding) {
    const { selection } = this.ctx;
    const node = finding.node_id;
    if (this.blocked.has(node) || this.checkOf(node) === "above") return;
    selection.setMany([node], !selection.has(node));
  },

  toggleGroup(group) {
    if (!group.viewOnly) this.ctx.selection.setMany(group.ids, this.stateOf(group.ids) !== "all");
  },

  syncSelection() {
    if (!this.list) return;
    this.readSelection();
    this.list.refresh();
  },

  readSelection() {
    const { store } = this.ctx;
    // Chosen on the map without being a finding: a folder above or inside one.
    this.loose = [...store.state.selected].filter((node) => !store.state.findingByNode.has(node));
    const safe = this.safeIds(this.found);
    const state = this.stateOf(safe);
    this.safeButton.setLabel(state === "all" ? "Deselect all safe" : "Select all safe");
    this.safeButton.disabled = !safe.length;
  },

  // ---- opening ------------------------------------------------------------

  isOpen(group) { return this.query.trim() ? !this.shut.has(group.key) : this.open.has(group.key); },

  toggleOpen(group) {
    const searching = Boolean(this.query.trim());
    const set = searching ? this.shut : this.open;
    if (set.has(group.key)) set.delete(group.key);
    else set.add(group.key);
    // Rows below slide to their new place; the class is off again before a resize or sort.
    this.card.classList.add("is-moving");
    clearTimeout(this.moving);
    this.moving = setTimeout(() => this.card.classList.remove("is-moving"), 400);
    this.rebuild();
  },

  arrow(event) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const el = event.target.closest(".vrow");
    const row = el && this.rows[Number(el.dataset.index)];
    if (!row || row.type === "heading") return;
    const wantOpen = event.key === "ArrowRight";
    if (row.type === "group" && this.isOpen(row.group) !== wantOpen) this.toggleOpen(row.group);
    else if (row.type !== "group" && !wantOpen) {
      const at = this.rows.findIndex((other) => other.type === "group" && other.group.key === row.group.key);
      this.list.scrollToIndex(at);
      this.list.el.querySelector(`.vrow[data-index="${at}"]`)?.focus({ preventScroll: true });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  },

  // ---- rows ---------------------------------------------------------------

  /** What a screen reader says for a row: name, place in the tree, chosen or not. */
  describeRow(el, { label, level, at, state, open }) {
    el.setAttribute("aria-label", label);
    el.setAttribute("aria-level", String(level));
    el.setAttribute("aria-posinset", String(at[0]));
    el.setAttribute("aria-setsize", String(at[1]));
    el.setAttribute("aria-checked", state === "some" ? "mixed" : String(state !== "none"));
    if (open !== undefined) el.setAttribute("aria-expanded", String(open));
  },

  groupRow(first) {
    const { ui, icon, human, format, groups } = this.ctx;
    const { h } = ui;
    let { group } = first;
    const box = ui.checkbox({ label: `Select ${group.title}`, onChange: () => this.toggleGroup(group) });
    const title = h("span", null, group.title);
    const names = h("span");
    const count = h("span", { class: "tabular" });
    const size = h("span");
    const badge = h("span", { class: "cleanup-badge" }, group.viewOnly ? ui.chip("View only", "eye") : ui.tierBadge(group.tier, group.regen));
    const chevron = h("button", { type: "button", class: "cleanup-chevron", tabindex: "-1", "aria-label": `Show what is in ${group.title}` }, icon("chevron-right", 14));
    const el = ui.listRow({
      class: "cleanup-group", leading: box, title, subtitle: names, meta: count, size,
      trailing: chevron, onClick: () => this.toggleOpen(group), onContext: (event) => this.groupMenu(event, group),
    });
    el.insertBefore(badge, el.querySelector(".row-size"));
    el.sync = (row) => {
      group = row.group;
      names.textContent = group.names;
      const age = group.findings.length === 1 ? this.ageText(group.findings[0]) : "";
      count.textContent = age || format.plural(group.findings.length, "item");
      size.textContent = human(group.bytes);
      const open = this.isOpen(group);
      el.classList.toggle("is-open", open);
      chevron.setAttribute("aria-expanded", String(open));
      const blocked = group.viewOnly || (this.loose.length > 0 && group.ids.every((node) => this.checkOf(node) === "above"));
      const state = group.viewOnly ? "none" : this.stateOf(group.ids);
      const tier = group.viewOnly ? "View only" : groups.tierInfo(group.tier, group.regen).label;
      this.describeRow(el, { label: [group.title, count.textContent, size.textContent, tier].join(", "), level: 1, at: row.at, state, open });
      box.set({ ...ui.checkState(state), disabled: blocked });
      ui.tooltip(box, group.viewOnly ? "View only" : blocked ? "Inside a folder you already selected" : "");
    };
    el.sync(first);
    return el;
  },

  ageText(finding) {
    const age = this.ctx.format.age(finding.mtime);
    return !age ? "" : age === "today" ? "Changed today" : `${age} old`;
  },

  detailNode(group) {
    const { ui, icon, reveal, fileManager } = this.ctx;
    const { h } = ui;
    const back = howBack(group.regen, group.tier);
    return h("div", { class: "cleanup-detail" },
      h("p", null, icon("restore", 14), h("span", { class: "selectable" }, back.lead && h("b", null, back.lead), back.text)),
      group.warning && h("p", { class: `cleanup-warning-${group.tier}` }, icon("warning", 14), h("span", { class: "selectable" }, group.warning.charAt(0).toUpperCase() + group.warning.slice(1))),
      group.findings.length === 1 && ui.button({ label: `Show in ${fileManager()}`, icon: "reveal", size: "sm", class: "cleanup-show", onClick: () => reveal(group.findings[0].path) }));
  },

  detailRow(first) {
    const el = this.ctx.ui.h("div", { class: "row cleanup-detail-row", "aria-level": "2" }, this.detailNode(first.group));
    el.sync = () => {};
    return el;
  },

  detailHeight(group) {
    const key = `${group.ruleId} ${group.findings.length === 1}`;
    const known = this.heights.get(key);
    if (known) return known;
    if (!this.measure.clientWidth) return 40;
    const node = this.detailNode(group);
    this.measure.append(node);
    const height = Math.ceil(node.getBoundingClientRect().height) + 14;
    node.remove();
    this.heights.set(key, height);
    return height;
  },

  itemRow(first) {
    const { ui, human, reveal, fileManager, contextMenu } = this.ctx;
    let { finding } = first;
    const name = this.itemName(finding);
    const box = ui.checkbox({ label: `Select ${name}`, onChange: () => this.toggleItem(finding) });
    const age = this.ageText(finding);
    const el = ui.listRow({
      class: "cleanup-item", leading: box, title: name, subtitle: ui.pathText(finding.path),
      meta: age && ui.h("span", { dataset: { tip: "Time since anything inside last changed" } }, age),
      size: human(finding.reclaimable_size),
      trailing: ui.button({ icon: "reveal", variant: "plain", size: "sm", tip: `Show in ${fileManager()}`, class: "cleanup-reveal", onClick: (event) => { event.stopPropagation(); reveal(finding.path); } }),
      onClick: () => this.toggleItem(finding),
      onContext: (event) => contextMenu(event, { path: finding.path, ruleId: finding.rule_id, label: finding.label }, this.blocked.has(finding.node_id) ? [] : [
        { label: this.ctx.selection.has(finding.node_id) ? "Deselect" : "Select", icon: "check", onSelect: () => this.toggleItem(finding) },
      ]),
    });
    el.sync = (row) => {
      finding = row.finding;
      const why = this.blocked.get(finding.node_id);
      const state = why ? "none" : this.checkOf(finding.node_id);
      this.describeRow(el, { label: [name, human(finding.reclaimable_size), age].filter(Boolean).join(", "), level: 2, at: row.at, state });
      box.set({ checked: state === "all" || state === "above", indeterminate: state === "some", disabled: Boolean(why) || state === "above" });
      ui.tooltip(box, why || (state === "above" ? "Inside a folder you already selected" : ""));
      el.classList.toggle("is-blocked", Boolean(why));
    };
    el.sync(first);
    return el;
  },

  headingRow() {
    const { h } = this.ctx.ui;
    return h("div", { class: "row cleanup-heading", role: "none" }, h("div", null, h("h2", null, "View only"), h("p", null, "CacheReaper does not remove these. They are listed so you can see where the space went.")));
  },

  groupMenu(event, group) {
    const { ui, reveal, fileManager, store } = this.ctx;
    event.preventDefault();
    const biggest = group.findings.reduce((a, b) => (b.reclaimable_size > a.reclaimable_size ? b : a));
    const { profileId } = store.state.scope;
    const items = [
      !group.viewOnly && { label: this.stateOf(group.ids) === "all" ? "Deselect all" : "Select all", icon: "check", onSelect: () => this.toggleGroup(group) },
      { label: this.isOpen(group) ? "Collapse" : "Show items", icon: this.isOpen(group) ? "collapse" : "expand", onSelect: () => this.toggleOpen(group) },
      { label: group.findings.length > 1 ? `Show the largest in ${fileManager()}` : `Show in ${fileManager()}`, icon: "reveal", onSelect: () => reveal(biggest.path) },
      { separator: true },
      { label: "Stop suggesting this type", icon: "minus-circle", onSelect: () => excludeRule(group.ruleId, null, group.label) },
      profileId && { label: "Stop suggesting this type in this profile", icon: "minus-circle", onSelect: () => excludeRule(group.ruleId, profileId, group.label) },
    ].filter(Boolean);
    ui.menu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : event.currentTarget, items, { label: `${group.title} actions` });
  },
});

// Ids chosen for the person across the three sections, so opening a second
// section can add its safe items without touching a selection they made.
const preselected = new Set();
preselected.payload = null;

export const apps = createView("apps");
export const developer = createView("developer");
export const system = createView("system");
