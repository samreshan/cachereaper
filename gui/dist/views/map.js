// Disk Map: the whole scan as one picture. Layout, colour, drawing and zoom
// maths live in core/map-*.js; this file owns state, input and the DOM.
import { mixRect, project, reveal as opacityAt, Spring, viewport } from "../core/map-camera.js";
import { kinds, legendFor, liftOf, MODES, painter } from "../core/map-color.js";
import { blockAt, blockFor, blocksIn, cacheShares, cachesInside, cardBeside, canOpen, follow, indexFiles, layoutMap, neighbour } from "../core/map-layout.js";
import { drawReap, planReap } from "../core/map-reap.js";
import { faceOf, paintMap, pixels, radiusOf, roundRect, writeLabel } from "../core/map-paint.js";

const MODE_KEY = "cachereaper.mapColor";
const IDLE_MS = 2000;
const CORNER = 12; // .map-stage
const TIP_ROOM = 210; // the tallest card, so its side does not change from tile to tile
const DRAG_START = 5;
const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const DRAG_REGION = { "data-tauri-drag-region": "" };
const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
const sharp = window.matchMedia("(prefers-contrast: more)");

const readMode = () => {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return MODES.some((mode) => mode.id === saved) ? saved : "safe";
  } catch (_) { return "safe"; }
};

export default {
  id: "map",

  mount(root, ctx) {
    this.ctx = ctx;
    this.visible = false;
    this.mode = readMode();
    this.payload = null;
    this.files = new Map();
    this.current = 0;
    this.trail = null; // { rootPath, names }: finds the open folder again after a rescan
    this.past = [];
    this.future = [];
    this.scene = null; // what is settled on screen: { node, layout, bitmap, words }
    this.motion = null; // a zoom or a fade in progress
    this.frame = 0;
    this.reaping = null; // { plan, frame }: the flash after a clean, over a map that is already up to date
    this.marks = null; // selection and legend highlight, kept so that a hover need not redraw them
    this.stale = true;
    this.hover = null;
    this.cursor = null; // keyboard position, a block
    this.drag = null;
    this.menu = null; // what is open over the map and names its folders
    this.spotlight = null;
    this.pinned = null;
    this.size = { w: 0, h: 0, dpr: 1 };
    this.pinch = { sum: 0, at: 0, until: 0 };
    this.build(root);
    this.sync();
  },

  // ---- DOM -----------------------------------------------------------------

  build(root) {
    const { ui: { h, button }, icon } = this.ctx;
    this.base = h("canvas", { class: "map-canvas", "aria-hidden": "true" });
    this.over = h("canvas", { class: "map-canvas map-overlay", "aria-hidden": "true" });
    this.readout = h("div", { class: "visually-hidden", role: "status", "aria-live": "polite" });
    this.stage = h("div", {
      class: "map-stage", tabindex: "0", role: "application", "aria-label": "Disk map",
      "aria-description": "Arrow keys move between blocks. Return opens a folder, Delete goes back, Space selects a cache, F fills the window.",
    }, this.base, this.over);

    this.legend = h("div", { class: "map-legend", role: "group", "aria-label": "Colours" });
    this.wholeDisk = button({ label: "Map entire disk", icon: "disk", size: "sm", variant: "plain", tip: "Map entire disk", ariaLabel: "Map entire disk", onClick: () => this.scanDisk() });
    this.unread = button({ icon: "info", size: "sm", variant: "plain", tip: "Some folders could not be read", onClick: () => this.showUnread() });
    this.extras = h("div", { class: "map-extras" }, this.wholeDisk, this.unread);

    this.hudUp = button({ icon: "chevron-left", size: "sm", variant: "plain", tip: "Enclosing folder", onClick: () => this.up() });
    this.hudPath = h("span", { class: "map-hud-path", ...DRAG_REGION });
    this.hudSize = h("span", { class: "map-hud-size tabular", ...DRAG_REGION });
    this.hudDisk = button({ label: "Map entire disk", size: "sm", onClick: () => this.scanDisk() });
    this.hudExit = button({ label: "Exit", icon: "collapse", size: "sm", variant: "plain", tip: "Leave Perspective  Esc", onClick: () => this.perspective(false) });
    this.hud = h("div", { class: "map-hud glass", role: "group", "aria-label": "Perspective", ...DRAG_REGION },
      this.hudUp, this.hudPath, this.hudSize, this.hudDisk, h("i", { class: "map-hud-line", "aria-hidden": "true" }), this.hudExit);
    // The window can still be moved by its top edge.
    this.strip = h("div", { class: "map-strip", ...DRAG_REGION });

    this.tipName = h("strong");
    this.tipSize = h("span", { class: "tabular" });
    this.tipPath = h("div", { class: "map-tip-path" });
    this.tipMeta = h("div", { class: "map-tip-meta" });
    this.tipDate = h("div", { class: "map-tip-meta" });
    this.tipNote = h("div", { class: "map-tip-note" });
    this.tipHint = h("div", { class: "map-tip-hint" });
    this.tip = h("div", { class: "map-tip", "aria-hidden": "true" }, h("div", { class: "map-tip-head" }, this.tipName, this.tipSize), this.tipMeta, this.tipPath, this.tipDate, this.tipNote, this.tipHint);

    this.foot = h("div", { class: "map-foot" }, this.legend, this.extras);
    this.map = h("div", { class: "map-frame" }, this.stage, this.foot);
    this.message = h("div", { class: "view-center" });
    root.append(h("div", { class: "page-bleed map-page" }, this.map, this.strip, this.hud, this.message, this.tip, this.readout));

    this.upButton = button({ icon: "chevron-left", tip: "Enclosing folder  Delete", variant: "plain", onClick: () => this.up() });
    this.crumbs = h("nav", { class: "map-crumbs", "aria-label": "Folder" });
    this.leading = h("div", { class: "map-leading" }, this.upButton, this.crumbs);
    this.modes = this.ctx.ui.segmented({
      options: MODES.map(({ id, label }) => ({ value: id, label })), value: this.mode, label: "Colour by", size: "sm", onChange: (mode) => this.setMode(mode),
    });
    this.enter = button({ icon: "expand", tip: "Perspective: only the map  F", onClick: () => this.perspective(true) });
    this.icon = icon;

    const { stage } = this;
    stage.addEventListener("pointerdown", (e) => this.pointerDown(e));
    stage.addEventListener("pointermove", (e) => this.pointerMove(e));
    stage.addEventListener("pointerup", (e) => this.pointerUp(e));
    stage.addEventListener("pointercancel", () => this.endDrag());
    stage.addEventListener("pointerleave", () => { if (!this.drag) this.setHover(null); });
    stage.addEventListener("contextmenu", (e) => this.openMenu(e));
    stage.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    // Tabbing here shows where the keyboard is.
    stage.addEventListener("keyup", (e) => { if (e.key === "Tab" && !this.cursor && (this.scene || this.motion)) this.moveCursor(neighbour(this.tops(), null)); });
    stage.addEventListener("blur", () => { if (this.cursor) { this.cursor = null; this.hideTip(); this.paintOver(); } });
    root.addEventListener("pointermove", () => this.wake());
    root.addEventListener("pointerdown", () => this.wake());
    new ResizeObserver(() => this.resize()).observe(stage);
    // Moving to another display can change sharpness without changing size.
    window.addEventListener("resize", () => { if (this.visible) this.resize(); });
    new ResizeObserver(() => this.fitCrumbs()).observe(this.leading);
  },

  // ---- view contract ---------------------------------------------------------

  show(params = {}) {
    this.visible = true;
    this.toolbar();
    this.sync();
    this.resize();
    this.paintOver(); // the selection may have changed while another section was open
    if (this.payload && (params.node !== undefined || params.path)) this.showItem(params);
    if (params.perspective) this.perspective(true);
  },

  hide() {
    this.visible = false;
    this.endDrag();
    this.hover = null;
    this.cursor = null;
    this.hideTip();
    this.settle();
    clearTimeout(this.idleTimer);
    this.map.parentElement.classList.remove("is-perspective", "is-idle");
  },

  update(change) {
    if (change === "scan") { this.sync(); this.toolbar(); }
    else if (change === "progress") this.progress();
    else if (change === "gone") this.reap();
    else if (change === "selection") { this.paintOver(); this.refreshTip(); }
    else if (change === "theme") { this.buildLegend(); this.repaint(); }
  },

  toolbar() {
    if (!this.visible) return;
    this.ctx.shell.setToolbar(this.payload ? { leading: this.leading, trailing: [this.modes, this.enter] } : {});
    this.fitCrumbs();
  },

  /** Bring everything in line with the store: states, data, chrome. */
  sync() {
    const { store, ui, scan } = this.ctx;
    const s = store.state;
    if (s.payload !== this.payload) this.load(s.payload);
    const ready = Boolean(this.payload && this.payload.nodes.length);
    this.map.hidden = !ready;
    this.message.hidden = ready;
    if (ready) ui.fill(this.message); // he does not sleep behind the map
    if (!ready) {
      this.busy = null;
      if (s.scanning) {
        this.busy = ui.progressState({ title: "Mapping your disk", message: "Starting" });
        ui.fill(this.message, this.busy);
      } else if (s.scanError) {
        ui.fill(this.message, ui.errorState({ title: "The scan did not finish", message: s.scanError, action: ui.button({ label: "Try again", variant: "primary", onClick: () => scan.start() }) }));
      } else {
        ui.fill(this.message, ui.emptyState({
          pet: true, title: "See the whole disk at once", message: "Every folder becomes a block. The bigger the block, the more space it takes.",
          action: [ui.button({ label: "Map entire disk", variant: "brand", size: "lg", onClick: () => this.scanDisk() }), ui.button({ label: "Home folder only", size: "lg", onClick: () => scan.start({ scope: scan.SCOPES.home(), mode: "whole" }) })],
        }));
      }
    }
    this.chrome();
    this.progress();
  },

  load(payload) {
    const nodes = payload?.nodes || [];
    // Node ids mean something else from here on. A drag box or a menu that is
    // still open was made from the old ones.
    this.endDrag();
    this.menu?.close();
    this.menu = null;
    this.payload = payload;
    this.settle();
    this.scene = null;
    this.hover = null;
    this.cursor = null;
    this.hideTip();
    this.files = indexFiles(payload?.map_files);
    this.kindOf = kinds(nodes);
    this.shares = cacheShares(nodes, this.ctx.store.state.gone);
    this.held = new Map();
    this.claimed = [];
    nodes.forEach((node, id) => { if (node.r) this.claimed.push(id); });
    this.past = [];
    this.future = [];
    // Stay in the same folder after a rescan. Ids change, names do not.
    let at = 0;
    if (nodes.length && this.trail?.rootPath === payload.root_path) {
      for (const name of this.trail.names) {
        const next = (nodes[at].c || []).find((id) => nodes[id].n === name);
        if (next === undefined || !canOpen(nodes, this.files, next)) break;
        at = next;
      }
    }
    this.current = at;
    this.remember();
    this.resize(true);
  },

  remember() {
    if (!this.payload) { this.trail = null; return; }
    this.trail = { rootPath: this.payload.root_path, names: this.ctx.tree.ancestry(this.current).slice(1).map(this.ctx.tree.nameOf) };
  },

  progress() {
    const { store, format } = this.ctx;
    const { progress, scanning } = store.state;
    if (this.busy && progress) {
      this.busy.set({ message: progress.cancelling ? progress.label : progress.files ? `${format.count(progress.files)} files, ${format.human(progress.bytes || 0)}` : progress.label || "Starting" });
    }
    if (this.payload) this.hudSize.textContent = scanning ? (progress?.files ? `Scanning, ${format.count(progress.files)} files` : "Scanning") : format.human(this.ctx.tree.sizeOf(this.current));
  },

  // ---- chrome around the map ----------------------------------------------------

  isWholeDisk() {
    return /^(\/|[A-Za-z]:[\\/]?)$/.test(this.ctx.store.state.rootPath || "");
  },

  scanDisk() {
    const { scan } = this.ctx;
    scan.start({ scope: scan.SCOPES.disk(), mode: "whole" });
  },

  rootName() {
    const { store, format } = this.ctx;
    const { rootPath, homePath } = store.state;
    if (this.isWholeDisk()) return store.state.platform === "macos" ? "Macintosh HD" : rootPath;
    return rootPath === homePath ? "Home" : format.baseName(rootPath);
  },

  chrome() {
    const { store, tree, ui } = this.ctx;
    if (!this.payload) return;
    const { scanning } = store.state;
    const atRoot = this.current === 0;
    this.upButton.disabled = atRoot;
    this.hudUp.disabled = atRoot;
    this.wholeDisk.hidden = this.isWholeDisk() || scanning;
    this.hudDisk.hidden = this.wholeDisk.hidden;
    this.unread.hidden = !this.payload.stats.unreadable;
    this.extras.hidden = this.wholeDisk.hidden && this.unread.hidden;
    this.nameHud();
    const chain = tree.ancestry(this.current);
    this.chain = chain;
    this.crumbItems = chain.map((id, i) => ui.h("button", {
      type: "button", class: "map-crumb", "aria-current": i === chain.length - 1 ? "location" : null, onclick: () => this.go(id),
    }, i ? tree.nameOf(id) : this.rootName()));
    this.fitCrumbs();
    this.progress();
    this.buildLegend();
  },

  nameHud() {
    const { tree } = this.ctx;
    this.hudPath.textContent = [this.rootName(), ...tree.ancestry(this.current).slice(1).map(tree.nameOf)].slice(-3).join("  ›  ");
    this.progress();
  },

  /** What floats over the map in Perspective and must not cover a name. */
  covered() {
    if (!this.isPerspective()) return [];
    // Its width follows the name of the folder that is about to be drawn.
    this.nameHud();
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = this.hud;
    const bar = { x: offsetLeft - offsetWidth / 2 - 6, y: 0, w: offsetWidth + 12, h: offsetTop + offsetHeight };
    return this.ctx.store.state.platform === "macos" ? [{ x: 0, y: 0, w: 104, h: 44 }, bar] : [bar];
  },

  /** Show as many folders as fit; the middle ones move into a menu. */
  fitCrumbs() {
    const { ui } = this.ctx;
    const items = this.crumbItems;
    if (!items || !this.crumbs.isConnected || !this.crumbs.clientWidth) return;
    const arrow = () => ui.h("i", { "aria-hidden": "true" }, this.icon("chevron-right", 10));
    for (let hidden = 0; hidden < items.length; hidden += 1) {
      // Drop from just after the root, then the root itself.
      const cut = Math.min(hidden, items.length - 2);
      const head = hidden > items.length - 2 ? [] : items.slice(0, 1);
      const parts = items.length === 1 ? items : [...head, ...items.slice(1 + Math.max(0, cut))];
      const row = [];
      parts.forEach((item, i) => {
        if (i) row.push(arrow());
        else if (!head.length && items.length > 1) row.push(this.moreCrumbs(items.length - 1), arrow());
        row.push(item);
        if (i === 0 && head.length && cut > 0) row.push(arrow(), this.moreCrumbs(1 + cut, 1));
      });
      ui.fill(this.crumbs, row);
      const here = items[items.length - 1];
      if (this.crumbs.scrollWidth <= this.crumbs.clientWidth + 1 && here.scrollWidth <= here.clientWidth + 1) break;
    }
  },

  moreCrumbs(end, start = 0) {
    const { ui, tree } = this.ctx;
    const el = ui.h("button", { type: "button", class: "map-crumb map-crumb-more", "aria-label": "Folders in between", "aria-haspopup": "menu" }, this.icon("more", 14));
    el.addEventListener("click", () => { this.menu = ui.menu(el, this.chain.slice(start, end).map((id) => ({ label: id ? tree.nameOf(id) : this.rootName(), icon: "folder", onSelect: () => this.go(id) })), { label: "Folders" }); });
    return el;
  },

  buildLegend() {
    if (!this.scene && !this.motion) return;
    const { ui, groups, theme } = this.ctx;
    const { h } = ui;
    const layout = this.layout();
    const paint = this.painter();
    const findings = this.ctx.store.state.findings.filter((f) => this.ctx.tree.covers(this.current, f.node_id));
    const tiers = Object.fromEntries(["low", "medium", "high"].map((tier) => [tier, groups.tierInfo(tier, findings.filter((f) => f.tier === tier).map((f) => f.regen))]));
    // One colour, two answers. Only the amber tier mixes them.
    const back = findings.filter((f) => f.tier === "medium").map((f) => groups.isFinal(f.regen, "medium"));
    if (back.includes(true) && back.includes(false)) tiers.medium = { ...tiers.medium, label: "Reinstall or can't undo" };
    const present = new Set(layout.blocks.filter((b) => b.type !== "frame" && b.w * b.h > 700).map(paint.key));
    ui.fill(this.legend, legendFor(this.mode, theme.isDark(), present, tiers).map(({ key, label, color }) => {
      const el = h("button", { type: "button", class: "map-key", "aria-pressed": String(this.pinned?.key === key && this.pinned !== null), dataset: this.mode === "safe" && key ? { tip: tiers[key].hint } : {} },
        h("i", { style: { background: color }, "aria-hidden": "true" }), label);
      el.addEventListener("pointerenter", () => { this.spotlight = { key }; this.paintOver(); });
      el.addEventListener("pointerleave", () => { this.spotlight = null; this.paintOver(); });
      el.addEventListener("click", () => {
        this.pinned = this.pinned && this.pinned.key === key ? null : { key };
        for (const peer of this.legend.children) peer.setAttribute("aria-pressed", String(peer === el && this.pinned !== null));
        this.paintOver();
      });
      return el;
    }));
    this.fitLegend();
  },

  /** On a narrow map the button beside the legend is only its icon. */
  fitLegend() {
    this.foot.classList.remove("is-tight");
    this.foot.classList.toggle("is-tight", this.legend.scrollWidth > this.legend.clientWidth);
  },

  showUnread() {
    const { ui, format, store } = this.ctx;
    const { stats } = this.payload;
    const shown = (stats.unreadable_paths || []).slice(0, 8);
    ui.popover(this.unread, ui.h("div", { class: "map-unread" },
      ui.h("strong", null, `${format.plural(stats.unreadable, "folder")} could not be read`),
      ui.h("p", null, "Their space is missing from this map."),
      shown.map((path) => ui.h("div", { class: "map-unread-path", title: path }, format.tildify(path, store.state.homePath)))), { align: "end", width: 340, label: "Unreadable folders" });
  },

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.pinned = null;
    this.spotlight = null;
    try { localStorage.setItem(MODE_KEY, mode); } catch (_) { /* only a preference */ }
    this.repaint();
    this.buildLegend();
  },

  // ---- drawing ------------------------------------------------------------------

  isPerspective() { return this.ctx.shell?.isImmersive() || false; },

  painter() {
    const { tree, theme, store } = this.ctx;
    const dark = theme.isDark();
    const key = `${this.mode}${dark}${sharp.matches}`;
    const { gone } = store.state;
    if (this.paintKey !== key || this.paintFor !== this.payload || this.paintGone !== gone) {
      this.paintKey = key;
      this.paintGone = gone;
      this.paintFor = this.payload;
      this.paint = painter({ mode: this.mode, dark, nodes: store.state.nodes, kindOf: this.kindOf, tierOf: tree.inheritedTier, isGone: (id) => tree.isGone(id, gone), shares: this.shares, sharp: sharp.matches });
    }
    return this.paint;
  },

  textOf(block) {
    const { tree, human } = this.ctx;
    const size = human(block.value);
    if (block.type === "file") return { name: block.file.n, size };
    if (block.type === "rest") return { name: block.count > 1 ? `${this.ctx.format.count(block.count)} smaller` : "Smaller items", size };
    if (block.type === "own") return { name: "Other files", size };
    const { nodes, findingByNode } = this.ctx.store.state;
    const { t, g } = nodes[block.node];
    const final = this.mode === "safe" && t && !tree.isGone(block.node) && this.ctx.groups.isFinal(findingByNode.get(block.node)?.regen || g, t);
    return { name: block.chain ? block.chain.map(tree.nameOf).join(" / ") : block.node ? tree.nameOf(block.node) : this.rootName(), size, note: final ? "Can't undo" : "" };
  },

  surface(w = this.size.w, h = this.size.h) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * this.size.dpr));
    canvas.height = Math.max(1, Math.round(h * this.size.dpr));
    return canvas;
  },

  /** Lay out and draw one folder off screen. */
  picture(node, layout = null) {
    const { w, h } = this.size;
    const plan = layout || layoutMap({ nodes: this.ctx.store.state.nodes, files: this.files, root: node, width: w, height: h });
    const bitmap = this.surface();
    const g = bitmap.getContext("2d", { alpha: false });
    g.scale(bitmap.width / w, bitmap.height / h);
    const words = paintMap(g, { layout: plan, paint: this.painter(), text: (block) => this.textOf(block), avoid: this.covered() });
    return { node, layout: plan, bitmap, words };
  },

  /** The layout input is tested against: always where the map is heading. */
  layout() {
    if (this.motion?.kind === "zoom") return (this.motion.spring.target ? this.motion.inner : this.motion.outer).layout;
    return (this.motion ? this.motion.to : this.scene).layout;
  },

  resize(force = false) {
    const w = this.stage.clientWidth;
    const h = this.stage.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (!w || !h || (!force && this.scene && w === this.size.w && h === this.size.h && dpr === this.size.dpr)) return;
    this.settle();
    this.size = { w, h, dpr };
    for (const canvas of [this.base, this.over]) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const at = force ? null : this.cursor;
    this.hover = null;
    this.cursor = null;
    this.hideTip();
    if (!this.payload?.nodes.length) return;
    this.scene = this.picture(this.current);
    // The keyboard stays on its block.
    if (at) this.cursor = this.scene.layout.blocks.find((b) => b.type === at.type && b.node === at.node && b.file?.n === at.file?.n) || null;
    if (this.cursor) this.placeTip(this.cursor);
    this.blit();
    this.paintOver();
    this.buildLegend();
  },

  /** Same layout, new colours. */
  repaint() {
    if (!this.scene && !this.motion) return;
    this.settle();
    const from = this.scene.bitmap;
    this.fade(from, this.picture(this.scene.node, this.scene.layout));
  },

  screen() { const g = this.base.getContext("2d", { alpha: false }); g.setTransform(this.base.width / this.size.w, 0, 0, this.base.height / this.size.h, 0, 0); return g; },

  blit() {
    const g = this.screen();
    g.globalAlpha = 1;
    g.drawImage(this.scene.bitmap, 0, 0, this.size.w, this.size.h);
  },

  // ---- motion ---------------------------------------------------------------------

  /** Cross-fade, and with `box` also grow or shrink from there to the full view. */
  fade(from, to, box = null) {
    const full = { x: 0, y: 0, w: this.size.w, h: this.size.h };
    this.motion = { kind: "fade", from, to, box: box && !calm.matches ? box : full, full, spring: new Spring(0, 1, box ? 0.4 : 0.26) };
    this.run();
  },

  /**
   * Something was cleaned. The map is right at once; if the person is looking at
   * it, those blocks also flash once on top. New results end that at any moment.
   */
  reap() {
    const { tree, store, theme } = this.ctx;
    const { nodes, gone, payload } = store.state;
    if (payload !== this.payload) return; // a newer scan came in while hidden, and is loaded next
    const before = this.paint;
    this.shares = cacheShares(nodes, gone);
    if (!this.scene && !this.motion) return;
    this.settle();
    const { node, layout } = this.scene;
    const removed = layout.blocks.filter((b) => b.type !== "frame" && tree.isGone(b.node));
    this.scene = this.picture(node, layout);
    this.blit();
    this.buildLegend();
    this.refreshTip();
    this.paintOver();
    if (!this.visible || calm.matches || document.hidden || !before || !removed.length) return;
    const snap = pixels(this.screen());
    const plan = planReap(removed.map((block) => ({ ...faceOf(block, snap), fill: before.fill(block) })));
    const strength = theme.isDark() ? 0.75 : 1;
    let start = 0;
    const tick = (now) => {
      start = start || now;
      this.blit();
      const g = this.screen();
      const more = drawReap(g, plan, now - start, strength);
      g.globalAlpha = 1;
      if (more) this.reaping.frame = requestAnimationFrame(tick);
      else this.reaping = null;
    };
    this.reaping = { plan, frame: requestAnimationFrame(tick) };
  },

  stopReap() {
    if (!this.reaping) return;
    cancelAnimationFrame(this.reaping.frame);
    this.reaping = null;
    this.blit();
  },

  run() {
    this.stopReap();
    this.over.classList.add("is-moving");
    this.hideTip();
    cancelAnimationFrame(this.frame);
    let last = 0;
    const tick = (now) => {
      const { motion } = this;
      if (!motion) return;
      const done = motion.spring.step(last ? Math.min(0.034, (now - last) / 1000) : 1 / 120);
      last = now;
      if (done) { this.settle(); return; }
      this.drawMotion();
      this.frame = requestAnimationFrame(tick);
    };
    this.drawMotion();
    this.frame = requestAnimationFrame(tick);
  },

  drawMotion() {
    const { motion } = this;
    const { w, h } = this.size;
    const g = this.screen();
    const p = Math.max(0, Math.min(1, motion.spring.value));
    const draw = (bitmap, r, alpha) => { g.globalAlpha = alpha; g.drawImage(bitmap, r.x, r.y, r.w, r.h); };
    const full = { x: 0, y: 0, w, h };
    if (motion.kind === "fade") {
      const box = mixRect(motion.box, motion.full, p);
      g.globalAlpha = 1;
      g.fillStyle = this.painter().colors.base;
      g.fillRect(0, 0, w, h);
      draw(motion.from, box, 1);
      draw(motion.to.bitmap, box, p);
    } else if (motion.flat) {
      draw(motion.outer.bitmap, full, 1);
      draw(motion.inner.bitmap, full, p);
    } else {
      const view = viewport(p, motion.r, w, h);
      draw(motion.outer.bitmap, project(full, view, w, h), 1);
      draw(motion.inner.bitmap, project(motion.r, view, w, h), opacityAt(p));
    }
    g.globalAlpha = 1;
  },

  /** End any motion at its destination. */
  settle() {
    this.stopReap();
    cancelAnimationFrame(this.frame);
    const { motion } = this;
    if (!motion) return;
    this.motion = null;
    this.scene = motion.kind === "zoom" ? (motion.spring.target ? motion.inner : motion.outer) : motion.to;
    this.over.classList.remove("is-moving");
    this.blit();
    this.paintOver();
    // The card was put away for the zoom. The keyboard has no way to call it back.
    if (this.cursor) this.placeTip(this.cursor);
  },

  /** Freeze what is on screen right now, so a new zoom can start from it. */
  freeze() {
    const bitmap = this.surface();
    bitmap.getContext("2d", { alpha: false }).drawImage(this.base, 0, 0, bitmap.width, bitmap.height);
    return bitmap;
  },

  /** Where a rectangle of the destination layout is on screen at this moment. */
  onScreen(rect) {
    const { motion } = this;
    const { w, h } = this.size;
    if (!motion) return rect;
    if (motion.kind === "fade") {
      const box = mixRect(motion.box, motion.full, motion.spring.value);
      return { x: box.x + (rect.x * box.w) / w, y: box.y + (rect.y * box.h) / h, w: (rect.w * box.w) / w, h: (rect.h * box.h) / h };
    }
    if (motion.flat) return rect;
    const view = viewport(motion.spring.value, motion.r, w, h);
    if (!motion.spring.target) return project(rect, view, w, h);
    const { r } = motion;
    return project({ x: r.x + (rect.x * r.w) / w, y: r.y + (rect.y * r.h) / h, w: (rect.w * r.w) / w, h: (rect.h * r.h) / h }, view, w, h);
  },

  go(node, { record = true } = {}) {
    const { store: { state: { nodes } }, tree, format } = this.ctx;
    if (node === this.current || !nodes[node] || (!this.scene && !this.motion)) return;
    if (node !== 0 && !canOpen(nodes, this.files, node)) return;
    if (record) { this.past.push(this.current); this.future = []; }
    const before = this.current;
    this.current = node;
    this.hover = null;
    const keyboard = Boolean(this.cursor);
    this.cursor = null;
    this.remember();
    this.zoom(before, node);
    this.chrome();
    if (keyboard) {
      const block = tree.covers(node, before) ? blockFor(this.layout(), nodes, before) : null;
      this.cursor = block && block.depth === 1 ? block : neighbour(this.tops(), null);
    }
    const here = `${node ? tree.nameOf(node) : this.rootName()}, ${format.human(tree.sizeOf(node))}`;
    this.say(this.cursor ? `${here}. ${this.spoken(this.cursor)}` : here);
  },

  zoom(before, node) {
    const { tree, store: { state: { nodes } } } = this.ctx;
    const { motion } = this;
    // Turning back mid-zoom: same two pictures, the other way, speed kept.
    if (motion?.kind === "zoom") {
      const target = motion.inner.node === node ? 1 : motion.outer.node === node ? 0 : null;
      if (target !== null) { motion.spring.target = target; return; }
    }
    const full = { x: 0, y: 0, w: this.size.w, h: this.size.h };
    const inward = tree.covers(before, node);
    const outward = !inward && tree.covers(node, before);
    const from = this.motion ? { node: null, layout: this.layout(), bitmap: this.freeze() } : this.scene;
    const next = this.picture(node);
    if (!inward && !outward) { this.fade(from.bitmap, next); return; }
    const plan = inward ? this.layout() : next.layout;
    const block = blockFor(plan, nodes, inward ? node : before);
    let r = block || { x: full.w * 0.3, y: full.h * 0.3, w: full.w * 0.4, h: full.h * 0.4 };
    if (inward) r = this.onScreen(r);
    cancelAnimationFrame(this.frame);
    this.motion = {
      kind: "zoom", flat: calm.matches, r: { x: r.x, y: r.y, w: r.w, h: r.h },
      outer: inward ? from : next, inner: inward ? next : from,
      spring: new Spring(inward ? 0 : 1, inward ? 1 : 0, calm.matches ? 0.2 : 0.42),
    };
    this.run();
  },

  /** One step out. Folders that hold only the next one were passed together on the way in. */
  up() {
    if (this.current === 0) return;
    const { store: { state: { nodes } }, tree } = this.ctx;
    let to = tree.parentOf(this.current);
    while (to !== 0 && follow(nodes, this.files, to).includes(this.current)) to = tree.parentOf(to);
    this.go(to);
  },

  travel(from, to) {
    if (!from.length) return;
    to.push(this.current);
    this.go(from.pop(), { record: false });
  },

  /** The deepest folder on this map that holds `path`, or null when it is outside the scan. */
  locate(path) {
    const { nodes, rootPath } = this.ctx.store.state;
    const clean = (value) => String(value || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const root = clean(rootPath);
    const full = clean(path);
    if (full !== root && !full.startsWith(`${root}/`)) return null;
    let at = 0;
    for (const name of full.slice(root.length).split("/").filter(Boolean)) {
      const next = (nodes[at].c || []).find((id) => nodes[id].n === name);
      if (next === undefined) break;
      at = next;
    }
    return at;
  },

  /** Point at what another section asked for: { node } a folder, { path } a file or folder. */
  showItem({ node, path }) {
    const { store: { state: { nodes } }, tree, ui, format } = this.ctx;
    const at = node === undefined ? this.locate(path) : Number(node);
    if (at === null || !nodes[at]) {
      ui.toast("That is outside the scanned folder.");
      return;
    }
    if (!path || tree.pathOf(at) === path || !canOpen(nodes, this.files, at)) { this.showNode(at); return; }
    // A file: open its folder and mark its block, or the block that stands for small files.
    this.go(at);
    this.settle();
    const name = format.baseName(path);
    const own = this.layout().blocks.filter((block) => block.node === at);
    this.mark(own.find((block) => block.type === "file" && block.file.n === name) || own.find((block) => block.type === "own") || own.find((block) => block.type === "rest"));
  },

  mark(block) {
    this.stage.focus({ preventScroll: true });
    this.cursor = null;
    this.hideTip();
    if (block) this.moveCursor(block);
    else this.paintOver();
  },

  /** Open the folder around a node and point at it. */
  showNode(node) {
    const { store: { state: { nodes } }, tree } = this.ctx;
    if (!nodes[node]) return;
    const parent = node === 0 ? 0 : tree.parentOf(node);
    this.go(parent);
    this.settle();
    this.mark(this.layout().byNode.get(node));
  },

  /** Only the map: no sidebar, no toolbar. */
  perspective(on) {
    const { shell } = this.ctx;
    if (!this.payload || on === this.isPerspective()) return;
    this.settle();
    const old = this.scene?.bitmap;
    const was = this.stage.getBoundingClientRect();
    this.map.parentElement.classList.toggle("is-perspective", on);
    shell.setImmersive(on);
    this.resize(true);
    const now = this.stage.getBoundingClientRect();
    if (old && this.scene) this.fade(old, this.scene, { x: was.left - now.left, y: was.top - now.top, w: was.width, h: was.height });
    this.stage.focus({ preventScroll: true });
    this.wake();
    this.say(on ? "Perspective on. Press Escape to leave." : "Perspective off");
  },

  /** Show the HUD, then let it go after two still seconds. */
  wake() {
    if (!this.isPerspective()) return;
    const page = this.map.parentElement;
    page.classList.remove("is-idle");
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.isPerspective() || this.drag || this.hud.matches(":hover") || this.ctx.store.state.scanning) { if (this.isPerspective()) this.wake(); return; }
      page.classList.add("is-idle");
      if (!this.cursor) this.hideTip();
    }, IDLE_MS);
  },

  // ---- overlay: selection, hover, keyboard, drag box ---------------------------------

  /** `marks` false: only the pointer moved, so selection and highlight are as they were. */
  paintOver(marks = true) {
    if (marks) this.stale = true;
    if (this.overQueued || !this.visible) return;
    this.overQueued = true;
    requestAnimationFrame(() => { this.overQueued = false; this.drawOver(); });
  },

  drawOver() {
    const { w, h } = this.size;
    const g = this.over.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.over.width, this.over.height);
    if (!this.scene || this.motion) return;
    const { theme, store } = this.ctx;
    const { layout } = this.scene;
    const dark = theme.isDark();
    const blue = theme.cssVar("--blue");
    const chosen = this.drag?.moved ? new Set([...store.state.selected, ...this.drag.picked]) : store.state.selected;
    if (this.stale) { this.drawMarks(layout, dark, blue, chosen); this.stale = false; }
    if (this.marked) g.drawImage(this.marks, 0, 0);
    g.setTransform(this.over.width / w, 0, 0, this.over.height / h, 0, 0);
    const trace = this.tracer(g, layout);

    if (this.hover && !this.drag?.moved) {
      const { hover } = this;
      const { top } = hover;
      // The other top folders step back a little.
      g.fillStyle = dark ? "rgba(0,0,0,0.2)" : "rgba(0,0,0,0.07)";
      g.fillRect(0, 0, w, top.y);
      g.fillRect(0, top.y + top.h, w, h - top.y - top.h);
      g.fillRect(0, top.y, top.x, top.h);
      g.fillRect(top.x + top.w, top.y, w - top.x - top.w, top.h);
      const chosenAt = this.chosenAt(hover, chosen);
      if (top !== hover && !this.outlined.has(top)) {
        g.lineWidth = 2;
        g.strokeStyle = dark ? "rgba(255,255,255,0.42)" : "rgba(35,26,25,0.38)";
        trace(top, -1);
        g.stroke();
      }
      // A chosen tile keeps its blue: no lift, and the dark line goes inside the blue one.
      if (!chosenAt) {
        g.fillStyle = `rgba(255,255,255,${liftOf(this.painter().fill(hover))})`;
        trace(hover);
        g.fill();
        const label = this.scene.words.get(hover);
        const light = this.spotlight || this.pinned;
        if (label && (!light || this.painter().matches(hover, light.key))) writeLabel(g, label);
      }
      g.lineWidth = 2;
      g.strokeStyle = dark ? "#f8f1ec" : "#231a19";
      trace(hover, -1 - chosenAt);
      g.stroke();
    }
    if (this.cursor) {
      g.lineWidth = 5;
      g.strokeStyle = dark ? "rgba(0,0,0,0.6)" : "rgba(255,255,255,0.95)";
      trace(this.cursor, -2.5); g.stroke();
      g.lineWidth = 3;
      g.strokeStyle = blue;
      trace(this.cursor, -1.5); g.stroke();
    }
    if (this.drag?.moved) {
      const box = this.dragBox();
      roundRect(g, box.x + 0.5, box.y + 0.5, box.w, box.h, 3);
      g.fillStyle = dark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.07)";
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = dark ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.45)";
      g.stroke();
    }
  },

  /** Width of the blue line a tile already has: it, or a folder around it, is chosen. */
  chosenAt(block, chosen) {
    if (this.outlined.has(block)) return this.outlined.get(block);
    for (let id = block.type === "rest" ? -1 : block.node, hop = 0; id >= 0 && hop < 128; id = this.ctx.tree.parentOf(id), hop += 1) if (chosen.has(id)) return 2.5;
    return 0;
  },

  /** Path around the coloured part of a block. */
  tracer(g, layout) {
    const snap = pixels(g);
    return (block, grow = 0) => {
      const { x, y, w, h } = faceOf(block, snap);
      const side = (length) => Math.max(0.5, length + grow * 2);
      const corners = radiusOf(block, this.isPerspective() ? 0 : CORNER, layout).map((radius) => Math.max(0, radius + grow));
      roundRect(g, x - grow, y - grow, side(w), side(h), corners);
    };
  },

  /** Legend highlight and selection, on their own canvas. */
  drawMarks(layout, dark, blue, chosen) {
    const light = this.spotlight || this.pinned;
    this.marked = Boolean(light || chosen.size);
    this.outlined = new Map(); // block -> width of its blue line
    if (!this.marked) { this.marks = null; return; }
    if (!this.marks) this.marks = document.createElement("canvas");
    // Setting the size also clears it.
    this.marks.width = this.over.width;
    this.marks.height = this.over.height;
    const g = this.marks.getContext("2d");
    g.setTransform(this.over.width / this.size.w, 0, 0, this.over.height / this.size.h, 0, 0);
    const trace = this.tracer(g, layout);
    const paint = this.painter();

    if (light) {
      g.globalAlpha = dark ? 0.76 : 0.78;
      g.fillStyle = paint.colors.base;
      for (const block of layout.blocks) {
        if (block.type === "frame" || paint.matches(block, light.key)) continue;
        trace(block);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    if (!chosen.size) return;
    const { bounds, partial } = this.outlines(layout, chosen);
    const outline = (box, width) => {
      g.lineWidth = width + 2;
      g.strokeStyle = dark ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.85)";
      trace(box, -(width + 2) / 2); g.stroke();
      g.lineWidth = width;
      g.strokeStyle = blue;
      trace(box, -width / 2); g.stroke();
    };
    // Something chosen inside a block that is drawn as one tile.
    for (const box of partial) { outline(box, 1.5); this.badge(g, box, blue, false); this.outlined.set(box, 1.5); }
    // No wash on Review red: with blue over it, it turns pink. The outline and the tick say it.
    [g.fillStyle, g.globalAlpha] = paint.colors.wash;
    const inside = (tile, b) => tile.x >= b.x && tile.y >= b.y && tile.x + tile.w <= b.x + b.w && tile.y + tile.h <= b.y + b.h;
    const red = layout.blocks.filter((b) => b.type !== "frame" && paint.key(b) === "high");
    for (const box of bounds) {
      this.outlined.set(box, 2.5);
      const washed = red.some((tile) => inside(tile, box)) ? layout.blocks.filter((b) => b.type !== "frame" && inside(b, box) && paint.key(b) !== "high") : [box];
      for (const tile of washed) { trace(tile); g.fill(); }
    }
    g.globalAlpha = 1;
    // Names go back on top of the wash.
    for (const [tile, label] of this.scene.words) {
      if (light && !paint.matches(tile, light.key)) continue;
      if (bounds.some((b) => inside(tile, b))) writeLabel(g, label);
    }
    for (const box of bounds) { outline(box, 2.5); this.badge(g, box, blue, true); }
  },

  /** Tick for a chosen block, dash for one that is partly chosen. */
  badge(g, box, blue, whole) {
    if (box.w < 34 || box.h < 40) return;
    const x = box.x + box.w - 14;
    const y = box.y + box.h - 14;
    g.beginPath();
    g.arc(x, y, 8, 0, Math.PI * 2);
    g.fillStyle = blue;
    g.fill();
    g.lineWidth = 1.75;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#ffffff";
    g.stroke();
    g.beginPath();
    if (whole) { g.moveTo(x - 3.4, y + 0.2); g.lineTo(x - 1, y + 2.7); g.lineTo(x + 3.5, y - 2.6); }
    else { g.moveTo(x - 3.3, y); g.lineTo(x + 3.3, y); }
    g.stroke();
  },

  /** Blocks to outline: chosen folders, and tiles that hold a chosen folder. */
  outlines(layout, chosen) {
    const { covers } = this.ctx.tree;
    const { nodes } = this.ctx.store.state;
    const bounds = [];
    const partial = new Set();
    for (const id of chosen) {
      if (covers(id, layout.root)) return { bounds: [{ x: 0, y: 0, w: layout.width, h: layout.height }], partial: [] };
      const block = layout.byNode.get(id);
      if (block) { bounds.push(block); continue; }
      const holder = covers(layout.root, id) ? blockFor(layout, nodes, id) : null;
      if (holder && holder.type === "child") partial.add(holder);
    }
    return { bounds, partial };
  },

  // ---- pointer ------------------------------------------------------------------------

  point(e) {
    const box = this.stage.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  },

  /** What is under the pointer, even while the map is still moving. */
  hit(e) {
    if (!this.scene && !this.motion) return null;
    const { x, y } = this.point(e);
    if (x < 0 || y < 0 || x > this.size.w || y > this.size.h) return null;
    const { w, h } = this.size;
    const shown = this.onScreen({ x: 0, y: 0, w, h });
    return blockAt(this.layout(), ((x - shown.x) * w) / shown.w, ((y - shown.y) * h) / shown.h);
  },

  pointerDown(e) {
    if (e.button !== 0 || (e.ctrlKey && this.ctx.store.state.platform === "macos")) return;
    this.stage.focus({ preventScroll: true });
    this.leaveCursor();
    const { x, y } = this.point(e);
    this.drag = { x0: x, y0: y, x1: x, y1: y, moved: false, picked: [], payload: this.payload };
    try { this.stage.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone */ }
    this.paintOver();
  },

  /** The pointer takes over from the keyboard. The card names keys, so it is written again. */
  leaveCursor() {
    if (!this.cursor) return;
    this.cursor = null;
    this.hideTip();
    this.paintOver(false);
  },

  pointerMove(e) {
    const { drag } = this;
    if (drag) {
      const { x, y } = this.point(e);
      drag.x1 = Math.max(0, Math.min(this.size.w, x));
      drag.y1 = Math.max(0, Math.min(this.size.h, y));
      if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) < DRAG_START) return;
      if (!drag.moved) { this.settle(); this.hover = null; this.hideTip(); drag.moved = true; }
      drag.picked = this.pick(this.dragBox());
      this.paintOver();
      return;
    }
    const block = this.hit(e);
    this.leaveCursor();
    this.setHover(block);
    if (block && !this.motion) this.placeTip(block, e);
  },

  pointerUp(e) {
    const { drag } = this;
    if (!drag) return;
    this.endDrag();
    if (drag.payload !== this.ctx.store.state.payload) return;
    if (drag.moved) {
      const { selection } = this.ctx;
      if (drag.picked.length) selection.setMany(drag.picked, true);
      else this.hint(e, "Nothing to select here", "Only known caches can be selected.");
      return;
    }
    const block = this.hit(e);
    if (!block) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) this.toggle(block);
    else this.open(block);
  },

  endDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.paintOver();
  },

  dragBox() {
    const { x0, y0, x1, y1 } = this.drag;
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  },

  /** Folders a drag box means: whole folders rather than their hundred parts. */
  pick(box) {
    const { tree, selection, store } = this.ctx;
    const { layout } = this.scene;
    const inside = blocksIn(layout, box);
    const leaves = new Set(inside.filter((b) => b.type === "child").map((b) => b.node));
    const wanted = new Set();
    const mixed = new Set();
    for (const id of tree.collapseToFolders(leaves, layout.root, layout.drawnUnder)) {
      const claimed = tree.claimedAncestor(id);
      if (claimed === null) mixed.add(id);
      else wanted.add(claimed);
    }
    // A plain folder cannot be chosen, but the caches drawn inside it can.
    for (const id of cachesInside(store.state.nodes, this.claimed, mixed)) wanted.add(id);
    // A cache made of one huge file has no folder tile to catch.
    for (const block of inside) if (block.type === "file") wanted.add(tree.claimedAncestor(block.node));
    wanted.delete(null);
    return [...wanted].map((id) => selection.resolve(id).id).filter((id) => id !== null);
  },

  /** A click moves one level towards the block. */
  target(block) {
    const { store: { state: { nodes } }, tree } = this.ctx;
    if (block.type === "frame") return block.chain[block.chain.length - 1];
    const steps = tree.ancestry(block.node);
    const next = steps[steps.indexOf(this.layout().root) + 1];
    if (next === undefined) return null;
    const top = this.layout().byNode.get(next);
    const id = top?.chain ? top.chain[top.chain.length - 1] : next;
    return canOpen(nodes, this.files, id) ? id : null;
  },

  open(block) {
    const id = this.target(block);
    if (id !== null) this.go(id);
  },

  /**
   * What selecting this block really changes. The card, the menu and toggle()
   * all ask here, so what is said is what happens.
   * @returns {{ ids: number[], on: boolean, what: string }|null} null when nothing can be chosen
   */
  aim(block) {
    const { selection, tree, format, human, store: { state: { nodes } } } = this.ctx;
    if (block.type === "rest") return null;
    const chosen = tree.selectedAncestor(block.node);
    const id = chosen !== null ? chosen : selection.resolve(block.node).id;
    if (id !== null) {
      const itself = (block.type === "child" || block.type === "frame") && id === block.node;
      return { ids: [id], on: chosen === null, what: itself ? "it" : `all of ${id ? tree.nameOf(id) : this.rootName()}, ${human(tree.sizeOf(id))}` };
    }
    if (block.type !== "child" && block.type !== "frame") return null;
    const inside = this.cachesIn(block.node).filter(selection.canSelect);
    if (!inside.length) return null;
    const held = inside.filter(selection.has);
    const ids = held.length ? held : inside;
    return { ids, on: !held.length, what: `the ${ids.length > 1 ? format.plural(ids.length, "cache") : "cache"} inside, ${human(ids.reduce((sum, at) => sum + nodes[at].s, 0))}` };
  },

  toggle(block) {
    const { selection } = this.ctx;
    if (block.type === "rest") return;
    const aim = this.aim(block);
    if (!aim) { this.say(selection.blockedReason(block.node)); return; }
    selection.setMany(aim.ids, aim.on);
    const what = aim.what === "it" ? this.textOf(block).name : aim.what.replace(/ inside,/, ` in ${this.textOf(block).name},`);
    this.say(`${what[0].toUpperCase()}${what.slice(1)} ${aim.on ? "selected" : "not selected"}`);
  },

  isChosen(block) {
    const { tree, selection } = this.ctx;
    return tree.selectedAncestor(block.node) !== null || (block.type !== "file" && selection.ids().some((id) => tree.covers(block.node, id)));
  },

  /** Pinch: one step in or out per gesture. */
  wheel(e) {
    e.preventDefault();
    if (!e.ctrlKey) return;
    const now = performance.now();
    const { pinch } = this;
    if (now - pinch.at > 220) { pinch.sum = 0; pinch.until = 0; }
    pinch.at = now;
    if (now < pinch.until) return;
    pinch.sum += e.deltaY;
    if (Math.abs(pinch.sum) < 24) return;
    const block = pinch.sum < 0 ? this.hit(e) : null;
    if (pinch.sum > 0) this.up();
    else if (block) this.open(block);
    pinch.sum = 0;
    pinch.until = now + 420;
  },

  pathOf(block) {
    const { tree } = this.ctx;
    const folder = tree.pathOf(block.node);
    if (block.type !== "file") return folder;
    const separator = folder.includes("\\") ? "\\" : "/";
    return `${folder.replace(/[\\/]+$/, "")}${separator}${block.file.n}`;
  },

  openMenu(e, block = this.hit(e)) {
    e.preventDefault();
    this.hideTip();
    if (!block || block.type === "rest") return;
    const { ctx } = this;
    const { selection, store: { state: { nodes, findingByNode } } } = ctx;
    const inside = block.type === "file" ? null : block.type === "frame" ? this.target(block) : block.node;
    const extra = [];
    // These carry node ids, which are only good for the scan they came from.
    const { payload } = this;
    const same = (act) => () => { if (payload === ctx.store.state.payload) act(); };
    if (inside !== null && inside !== this.current && canOpen(nodes, this.files, inside)) extra.push({ label: "Zoom in", icon: "expand", onSelect: same(() => this.go(inside)) });
    const chosen = ctx.tree.selectedAncestor(block.node);
    if (chosen !== null) extra.push({ label: "Deselect", icon: "close", onSelect: same(() => selection.remove(chosen)) });
    else if (selection.canSelect(block.node)) extra.push({ label: "Select for cleaning", icon: "check-circle", onSelect: same(() => selection.add(block.node)) });
    // With no title bars, this is how the pointer reaches the folder around a tile.
    const { top } = block;
    if (top !== block) {
      const folder = top.chain ? top.chain[top.chain.length - 1] : top.node;
      const name = ctx.tree.nameOf(folder);
      const aim = ctx.tree.claimedAncestor(top.node) === null && this.aim(top);
      if (aim && aim.what !== "it") extra.push({ label: `${aim.on ? "Select" : "Deselect"} ${aim.what.replace(" inside,", ` in ${name},`)}`, icon: aim.on ? "check-circle" : "close", onSelect: same(() => this.toggle(top)) });
      const path = ctx.tree.pathOf(folder);
      extra.push({ label: `Show ${name} in ${ctx.fileManager()}`, icon: "reveal", onSelect: () => ctx.reveal(path) });
    }
    const at = e.clientX || e.clientY ? e : this.anchorFor(block);
    const isFile = block.type === "file";
    this.menu = ctx.contextMenu(at, { path: this.pathOf(block), isFolder: !isFile, ruleId: isFile ? null : nodes[block.node].r, label: findingByNode.get(block.node)?.label || "" }, extra);
  },

  anchorFor(block) {
    const box = this.stage.getBoundingClientRect();
    return { clientX: box.left + block.x + Math.min(24, block.w / 2), clientY: box.top + block.y + Math.min(24, block.h / 2), preventDefault() {} };
  },

  // ---- tooltip ------------------------------------------------------------------------

  setHover(block) {
    if (block === this.hover) return;
    this.hover = block;
    const id = block ? this.target(block) : null;
    this.stage.classList.toggle("can-open", id !== null && id !== this.current);
    if (!block) this.hideTip();
    this.paintOver(false);
  },

  hint(e, title, text) {
    this.hideTip();
    this.tipName.textContent = title;
    for (const el of [this.tipSize, this.tipPath, this.tipDate, this.tipNote, this.tipHint]) el.textContent = "";
    this.tipMeta.textContent = text;
    this.tipBox = null;
    this.tipFor = this.hint;
    this.placeTip(this.hint, e);
    this.say(`${title}. ${text}`);
  },

  hideTip() { this.tip.classList.remove("is-open"); this.tipFor = null; },

  refreshTip() { if (this.tipFor?.type) this.describe(this.tipFor); },

  /** Known caches inside a folder. Remembered: finding them walks every cache of the scan. */
  cachesIn(node) {
    if (!this.held.has(node)) this.held.set(node, [...cachesInside(this.ctx.store.state.nodes, this.claimed, new Set([node]))]);
    return this.held.get(node);
  },

  /** Bytes of known caches in a plain folder, or in the small folders one tile stands for. */
  knownIn(block) {
    const { nodes } = this.ctx.store.state;
    let bytes = 0;
    for (const id of block.type === "rest" ? block.ids : [block.node]) {
      const share = this.shares.get(id);
      if (this.ctx.tree.isGone(id)) continue;
      bytes += nodes[id].r ? nodes[id].s : share ? share.low + share.medium + share.high : 0;
    }
    return bytes;
  },

  /** What the card and the screen reader say about a block. */
  facts(block) {
    const { tree, store, selection, groups, format, human } = this.ctx;
    const { nodes, findingByNode, platform } = store.state;
    const node = nodes[block.node];
    const folder = block.type === "child" || block.type === "frame";
    const gone = tree.isGone(block.node);
    const percent = (block.value / Math.max(1, tree.sizeOf(this.current))) * 100;
    const nameOf = (id) => (id ? tree.nameOf(id) : this.rootName());
    const above = tree.ancestry(block.node).slice(0, folder && block.node ? -1 : undefined).map(nameOf);
    const out = {
      name: this.textOf(block).name,
      size: human(block.value),
      share: `${percent < 1 ? "Under 1" : Math.round(percent)}% of ${nameOf(this.current)}`,
      count: block.type === "own" ? (block.count ? `${format.plural(block.count, "small folder")} and loose files` : "Loose files")
        : block.type === "rest" ? "Too small to draw one by one" : folder ? format.plural(node.f, "file") : "",
      changed: block.type === "file" ? `Changed ${this.ago(block.file.m)}` : folder && node.m ? `Changed ${this.ago(node.m)}` : "",
      // Straight in the scanned folder, the line above has already said so.
      where: above.length < 2 ? "" : (above.length > 5 ? [above[0], "…", ...above.slice(-3)] : above).join(" › "),
      claimed: gone ? null : tree.claimedAncestor(block.node),
      note: "",
      actions: [],
    };
    const opens = this.target(block);
    if (opens !== null && opens !== this.current) out.actions.push(`${this.cursor ? "Return" : "Click"} opens ${nameOf(opens)}.`);
    const verb = this.cursor ? "Space" : platform === "macos" ? "⌘-click" : "Ctrl-click";
    const aim = this.aim(block);
    if (out.claimed !== null) {
      const { r, t, g } = nodes[out.claimed];
      const finding = findingByNode.get(out.claimed);
      out.regen = finding?.regen || g || "";
      out.tier = t;
      out.rule = groups.ruleTitle(r, finding?.label || "");
      const back = groups.howBack(out.regen, t);
      out.note = `${back.lead}${back.text}`;
      const blocked = selection.blockedReason(out.claimed);
      if (blocked) out.actions.push(blocked);
    } else if (gone) {
      out.note = "Already cleaned. The next scan takes it off this map.";
    } else if (block.type === "rest") {
      const bytes = this.knownIn(block);
      if (bytes) out.note = `${human(bytes)} of this is known caches. Open the folder to choose them.`;
    } else {
      const bytes = folder ? this.knownIn(block) : 0;
      out.note = bytes ? `${human(bytes)} of this is known caches.${aim ? "" : " View only."}` : `Not a known cache.${aim ? "" : " View only."}`;
    }
    if (aim) out.actions.push(`${verb} ${aim.on ? "selects" : "deselects"} ${aim.what}.`);
    return out;
  },

  describe(block) {
    const { ui } = this.ctx;
    const facts = this.facts(block);
    this.tipFor = block;
    this.tipName.textContent = facts.name;
    this.tipSize.textContent = facts.size;
    this.tipMeta.textContent = [facts.share, facts.count].filter(Boolean).join(" · ");
    this.tipPath.textContent = facts.where;
    this.tipDate.textContent = facts.changed;
    ui.fill(this.tipNote,
      facts.claimed !== null && ui.h("div", { class: "map-tip-rule" }, ui.tierBadge(facts.tier, facts.regen), ui.h("span", null, facts.rule)),
      facts.note && ui.h("div", null, facts.note));
    ui.fill(this.tipHint, facts.actions.map((action) => ui.h("div", null, action)));
    this.tipBox = null;
  },

  ago(mtime) {
    const age = this.ctx.format.age(mtime);
    return !age ? "at an unknown time" : age === "today" ? "today" : `${age} ago`;
  },

  /** Beside the pointer, or beside the block for the keyboard. Kept inside the window. */
  placeTip(block, e = null) {
    if (this.tipFor !== block) this.describe(block);
    const { tip } = this;
    if (!this.tipBox) this.tipBox = { w: tip.offsetWidth, h: tip.offsetHeight };
    const { w, h } = this.tipBox;
    const stage = this.stage.getBoundingClientRect();
    const page = this.map.parentElement.getBoundingClientRect();
    let x;
    let y;
    if (e) {
      const px = e.clientX - page.left;
      const py = e.clientY - page.top;
      const below = py + 18 + Math.max(h, TIP_ROOM) <= page.height - 10;
      x = Math.max(8, px + 16 + w <= page.width - 10 ? px + 16 : px - w - 12);
      // Clamping moves the card up or down only, so it stays clear of the pointer.
      y = Math.max(8, Math.min(page.height - h - 8, below ? py + 18 : py - h - 12));
    } else {
      ({ x, y } = cardBeside({ x: stage.left - page.left + block.x, y: stage.top - page.top + block.y, w: block.w, h: block.h }, { w, h }, { w: page.width, h: page.height }));
    }
    tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    tip.classList.add("is-open");
  },

  // ---- keyboard -----------------------------------------------------------------------

  tops() { return this.layout().blocks.filter((b) => b.depth === 1); },

  moveCursor(block) {
    if (!block) return;
    this.cursor = block;
    this.hover = null;
    this.placeTip(block);
    this.read(block);
    this.paintOver();
  },

  say(text) { this.readout.textContent = text; },

  read(block) { this.say(this.spoken(block)); },

  spoken(block) {
    const { groups } = this.ctx;
    const facts = this.facts(block);
    const known = facts.claimed !== null && block.type !== "rest";
    return [
      facts.name, block.type === "file" ? "file" : block.type === "rest" ? "" : "folder", facts.size, facts.share, facts.where && `in ${facts.where.replace("… › ", "").replace(/ › /g, ", ")}`, facts.count, facts.changed,
      known && facts.rule, known && groups.tierInfo(facts.tier, facts.regen).label, this.isChosen(block) && block.type !== "rest" && "selected",
      facts.note, ...facts.actions,
    ].filter(Boolean).map((part) => part.replace(/\.$/, "")).join(", ");
  },

  key(event) {
    if (!this.payload?.nodes.length || (!this.scene && !this.motion)) return false;
    const { key } = event;
    if (key === "Escape") {
      if (this.drag) { this.endDrag(); return true; }
      if (this.pinned) { this.pinned = null; this.buildLegend(); this.paintOver(); return true; }
      if (this.isPerspective()) { this.perspective(false); return true; }
      return false;
    }
    this.wake();
    const command = event.metaKey || event.ctrlKey;
    if (command && key === "ArrowUp") { this.up(); return true; }
    if (command && key === "[") { this.travel(this.past, this.future); return true; }
    if (command && key === "]") { this.travel(this.future, this.past); return true; }
    if (command || event.altKey) return false;
    if (key === "f" || key === "F") { this.perspective(!this.isPerspective()); return true; }
    // Buttons and the segmented control keep their own keys.
    if (event.target instanceof Element && event.target !== this.stage && event.target.closest("button, input, [role=radiogroup]")) return false;
    if (key === "Backspace") { this.up(); return true; }
    if (ARROWS[key]) {
      this.stage.focus({ preventScroll: true });
      this.settle();
      this.moveCursor(neighbour(this.tops(), this.cursor, ARROWS[key]));
      return true;
    }
    if (!this.cursor) return false;
    if (key === "Enter") { this.open(this.cursor); return true; }
    if (key === " ") { this.toggle(this.cursor); return true; }
    if (key === "ContextMenu" || (event.shiftKey && key === "F10")) { this.openMenu({ preventDefault() {}, clientX: 0, clientY: 0 }, this.cursor); return true; }
    return false;
  },
};
