// First run welcome, choice of folder, and the folder access step.
//
// Reading a protected folder is what makes macOS show its dialog, so
// request_access is only ever called from a control the person just used.
import { logo } from "../core/brand.js";
import { errorText } from "../core/ipc.js";

const WIDTH = 540;
// What the person already chose to go without, so the same question is not
// asked before every scan. Kept for this session only.
let accepted = "";

const signature = (gates) => gates.filter((gate) => gate.state !== "granted").map((gate) => `${gate.id}:${gate.state}`).sort().join("|");

async function readAccess(ctx, root) {
  const [gates, fullDisk] = await Promise.all([ctx.call("access_status", { root: root || null }), ctx.call("full_disk_status")]);
  return { gates, fullDisk };
}

/** Only after the steps were walked, so a run that stopped part way explains itself next time. */
async function markSeen(ctx) {
  try {
    await ctx.call("set_seen_onboarding", { seen: true });
    await ctx.config.refresh();
  } catch (error) {
    console.error(error);
  }
}

/** Sheet whose content is swapped step by step. */
function stage(ctx, { label, onClose }) {
  const { ui } = ctx;
  const { h } = ui;
  const host = h("div", { class: "onboarding" });
  const box = ui.sheet({ content: host, label, width: WIDTH, class: "onboarding-sheet", onClose });
  return {
    box,
    /** animate: false when the same step is redrawn after a change. */
    show({ heading, body, back, actions, animate = true }) {
      const title = h("h2", { class: "onboarding-title", tabindex: "-1" }, heading.title);
      ui.fill(host, h("div", { class: animate ? "onboarding-step" : "" }, h("header", { class: "onboarding-head" }, heading.mark, title, heading.text && h("p", null, heading.text)), body));
      ui.fill(box.footer, back && ui.button({ label: "Back", variant: "plain", class: "onboarding-back", onClick: back }), actions);
      box.footer.hidden = !(back || actions);
      if (animate) title.focus({ preventScroll: true });
    },
  };
}

/**
 * The access step. Calls onDone when the person goes on; in review, with the final folder states.
 */
function accessStep(ctx, view, { root, name, initial, mode = "whole", review = false, back, onDone }) {
  const { ui, icon, call } = ctx;
  const { h } = ui;
  let { gates, fullDisk } = initial;
  let waiting = null; // id of the folder macOS is asking about
  let problem = "";
  let open = true;
  let keep = null; // aria-label of the control to give the keyboard back to

  const settings = (pane) => call("open_privacy_settings", { pane }).catch((error) => {
    problem = `Could not open System Settings: ${errorText(error)}`;
    draw();
  });

  async function setGate(gate, allow) {
    waiting = gate.id;
    problem = "";
    draw();
    try {
      const updated = await call(allow ? "request_access" : "revoke_access", { id: gate.id });
      gates = gates.map((each) => (each.id === updated.id ? updated : each));
    } catch (error) {
      console.error(error);
      problem = `${gate.label}: ${errorText(error)}`;
    }
    waiting = null;
    if (open) draw();
    return !problem;
  }

  // One at a time, in a fixed order, so the dialogs do not arrive all at once.
  async function allowAll() {
    for (const gate of gates.filter((each) => each.state === "unknown")) {
      if (!open) return;
      if (!(await setGate(gate, true))) return;
    }
    if (open) finish();
  }

  function finish() {
    accepted = signature(gates);
    stop();
    onDone();
  }

  function row({ symbol, title, detail, tip, control }) {
    return h("div", { class: "onboarding-row", dataset: tip ? { tip } : {} }, h("span", { class: "onboarding-row-icon" }, icon(symbol, 20)),
      h("div", { class: "onboarding-row-text" }, h("strong", null, title), h("span", null, detail)), control);
  }

  const DETAIL = { granted: "Allowed", unknown: "macOS will ask you", denied: "Denied. macOS will not ask again." };
  function gateRow(gate) {
    let control;
    if (waiting === gate.id) control = ui.spinner(16);
    // A denied folder never prompts again, so a switch would do nothing.
    else if (gate.state === "denied") control = ui.button({ label: "Open Settings", size: "sm", disabled: Boolean(waiting), onClick: () => settings("files") });
    else control = ui.toggle({ checked: gate.state === "granted", disabled: Boolean(waiting), label: `Allow access to ${gate.label}`, onChange: (on) => { setGate(gate, on); } });
    return row({ symbol: "folder", title: gate.label, tip: gate.path, detail: waiting === gate.id ? "Waiting for macOS" : DETAIL[gate.state] || gate.state, control });
  }

  function draw(animate = false) {
    // Redrawing replaces the switch that was just used; keep the keyboard there.
    if (view.box.body.contains(document.activeElement)) keep = document.activeElement.getAttribute("aria-label") || keep;
    const unknown = gates.filter((gate) => gate.state === "unknown");
    const none = gates.length === 0;
    const heading = {
      title: review ? "Folder access" : none ? "No permission needed" : "Choose what to include",
      text: none ? `${name} has none of the folders macOS protects.` : `macOS protects these folders. ${mode === "all" ? "This scan also reads file contents to find copies, all on this Mac." : "CacheReaper only reads what is in them."}${review ? "" : " You can change this later."}`,
    };
    const body = [
      gates.length > 0 && h("div", { class: "onboarding-rows" }, gates.map(gateRow)),
      h("div", { class: "onboarding-rows" }, row({
        symbol: "lock", title: "Full Disk Access",
        detail: fullDisk === "granted" ? "On" : "Optional. For Safari, Mail and similar folders.",
        control: ui.button({ label: "Open Settings", size: "sm", disabled: Boolean(waiting), onClick: () => settings("full-disk") }),
      })),
      problem && ui.notice({ tone: "error", text: problem }),
    ];
    const busy = Boolean(waiting);
    const actions = review ? ui.button({ label: "Done", variant: "primary", disabled: busy, onClick: () => { stop(); onDone(gates); } })
      : unknown.length ? [
        ui.button({ label: "Scan without them", disabled: busy, onClick: finish }),
        ui.button({ label: unknown.length === 1 ? `Allow ${unknown[0].label} and scan` : "Allow all and scan", variant: "brand", disabled: busy, onClick: allowAll }),
      ] : ui.button({ label: "Scan now", variant: "brand", disabled: busy, onClick: finish });
    view.show({ heading, body, actions, animate, back: back && !busy ? () => { stop(); back(); } : null });
    if (animate) return;
    const again = keep && [...view.box.body.querySelectorAll("button[aria-label]:not(:disabled)")].find((el) => el.getAttribute("aria-label") === keep);
    if (again) { again.focus({ preventScroll: true }); keep = null; }
    else if (!waiting || !view.box.el.contains(document.activeElement)) view.box.el.focus({ preventScroll: true });
  }

  // Back from System Settings: read the state again. This never shows a dialog.
  async function refresh() {
    if (waiting) return;
    try {
      const next = await readAccess(ctx, root);
      if (!open || waiting) return;
      if (signature(next.gates) === signature(gates) && next.fullDisk === fullDisk) return;
      ({ gates, fullDisk } = next);
      problem = "";
      draw();
    } catch (error) {
      console.error(error);
    }
  }
  function stop() {
    open = false;
    window.removeEventListener("focus", refresh);
  }
  window.addEventListener("focus", refresh);
  view.box.closed.then(stop);
  draw(true);
}

/** First run welcome, or with { review: true } the access screen opened from Settings. */
export async function openOnboarding(ctx, { firstRun = false, review = false } = {}) {
  const { ui, scan, store, icon, call } = ctx;
  const { h } = ui;

  if (review || !firstRun) {
    const root = store.state.rootPath || null;
    let initial;
    try {
      initial = await readAccess(ctx, root);
    } catch (error) {
      ui.toast(`Could not read folder access: ${errorText(error)}`, { tone: "error" });
      return;
    }
    const view = stage(ctx, { label: "Folder access" });
    accessStep(ctx, view, { root, name: root ? ctx.format.baseName(root) || root : "Your home folder", initial, review: true, onDone: (gates) => {
      view.box.close();
      const before = new Set(initial.gates.filter((gate) => gate.state === "granted").map((gate) => gate.id));
      const added = gates.filter((gate) => gate.state === "granted" && !before.has(gate.id));
      if (added.length && store.state.payload && !store.state.scanning) {
        ui.toast(`Scan again to include ${added.map((gate) => gate.label).join(" and ")}.`, { action: { label: "Scan again", onSelect: () => scan.rescan() }, duration: 8000 });
      }
    } });
    return;
  }

  const mac = store.state.platform === "macos";
  const view = stage(ctx, { label: "Welcome to CacheReaper" });
  const point = (symbol, title, text, extra) => h("li", null, h("span", { class: "onboarding-row-icon" }, icon(symbol, 22)), h("div", null, h("strong", null, title), h("p", null, text), extra));

  const welcome = () => view.show({
    heading: { mark: h("div", { class: "onboarding-mark" }, logo({ size: 64 }).el), title: ["Your disk is full of ", h("em", null, "ghosts"), "."], text: "Old caches and leftovers from your apps. See where they are, and clear the ones you do not need." },
    body: h("ul", { class: "onboarding-points" },
      point("map", "See where the space went", "Every folder on one map, sized by what it uses."),
      point("shield", "Know what is safe", "Each item says how you get it back, or that you cannot.", h("div", { class: "onboarding-tiers" }, ["low", "medium", "high"].map(ui.tierBadge))),
      point("lock", "Stay in control", "Scanning only reads. Nothing is deleted until you confirm.")),
    actions: [ui.button({ label: "Not now", onClick: () => view.box.close() }), ui.button({ label: "Continue", variant: "brand", onClick: scope })],
  });

  const choice = (symbol, title, detail, onClick) => h("button", { type: "button", class: "onboarding-row onboarding-choice", onclick: onClick },
    h("span", { class: "onboarding-row-icon" }, icon(symbol, 20)), h("span", { class: "onboarding-row-text" }, h("strong", null, title), h("span", null, detail)), icon("chevron-right", 12));

  function scope() {
    view.show({
      heading: { title: "What should it scan?", text: "Nothing is read until you choose." },
      body: h("div", { class: "onboarding-rows" },
        choice("home", "Home folder", "Best place to start. Most caches are here.", () => access(scan.SCOPES.home())),
        choice("disk", "Entire disk", "Shows everything. Outside your home folder is view only.", () => access(scan.SCOPES.disk())),
        choice("folder", "Choose folder…", "Look at one project or drive.", pick)),
      back: welcome,
    });
  }

  async function pick() {
    try {
      const path = await call("pick_folder");
      if (path) access(scan.SCOPES.folder(path));
    } catch (error) {
      ui.toast(`Could not open that folder: ${errorText(error)}`, { tone: "error" });
    }
  }

  async function access(target) {
    const go = () => {
      view.box.close();
      markSeen(ctx);
      scan.start({ scope: target, mode: "whole", skipAccess: true });
    };
    if (!mac) { go(); return; }
    let initial;
    try {
      initial = await readAccess(ctx, target.root);
    } catch (error) {
      // The scan is what was asked for. Do not hold it back over this screen.
      console.error(error);
      go();
      return;
    }
    if (!view.box.el.isConnected) return;
    accessStep(ctx, view, { root: target.root, name: target.kind === "home" ? "Your home folder" : target.name, initial, back: scope, onDone: go });
  }

  welcome();
}

/**
 * Runs before every scan the person asks for. Show the folder access step when
 * macOS still has something to ask, then resolve true to go on or false to stop.
 * @param {object} ctx
 * @param {{ scope: object, mode: string }} request
 */
export async function ensureAccess(ctx, { scope, mode }) {
  const { store } = ctx;
  if (store.state.platform !== "macos") return true;
  const root = scope.root || scope.path || null;
  const firstRun = store.state.config ? !store.state.config.seen_onboarding : false;
  let initial;
  try {
    initial = await readAccess(ctx, root);
  } catch (error) {
    console.error(error); // never hold a scan back over this screen
    return true;
  }
  const missing = signature(initial.gates);
  if (!firstRun && (!missing || missing === accepted)) return true;
  return new Promise((resolve) => {
    const view = stage(ctx, { label: "Folder access", onClose: () => resolve(false) });
    accessStep(ctx, view, {
      root, name: scope.kind === "home" ? "Your home folder" : scope.name, initial, mode,
      onDone: () => {
        resolve(true); // first, so closing the sheet does not cancel the scan
        view.box.close();
        if (firstRun) markSeen(ctx);
      },
    });
  });
}
