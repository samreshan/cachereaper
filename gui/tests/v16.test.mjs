import fs from "node:fs";
import { filterSortFindings, visibleBatch } from "../dist/findings.js";
import { diagnostics, healthWarnings, redactPath } from "../dist/health.js";
import { receiptPresentation, signedBytes } from "../dist/receipts.js";
import { cancelViewState, isCurrentScanEvent } from "../dist/lifecycle.js";
import { exclusionSections, referenceRootFor } from "../dist/profiles.js";
import { human } from "../dist/treemap.js";
import {
  advancedMetrics,
  analysisMetrics,
  formatDuration,
  MODE_DETAILS,
  normalizeMode,
  offloadSummary,
  ownershipStateLabel,
  visibleFileRows,
} from "../dist/insights.js";
import { expiryPresentation } from "../dist/quarantine.js";
import { clauseLabel, planSummary, sortedInsights, targetBytes } from "../dist/planner.js";

let checks = 0;
let failures = 0;
// Straight to stderr: console.error is watched further down.
function ok(value, label) { checks += 1; if (!value) { failures += 1; process.stderr.write(`  FAIL  ${label}\n`); } }

const findings = Array.from({ length: 300 }, (_, node_id) => ({
  node_id, path: `/root/${node_id % 2 ? "Cache" : "build"}/${node_id}`,
  rule_id: node_id % 2 ? "npm-cache" : "rust-target", label: node_id % 2 ? "NPM content" : "Rust output",
  tier: node_id % 3 === 0 ? "medium" : "low", reclaimable_size: node_id % 4, mtime: node_id,
}));
const searched = filterSortFindings(findings, { query: "NPM", tiers: ["low", "medium"], sort: "size" });
ok(searched.length === 150, "searches label case-insensitively");
ok(searched.every((row, index, rows) => index === 0 || rows[index - 1].reclaimable_size >= row.reclaimable_size), "size descending by default");
const tied = filterSortFindings(findings.slice(0, 8), { sort: "size" }).filter((row) => row.reclaimable_size === 3);
ok(tied[0].node_id < tied[1].node_id, "node id breaks equal-sort ties stably");
ok(visibleBatch(findings).length === 250 && visibleBatch(findings, 2).length === 300, "batches 250 rows");

ok(redactPath("/Users/sam/cache", "/Users/sam") === "~/cache", "redacts home path");
const report = diagnostics({ root_path: "/Users/sam", stats: { unreadable_paths: ["/Users/sam/private"], files: 2 } }, { home: "/Users/sam" });
ok(report.includes("Boundary: ~/private") && !report.includes("/Users/sam/private"), "diagnostics redact boundaries");
ok(healthWarnings({ reclaimable_bytes: 200, allocated_reference_bytes: 100, volume_capacity: 150 }).length === 2, "impossible accounting is explicit");

ok(signedBytes(-1024, human) === "−1.0K", "negative disk delta stays signed");
const receipt = receiptPresentation({ started_at: 1, legacy: true, complete: false, estimated_bytes: 10, items: [{ status: "removed" }] }, human);
ok(receipt.status === "Legacy receipt" && receipt.counts.includes("1 removed"), "legacy receipt presentation");
ok(isCurrentScanEvent("new", { scan_id: "new" }) && !isCurrentScanEvent("new", { scan_id: "old" }), "rejects stale progress events");
ok(cancelViewState(true).disabled && cancelViewState(true).label === "Stopping…", "cancel enters stopping state");
const sections = exclusionSections({ global_excluded_rules: ["known", "future"], profiles: [] }, new Set(["known"]));
ok(sections[0].rules[0].available && !sections[0].rules[1].available, "unknown saved rules remain visible as unavailable");
ok(referenceRootFor("/Archive/Masters/photo.raw", ["/Archive/Masters"]) === "/Archive/Masters", "reference roots cover descendants");
ok(referenceRootFor("/Archive", ["/Archive/Masters"]) === "/Archive/Masters", "reference roots protect ancestor deletion too");
ok(referenceRootFor("/Archive/Masters-old/photo.raw", ["/Archive/Masters"]) === null, "reference roots do not cover sibling prefixes");
ok(referenceRootFor("C:\\Archive\\photo.raw", ["C:\\Archive"]) === "C:\\Archive", "reference root display policy handles Windows separators");

ok(normalizeMode("all") === "all" && normalizeMode("invented") === "cache", "scan modes reject unknown values safely");
ok(MODE_DETAILS.whole.summary.includes("not read"), "whole-disk privacy promise is explicit");
const metrics = analysisMetrics({
  inventory_files: 4,
  categories: [{ category: "Images" }],
  duplicate_reclaimable_bytes: 10,
  content_analysis_complete: true,
  duplicate_groups: [{ files: [{}, {}] }],
});
ok(metrics.inventoryFiles === 4 && metrics.duplicateGroups === 1 && metrics.duplicateFiles === 2 && metrics.complete, "analysis metrics are derived without DOM state");
ok(visibleFileRows([1, 2, 3], 2).join("") === "12", "insight result lists stay bounded");
const advanced = advancedMetrics({
  media: { groups: [{ files: [{}, {}] }] },
  intelligence: {
    ownership: [{ state: "possible-leftover" }, { state: "installed-match" }],
    projects: [{ root: "/project" }],
    forecast: { anomalies: [{ label: "Video" }] },
  },
});
ok(advanced.similarGroups === 1 && advanced.similarFiles === 2 && advanced.possibleLeftovers === 1 && advanced.projects === 1 && advanced.anomalies === 1, "advanced insight metrics are defensive and deterministic");
ok(formatDuration(59) === "59 sec" && formatDuration(120) === "2 min" && formatDuration(5400) === "1.5 hr", "regeneration duration stays compact");
ok(ownershipStateLabel("possible-leftover") === "Possible leftover" && ownershipStateLabel("unknown") === "Unresolved", "ownership labels preserve uncertainty");
ok(offloadSummary({ compiled: false }).includes("Nothing can leave") && offloadSummary({ compiled: true, configured_providers: [] }).includes("no provider"), "offload status explains the fail-closed state");

const quarantined = { id: "q1", state: "quarantined", quarantined_at: 1_000, peer_paths: ["/copy"] };
ok(!expiryPresentation(quarantined, null, 999_999).eligible, "disabled retention never exposes expiry");
ok(!expiryPresentation(quarantined, 30, 1_000 + 29 * 86_400_000).eligible, "retention deadline is enforced in presentation");
const expiry = expiryPresentation(quarantined, 30, 1_000 + 30 * 86_400_000);
ok(expiry.eligible && expiry.phrase === "expire q1", "eligible expiry carries the exact confirmation phrase");
ok(!expiryPresentation({ ...quarantined, peer_paths: [] }, 30, Number.MAX_SAFE_INTEGER).eligible, "legacy records never expose expiry");

ok(targetBytes("2.5", "GB") === 2.5 * 2 ** 30 && targetBytes("nope", "GB") === 0, "planner targets validate and convert exact units");
ok(clauseLabel({ field: "size", operator: "greater-than", value: { value: 100 } }) === "size > 100", "typed filter clauses have a readable projection");
ok(planSummary({ target_met: true, actions: [{}], estimated_reclaimable_bytes: 10, immediate_reclaimable_bytes: 5 }, human).includes("Target met · 1 action"), "cleanup plan summary distinguishes potential and immediate space");
ok(sortedInsights([{ id: "a", estimated_reclaimable_bytes: 1 }, { id: "b", estimated_reclaimable_bytes: 2 }])[0].id === "b", "query evidence sorts deterministically by value");

// ---------------------------------------------------------------------------
// The rest drives the real 3.0 app. In 2.1 these were checks that an element id
// or a string existed; each one below names the 2.1 ids it replaces and asserts
// what they were for. The page is a small DOM, the backend is core/stub.js seen
// through window.__TAURI__, and every command is recorded.
// ---------------------------------------------------------------------------

const dist = new URL("../dist/", import.meta.url);
const read = (path, base = dist) => fs.readFileSync(new URL(path, base), "utf8");
const html = read("index.html");

// ---- a small DOM ----------------------------------------------------------

class Node {
  constructor() { this.childNodes = []; this.parentNode = null; }
  get parentElement() { return this.parentNode; }
  get isConnected() { let node = this; while (node.parentNode) node = node.parentNode; return node === document.documentElement; }
  get nextSibling() { const all = this.parentNode?.childNodes || []; return all[all.indexOf(this) + 1] || null; }
  get previousSibling() { const all = this.parentNode?.childNodes || []; return all[all.indexOf(this) - 1] || null; }
  remove() { if (this.parentNode) { this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; } }
  contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
}
class Text extends Node {
  constructor(text) { super(); this.data = String(text); }
  get textContent() { return this.data; }
}
class Element extends Node {
  constructor(tag) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), attrs: new Map(), dataset: {}, handlers: new Map(), classes: new Set(), value: "", checked: false, hidden: false, disabled: false, tabIndex: 0, scrollTop: 0, scrollWidth: 0 });
    this.style = { setProperty() {} };
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)), remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name), toggle: (name, on = !this.classes.has(name)) => { this.classes[on ? "add" : "delete"](name); return on; },
    };
  }
  // One generous size, so lists believe every row is on screen.
  get clientWidth() { return 1200; }
  get clientHeight() { return 1e6; }
  get offsetWidth() { return 100; }
  get offsetHeight() { return 20; }
  get offsetLeft() { return 0; }
  get offsetParent() { return this.parentNode; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }; }
  get className() { return [...this.classes].join(" "); }
  set className(value) { this.classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach((name) => this.classes.add(name)); }
  get children() { return this.childNodes.filter((node) => node instanceof Element); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get textContent() { return this.childNodes.map((node) => node.textContent).join(""); }
  set textContent(value) { for (const node of [...this.childNodes]) node.remove(); if (value !== "") this.append(String(value)); }
  append(...nodes) { for (const node of nodes) this.insertBefore(node instanceof Node ? node : new Text(node), null); }
  appendChild(node) { return this.insertBefore(node, null); }
  prepend(...nodes) { const first = this.firstChild; for (const node of nodes) this.insertBefore(node instanceof Node ? node : new Text(node), first); }
  insertBefore(node, before) { node.remove(); node.parentNode = this; this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node); return node; }
  replaceWith(node) { const parent = this.parentNode; parent.insertBefore(node, this); this.remove(); }
  setAttribute(name, value) {
    if (name === "class") this.className = value;
    else if (name.startsWith("data-")) this.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = String(value);
    this.attrs.set(name, String(value));
  }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); }
  addEventListener(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, new Set()); this.handlers.get(type).add(fn); }
  removeEventListener(type, fn) { this.handlers.get(type)?.delete(fn); }
  fire(type, more = {}) {
    let stopped = false;
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...more };
    for (let node = this; node && !stopped; node = node.parentNode) {
      event.currentTarget = node;
      for (const fn of [...(node.handlers.get(type) || [])]) fn(event);
    }
    return event;
  }
  click() { if (!this.disabled) this.fire("click"); }
  focus() { document.activeElement = this; }
  blur() {}
  select() {}
  scrollIntoView() {}
  setPointerCapture() {}
  getContext() { return new Proxy({}, { get: (own, key) => own[key] ?? (() => ({ width: 10, addColorStop() {} })) }); }
  matches(selector) { return selector.split(/,(?![^(]*\))/).some((each) => matches(this, each.trim())); }
  closest(selector) { for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node; return null; }
  querySelectorAll(selector) { return all(this).filter((node) => node.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
const all = (root) => root.children.flatMap((child) => [child, ...all(child)]);
function matches(el, selector) {
  const steps = selector.split(/\s+(?![^[]*\])/);
  const own = steps.pop();
  const tokens = own.match(/:not\([^)]*\)|:[\w-]+|\[[^\]]+\]|[.#]?[\w-]+/g) || [];
  const fits = tokens.every((token) => {
    if (token.startsWith(":not(")) return !el.matches(token.slice(5, -1));
    if (token === ":disabled") return el.disabled;
    if (token[0] === ":") return false;
    if (token[0] === ".") return el.classes.has(token.slice(1));
    if (token[0] === "#") return el.getAttribute("id") === token.slice(1);
    if (token[0] !== "[") return el.tagName === token.toUpperCase();
    const [, name, value] = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(token);
    const held = name === "disabled" ? (el.disabled ? "" : null) : name.startsWith("data-") ? el.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] ?? null : el.getAttribute(name);
    return value === undefined ? held !== null : held === value;
  });
  if (!fits || !steps.length) return fits;
  for (let node = el.parentNode; node; node = node.parentNode) if (matches(node, steps.join(" "))) return true;
  return false;
}

const target = () => { const el = new Element("window"); return { addEventListener: el.addEventListener.bind(el), removeEventListener: el.removeEventListener.bind(el), fire: el.fire.bind(el) }; };
const clipboard = [];
const stored = new Map();
const media = new Map(); // query -> its one answer, so a check can turn it on
const globals = {
  Node, Element,
  location: { search: "", protocol: "tauri:", hostname: "localhost" },
  navigator: { platform: "MacIntel", userAgent: "Mac", clipboard: { writeText: async (text) => { clipboard.push(text); } } },
  localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  requestAnimationFrame: (fn) => setTimeout(() => fn(performance.now()), 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  getComputedStyle: () => ({ overflowY: "auto", getPropertyValue: () => "#888888" }),
  ResizeObserver: class { observe() {} disconnect() {} },
  matchMedia: (query) => { if (!media.has(query)) media.set(query, { matches: false, addEventListener() {}, removeEventListener() {} }); return media.get(query); },
};
globals.document = Object.assign(target(), {
  documentElement: new Element("html"), body: new Element("body"), activeElement: null,
  createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag),
  getElementById: (id) => all(globals.document.documentElement).find((el) => el.getAttribute("id") === id) || null,
  querySelector: (selector) => globals.document.documentElement.querySelector(selector),
});
globals.window = Object.assign(target(), { innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1, matchMedia: globals.matchMedia, ResizeObserver: globals.ResizeObserver });
// Every pet is watched while it lives, so this set is the pets still running.
const petsAlive = new Set();
globals.window.IntersectionObserver = class { observe(el) { petsAlive.add(el); } unobserve(el) { petsAlive.delete(el); } disconnect() { petsAlive.clear(); } };
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
document.documentElement.append(document.body);
document.documentElement.setAttribute("data-platform", "macos");
// Only the elements index.html really has, so a missing one fails here too.
for (const [, id] of html.matchAll(/<[^>]*\sid="([^"]+)"/g)) { const el = new Element("div"); el.setAttribute("id", id); document.body.append(el); }

// ---- the packaged app never shows demo data --------------------------------

const lost = await import("../dist/core/ipc.js?without-backend");
ok(!lost.isDemo && await lost.call("config_get").then(() => false, (error) => /could not reach its scanner/.test(error.message)), "without its backend the packaged app reports an error, never demo files");

// ---- boot, with every command recorded ---------------------------------------

const { commands, on, emit } = await import("../dist/core/stub.js");
const calls = [];
const heard = []; // events in the order they were listened for
window.__TAURI__ = {
  core: { invoke: async (command, args) => { calls.push({ command, args }); if (!commands[command]) throw new Error(`Unknown command: ${command}`); return commands[command](args || {}); } },
  event: { listen: async (event, fn) => heard.push(event) && on(event, (payload) => fn({ payload })) },
};
const problems = [];
console.error = (...args) => problems.push(args.map(String).join(" "));
console.info = () => {};
const say = (text) => process.stderr.write(`${text}\n`);

const made = (command) => calls.filter((call) => call.command === command);
const lastCall = (command) => made(command).at(-1)?.args;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Counts its own turns, not the clock: a Mac that sleeps must not look like a slow app.
async function until(test, label, ms = 6000) {
  for (let turn = 0; ; turn += 1) {
    const value = test();
    if (value) return value;
    if (turn * 10 > ms) throw new Error(`timed out: ${label}`);
    await pause(10);
  }
}
// A test that never ends says nothing. This one ends in any case: a worker still runs when the main thread is stuck.
const { Worker } = await import("node:worker_threads");
new Worker(`let left = 180; setInterval(() => { left -= 1; if (left) return; require("node:fs").writeSync(2, "  FAIL  no result after 3 minutes\\n"); process.kill(process.pid, "SIGKILL"); }, 1000);`, { eval: true }).unref();
/** A group of checks. A step that cannot be reached fails by name and the rest still run. */
async function part(name, work) {
  try { await work(); } catch (error) { ok(false, `${name}: ${error.message}`); }
}
const seen = (el) => { for (let node = el; node; node = node.parentNode) if (node.hidden || node.classes?.has("is-closing")) return false; return true; };
const textOf = (el) => (el instanceof Text ? el.data : el.hidden || el.classes.has("is-closing") ? "" : el.childNodes.map(textOf).join(" ")).replace(/\s+/g, " ").trim();
const nameOf = (el) => el.getAttribute("aria-label") || textOf(el);
const buttons = (root) => all(root).filter((el) => el.tagName === "BUTTON" && seen(el));
const find = (root, name) => buttons(root).find((el) => (name instanceof RegExp ? name.test(nameOf(el)) || name.test(textOf(el)) : nameOf(el) === name || textOf(el) === name));
const button = (root, name) => { const el = find(root, name); if (!el) throw new Error(`no button ${name}`); return el; };
const type = (input, text) => { input.value = text; input.fire("input"); };

const { VIEW_IDS, TITLES } = await import("../dist/core/shell.js");
const { store } = await import("../dist/core/store.js");
const { selection } = await import("../dist/core/selection.js");
const { closeTop, h, hasOverlay } = await import("../dist/core/ui.js");
await import("../dist/app.js");
await until(() => store.state.config && made("update_check").length, "boot");

const byId = (id) => document.getElementById(id);
const overlay = () => byId("overlays").children.filter((el) => !el.classes.has("is-closing")).at(-1) || null;
const sheet = (label) => until(overlay, label);
// A sheet that is cleaning or testing stays open, and closeTop() still says it took the key.
const closeAll = () => {
  for (let open = -1; hasOverlay();) {
    const now = byId("overlays").children.filter((el) => !el.classes.has("is-closing")).length;
    if (now === open) throw new Error(`still open: ${textOf(overlay()).slice(0, 60)}`);
    open = now;
    closeTop();
  }
};
const go = (id) => { closeAll(); button(byId("sidebar"), new RegExp(`^${TITLES[id]}`)).click(); return byId(`view-${id}`); };
const idle = () => until(() => !store.state.scanning, "scan to finish");
const pick = async (name) => { button(byId("toolbar"), "Choose what to scan").click(); button(await sheet("scan menu"), name).click(); };
const DELETES = /\b(clean|delete|remove|trash|quarantine)\b/i;

// 2.1: #home #home-scan-home #home-choose-folder #profile-selector #scan-mode #home-scan-modes
await part("start screen", async () => {
  const view = byId("view-overview");
  ok(!made("scan_request").length, "opening the app scans nothing");
  ok(heard[0] === "waiting-to-close" && !heard.includes("scan-progress"), "a quit that has to wait is heard before the first scan");
  ok(byId("closing").getAttribute("role") === "status" && !textOf(byId("closing")), "and nothing is said until then");
  ok(petsAlive.size === 2 && view.querySelector(".reaper"), "he sleeps on the start screen, besides the logo");
  ok(find(view, "Scan home folder"), "the start screen offers the home folder");
  ok(/Scanning only reads. Nothing is deleted until you confirm/.test(textOf(view)), "the start screen says a scan is read-only");
  button(view, "Scan something else").click();
  const menu = await sheet("scan menu");
  ok(find(menu, /^Choose folder/) && find(menu, /^Entire disk/), "another folder or the disk can be chosen before the first scan");
  ok(store.state.config.profiles.length > 0 && store.state.config.profiles.every((profile) => find(menu, profile.name)), "saved profiles can be scanned from the menu");
  ok(find(menu, /^Known caches only/) && /Reads files/.test(textOf(button(menu, /^Compare file contents/))), "all three scan depths can be reached, and the deep one says it reads files");
  closeAll();
});

await part("folder access", async () => {
  button(byId("view-overview"), "Scan home folder").click();
  const access = await sheet("access step");
  ok(/macOS protects these folders/.test(textOf(access)) && !made("scan_request").length, "protected folders are explained before anything is read");
  ok(!made("request_access").length, "opening the access step never triggers a macOS dialog");
  button(access, "Scan without them").click();
  await until(() => store.state.payload, "first results");
  const { request } = lastCall("scan_request");
  ok(request.schema === 2 && request.mode === "whole" && request.root === null && request.profile_id === null, "the first scan is metadata only, of the home folder");
});

// 2.1: #cancel-scan
await part("cancelling", async () => {
  const before = store.state.payload;
  button(byId("toolbar"), "Rescan").click();
  await until(() => store.state.progress?.files, "progress");
  button(byId("toolbar"), "Stop scanning").click();
  ok(lastCall("cancel_scan")?.scanId === lastCall("scan_request").request.scan_id, "Stop cancels the scan that is running");
  ok(/Stopping/.test(textOf(byId("toolbar"))), "Stop shows that it is stopping");
  await idle();
  ok(store.state.payload === before, "a cancelled rescan keeps the earlier results");
});

// 2.1: #scan-health #copy-diagnostics #insights-wrap #insights-content, state.payload?.growth
await part("overview", async () => {
  const view = go("overview");
  const text = textOf(view);
  ok(store.state.payload.growth && /Since your last scan/.test(text) && /Storage by kind/.test(text), "growth since the last snapshot and storage by kind are shown");
  button(view, "Scan details").click();
  ok(/With shared copies/.test(textOf(view)) && /Logical size/.test(textOf(view)), "scan details keep the separate size counters");
  button(view, "Copy diagnostics").click();
  await until(() => clipboard.length, "diagnostics");
  ok(/diagnostics/.test(clipboard[0]) && !clipboard[0].includes(store.state.homePath), "copied diagnostics never contain the home path");
});

// 2.1: #change-notice #refresh-snapshot, listen("scan-root-changed")
await part("files changed", async () => {
  emit("scan-root-changed", { root: "/somewhere/else" });
  ok(!store.state.stale && !find(byId("toolbar"), /files changed/), "changes in another folder are ignored");
  emit("scan-root-changed", { root: store.state.rootPath });
  const scans = made("scan_request").length;
  ok(buttons(byId("toolbar")).filter((el) => /Rescan/.test(nameOf(el))).length === 1, "one button rescans, and it says that files changed");
  button(byId("toolbar"), /files changed/).click();
  await until(() => made("scan_request").length > scans, "rescan");
  await idle();
  ok(!store.state.stale && !find(byId("toolbar"), /files changed/), "the notice rescans and then goes away");
});

// 2.1: #view-mode #finding-search #finding-table
await part("sections", async () => {
  ok(VIEW_IDS.join() === "overview,map,apps,developer,system,folders,large,old,duplicates,leftovers,planner,history,settings", "every section is in the sidebar");
  for (const id of VIEW_IDS) {
    const view = go(id);
    ok(view && seen(view) && !/could not open/.test(textOf(view)), `${TITLES[id]} opens`);
  }
  const view = go("developer");
  const rows = () => view.querySelectorAll(".vrow");
  await until(() => rows().length, "findings");
  const total = rows().length;
  type(byId("toolbar").querySelector("[data-search]"), "node");
  ok(rows().length > 0 && rows().every((row) => !row.classes.has("cleanup-group") || /node|npm/i.test(textOf(row))) && rows().length !== total, "search narrows the findings list");
  type(byId("toolbar").querySelector("[data-search]"), "nothing-is-called-this");
  ok(!rows().length && /No matches/.test(textOf(view)), "a search without results says so");
  type(byId("toolbar").querySelector("[data-search]"), "");
});

await part("big folders", async () => {
  const view = go("folders");
  await until(() => view.querySelectorAll(".folders-item").length, "folders");
  ok(/In use/.test(textOf(view)) && /corpus: A program has a file in it open/.test(textOf(view)), "a folder says what it is and why");
  ok(!find(view, /^Clean /), "a folder that is not a download has no Clean button");
  const open = () => view.querySelectorAll(".folders-toggle").filter((el) => el.tagName === "BUTTON" && seen(el) && el.getAttribute("aria-expanded") === "false");
  while (open().length) open()[0].click();
  const cleans = buttons(view).filter((el) => /^Clean /.test(nameOf(el)));
  const downloads = store.state.findings.filter((finding) => finding.to_trash);
  ok(downloads.length === 2 && cleans.length === 2, "only the downloads inside can be cleaned");

  selection.clear();
  find(view, "Clean libs").click();
  const box = await sheet("review");
  const libs = downloads.find((finding) => finding.path.endsWith("/libs"));
  ok(/Moved to the Trash\. The space is free once you empty/.test(textOf(box)) && !/Deleted for good/.test(textOf(box)), "the review says it goes to the Trash");
  ok(textOf(box).includes(libs.contents[0]) && textOf(box).includes(libs.used_by), "the review names the packages and who uses them");
  ok(selection.targets().length === 1 && selection.targets()[0].rule_id === "python-packages-copy", "only that download is chosen");
  button(box, "Cancel").click();
  await until(() => !overlay() && !selection.size, "the earlier selection coming back");

  const config = store.state.config;
  store.set({ config: { ...config, reference_roots: [libs.path] } }, "config");
  ok(!find(view, "Clean libs") && find(view, /^Clean models/), "a folder protected since the scan loses its Clean button");
  store.set({ config }, "config");
  store.set({ scanning: true }, "progress");
  find(view, "Clean libs").click();
  ok(!overlay() && !selection.size && /Wait for the scan/.test(textOf(byId("toasts"))), "Clean during a scan says why nothing happens");
  store.set({ scanning: false }, "progress");
  const { gone } = store.state;
  const inside = () => Number(/([\d.]+) \w+ inside can be/.exec(textOf(view))[1]);
  const before = inside();
  store.set({ gone: new Set([...gone, libs.node_id]) }, "gone");
  ok(/Cleaned/.test(textOf(view)) && !find(view, "Clean libs") && inside() !== before, "a cleaned download is no longer offered or counted");
  ok(/Some of it was cleaned/.test(textOf(view)), "the folder around it says part of it is gone");
  const model = downloads.find((finding) => finding !== libs);
  store.set({ gone: new Set([...gone, model.node_id]) }, "gone");
  const around = view.querySelectorAll(".folders-row").find((el) => el.querySelector(".folders-name").textContent === "models");
  ok(/Cleaned/.test(textOf(around)) && !/downloaded again/.test(textOf(around)), "a folder that only held a cleaned download is cleaned too");
  store.set({ gone }, "gone");

  const cache = store.state.findings.find((finding) => finding.tier === "low" && selection.canSelect(finding.node_id));
  selection.replace([libs.node_id, cache.node_id]);
  button(byId("selection-host"), "Review and clean").click();
  const mixed = await sheet("mixed review");
  ok(/moves to the Trash, the rest is deleted for good/.test(textOf(mixed)), "a mixed review says which is which");
  button(mixed, "Cancel").click();
  await until(() => !overlay(), "the review closed");
  selection.clear();
});

// 2.1: window.prompt before #delete, and the exact delete_targets argument
await part("cleaning", async () => {
  go("developer");
  const pickOne = (tier) => store.state.findings.find((finding) => finding.tier === tier && selection.canSelect(finding.node_id));
  const high = pickOne("high");
  selection.replace([high.node_id]);
  button(byId("selection-host"), "Review and clean").click();
  let box = await sheet("review");
  const confirm = () => button(box, /^Clean \d/);
  ok(textOf(box).includes("not moved to the Trash"), "the review says cleaning is permanent");
  ok(confirm().disabled, "a high-risk item cannot be cleaned without the phrase");
  const phrase = all(box).find((el) => el.tagName === "INPUT");
  type(phrase, "delete");
  phrase.fire("keydown", { key: "Enter" });
  confirm().click();
  ok(confirm().disabled && !made("delete_targets").length, "a wrong phrase deletes nothing");
  type(phrase, "delete high risk");
  confirm().click();
  await until(() => made("delete_targets").length, "delete");
  const args = lastCall("delete_targets");
  ok(Object.keys(args).join() === "targets" && args.targets.length === 1 && args.targets[0].path === high.path && args.targets[0].rule_id === high.rule_id, "exactly the reviewed item is sent, with the rule that claims it");
  ok(args.targets[0].expect_name === high.path.split("/").pop() && args.targets[0].regen === high.regen, "each item carries its expected name and how to get it back");
  await until(() => find(box, "Done"), "receipt");
  await idle();
  closeAll();

  // The phrase is worked out again at the click, not when the review was drawn.
  await pause(0); // the closed review lets go of its lock
  const deletes = made("delete_targets").length;
  selection.replace([pickOne("low").node_id]);
  button(byId("selection-host"), "Review and clean").click();
  box = await sheet("review of a safe item");
  ok(!confirm().disabled, "a safe item needs no phrase");
  selection.add(pickOne("high").node_id);
  confirm().click();
  await pause(300);
  ok(made("delete_targets").length === deletes, "a high-risk item that joins an open review still needs the phrase");
  closeAll();

  const { config } = store.state;
  const safe = pickOne("low");
  store.state.config = { ...config, reference_roots: [safe.path.slice(0, safe.path.lastIndexOf("/"))] };
  selection.replace([safe.node_id]);
  ok(!selection.size && /Protected by reference folder/.test(selection.blockedReason(safe.node_id)), "nothing in a reference folder can be chosen for cleaning");
  store.state.config = config;

  // The demo backend skips the last item when there are more than four.
  await pause(0); // the closed review lets go of its lock
  selection.replace(store.state.findings.filter((finding) => finding.tier === "low" && selection.canSelect(finding.node_id)).slice(0, 6).map((finding) => finding.node_id));
  button(byId("selection-host"), "Review and clean").click();
  box = await sheet("second review");
  confirm().click();
  await until(() => find(box, "Done"), "second receipt");
  ok(/laid to rest/.test(textOf(box)) && /left alone/.test(textOf(box)) && /^[\d.]+ \w+ cleaned$/.test(box.querySelector(".sheet").getAttribute("aria-label")), "the receipt title has the joke, its text and the dialog's name are plain");
  ok(box.querySelector(".reaper"), "he is on the receipt");
  ok(/Changed since the scan/.test(textOf(box)), "items left alone are listed with the reason");
  await idle();
  closeAll();
});

await part("what can be chosen", async () => {
  await pick(/^Known caches only/);
  await until(() => store.state.scanMode === "cache" && !store.state.scanning, "cache scan");
  const { tree } = await import("../dist/core/tree.js");
  const unclaimed = store.state.nodes.map((_, id) => id).filter((id) => tree.claimedAncestor(id) === null);
  ok(unclaimed.length > 5 && !unclaimed.some(selection.canSelect), "a folder no rule claims can never be chosen, not even after a cache scan");
  ok(/not a known cache/.test(selection.blockedReason(unclaimed[1])), "and it says why");
  await pick(/^Home folder/);
  await until(() => store.state.scanMode === "whole" && !store.state.scanning, "home scan");
});

await part("one thing at a time", async () => {
  const { busyReason, changeFiles, startScan } = await import("../dist/core/scan.js");
  const view = go("overview");
  await pause(0);
  selection.replace(selection.safe().findings.slice(0, 2).map((finding) => finding.node_id));
  ok(!byId("selection-host").querySelector(".floating-bar").classes.has("is-open"), "the Overview has one Review and clean button");

  let finish;
  const change = changeFiles(() => new Promise((resolve) => { finish = resolve; }));
  await pause(0);
  const scans = made("scan_request").length;
  const waiting = startScan({ skipAccess: true });
  button(view, "Review and clean").click();
  await pause(20);
  ok(busyReason() && !overlay() && made("scan_request").length === scans, "nothing is cleaned or scanned while files are being moved");
  ok(await changeFiles(() => ok(false, "a second change must not run")).then(() => false, () => true), "two changes never overlap");
  finish();
  await change;
  await waiting;
  ok(made("scan_request").length === scans + 1 && !busyReason(), "the scan that waited runs once afterwards");
  store.state.updating = true;
  button(view, "Review and clean").click();
  await pause(0);
  ok(!overlay(), "cleaning does not start while an update is being installed");
  store.state.updating = false;

  // A clean whose own rescan is stopped.
  const before = selection.safe().bytes;
  button(view, "Review and clean").click();
  const box = await sheet("review");
  button(box, /^Clean \d/).click();
  await until(() => find(box, "Done") && store.state.progress?.files, "rescan after cleaning");
  button(byId("toolbar"), "Stop scanning").click();
  await idle();
  closeAll();
  ok(before > 0 && !selection.size && !selection.safe().bytes && store.state.stale, "cleaned items are not still chosen or counted when the rescan is stopped");
  ok(/Scan again to see what is left/.test(textOf(view)) && !find(view, "Review and clean"), "the Overview asks for a scan instead of offering them again");
  button(view, "Rescan").click();
  await idle();
  ok(selection.safe().bytes < before && !store.state.cleaned, "a finished scan brings the totals back");
});

const errors = () => byId("toasts").querySelectorAll(".toast-error").length;
const clearToasts = () => { for (const node of [...byId("toasts").childNodes]) node.remove(); };
const refusing = async (command, message, work) => {
  const answer = commands[command];
  commands[command] = async () => { throw message; }; // as Tauri rejects, with plain text
  try { await work(); } finally { commands[command] = answer; }
};
const closingRust = read("../src-tauri/src/closing.rs", dist);

await part("busy is not an error", async () => {
  const { refusal, startScan } = await import("../dist/core/scan.js");
  const production = closingRust.slice(0, closingRust.indexOf("#[cfg(test)]"));
  const sentences = [...production.matchAll(/"((?:Wait for|Files are|An update is|CacheReaper is closing|The update was not)[^"]*)"/g)].map(([, text]) => text);
  ok(sentences.length === 6 && sentences.every((text) => refusal(text) === text && refusal(new Error(text)) === text), `every refusal in closing.rs is known here: ${sentences.length}`);
  ok(!refusal("permission denied: /Users/you") && !refusal("scan cancelled") && !refusal(undefined), "a real failure is not taken for one");
  const moving = sentences.find((text) => /^Files are/.test(text));
  const logged = problems.length;
  clearToasts();
  const { payload } = store.state;
  await refusing("scan_request", moving, async () => {
    ok(await startScan({ skipAccess: true }) === false, "a refused scan does not start");
    ok(!store.state.scanning && store.state.payload === payload && !store.state.scanError && textOf(byId("toasts")) === moving && !errors(), "it says why, plainly, and the results stay");
    store.state.payload = null;
    clearToasts();
    await startScan({ skipAccess: true });
    ok(!store.state.scanError && textOf(byId("toasts")) === moving, "not even the first scan turns it into an error page");
    store.set({ payload }, "scan");
  });
  clearToasts();
  await refusing("scan_request", sentences.find((text) => /is closing/.test(text)), async () => {
    await startScan({ skipAccess: true });
    ok(!textOf(byId("toasts")) && !store.state.scanError, "a scan that meets a closing app says nothing");
  });

  go("developer");
  await pause(0);
  selection.replace([store.state.findings.find((finding) => finding.tier !== "high" && selection.canSelect(finding.node_id)).node_id]);
  await refusing("delete_targets", moving, async () => {
    button(byId("selection-host"), "Review and clean").click();
    const box = await sheet("review");
    button(box, /^Clean \d/).click();
    await until(() => /Nothing was deleted\./.test(textOf(box)), "calm refusal");
    ok(box.querySelector(".notice-info") && !box.querySelector(".notice-error") && find(box, /^Clean \d/) && selection.size === 1, "a refused clean stays in the review, with what was chosen");
    closeAll();
  });
  selection.clear();

  const view = go("history");
  button(view, "Quarantine").click();
  const back = await until(() => find(view, "Put back"), "quarantine");
  await refusing("quarantine_restore", moving, async () => {
    back.click();
    await until(() => textOf(byId("toasts")).includes(moving), "calm refusal");
    ok(!overlay() && !errors() && find(view, "Put back"), "a file that cannot be put back yet can be tried again");
  });
  button(view, "Activity").click();
  ok(problems.length === logged, "none of it is logged as a failure");
  clearToasts();
});

await part("a rescan under the pointer", async () => {
  const { default: map } = await import("../dist/views/map.js");
  const { rescan } = await import("../dist/core/scan.js");
  go("map");
  await pause(0);
  // The next scan finds three folders more, so every number after them moves.
  const answer = commands.scan_request;
  const moved = (id) => (id > 0 ? id + 3 : id);
  commands.scan_request = async (args) => {
    const payload = await answer(args);
    const [root, ...rest] = payload.nodes;
    const extra = [0, 1, 2].map((i) => ({ ...rest[0], n: `new-${i}`, p: 0, c: [], s: 1, o: 1, f: 1, r: null, t: null }));
    payload.nodes = [{ ...root, c: [1, 2, 3, ...root.c.map(moved)] }, ...extra, ...rest.map((node) => ({ ...node, p: moved(node.p), c: (node.c || []).map(moved) }))];
    for (const finding of payload.findings) finding.node_id = moved(finding.node_id);
    for (const file of payload.map_files || []) file.p = moved(file.p);
    return payload;
  };
  const again = async () => { const { payload } = store.state; rescan(); await until(() => store.state.payload !== payload, "new results"); await idle(); };
  const target = () => map.layout().blocks.find((b) => b.type === "child" && selection.canSelect(b.node) && b.w > 20 && b.h > 20);
  const event = (x, y, more = {}) => ({ button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {}, ...more });
  const box = map.stage.getBoundingClientRect();
  const sweep = (b) => {
    map.pointerDown(event(box.left + b.x + 4, box.top + b.y + 4));
    map.pointerMove(event(box.left + b.x + b.w - 4, box.top + b.y + b.h - 4));
  };
  try {
    selection.clear();
    let block = target();
    sweep(block);
    ok(map.drag.picked.includes(selection.resolve(block.node).id), "a drag box picks the cache under it");
    map.pointerUp(event(0, 0));
    ok(selection.has(selection.resolve(block.node).id), "and letting go selects it");

    selection.clear();
    block = target();
    sweep(block);
    const { drag } = map;
    await again();
    ok(!map.drag, "new results end a drag that is still held");
    map.pointerUp(event(0, 0));
    ok(!selection.size, "and letting go afterwards selects nothing");
    // The same, had the new results not reached the map yet.
    map.drag = { ...drag, moved: true };
    map.pointerUp(event(0, 0));
    ok(!selection.size, "not even from numbers that were kept");

    block = target();
    const { payload } = store.state;
    map.openMenu(event(400, 300), block);
    const menu = await sheet("map menu");
    const items = buttons(menu).filter((el) => /^(Zoom in|Select|Deselect)/.test(nameOf(el)));
    ok(items.some((el) => /^Select for cleaning/.test(nameOf(el))), "a cache can be selected from its menu");
    await again();
    ok(store.state.payload !== payload && !overlay(), "new results close the menu");
    const { current } = map;
    for (const el of items) el.click();
    ok(!selection.size && map.current === current, "and nothing in it acts on the new scan");
  } finally { commands.scan_request = answer; }
  selection.clear();
});

await part("the first scan", async () => {
  const { startScan } = await import("../dist/core/scan.js");
  const { payload } = store.state;
  const view = go("overview");
  store.set({ payload: null }, "scan");
  const scan = startScan({ skipAccess: true });
  await until(() => store.state.scanning && find(view, "Stop scanning"), "progress");
  ok(textOf(button(view, "Stop scanning")) === "Stop" && !find(byId("toolbar"), "Stop scanning"), "the Overview has one count and one Stop");
  go("large");
  ok(find(byId("toolbar"), "Stop scanning"), "elsewhere the toolbar has it");
  go("overview");
  ok(!find(byId("toolbar"), "Stop scanning"), "and gives it back");
  await scan;
  await idle();
  ok(store.state.payload !== payload && find(byId("toolbar"), /^Rescan/), "then it offers Rescan");
});

await part("the map after a clean", async () => {
  const { default: map } = await import("../dist/views/map.js");
  const { tree } = await import("../dist/core/tree.js");
  const calm = media.get("(prefers-reduced-motion: reduce)");
  const view = go("map");
  const cleanOne = async () => {
    await pause(0);
    const { node_id: id } = store.state.findings.find((finding) => finding.tier !== "high" && selection.canSelect(finding.node_id) && map.layout().byNode.has(finding.node_id));
    selection.replace([id]);
    button(byId("selection-host"), "Review and clean").click();
    const box = await sheet("review");
    button(box, /^Clean \d/).click();
    await until(() => find(box, "Done"), "receipt");
    ok(!store.state.gone.size && !map.reaping, "the map waits until the receipt is closed");
    return { id, box, old: store.state.payload };
  };
  const plain = (id) => map.painter().fill(map.layout().byNode.get(id));

  let { id, box, old } = await cleanOne();
  ok(store.state.scanning, "the next scan is not held back for it");
  const coloured = plain(id);
  button(box, "Done").click();
  await until(() => map.reaping, "flash");
  ok(store.state.payload === old && tree.isGone(id) && plain(id) !== coloured && map.painter().key(map.layout().byNode.get(id)) === null, "the block is already grey under the flash");
  ok(map.reaping.plan.tiles.length && map.reaping.plan.tiles.every((tile) => tile.fill === coloured), "and the pixels that fall keep the colour it had");
  const facts = map.facts(map.layout().byNode.get(id));
  ok(/Already cleaned/.test(facts.note) && facts.claimed === null && !facts.actions.some((action) => /select/.test(action)), "its card says so and offers nothing to select");
  ok(!selection.canSelect(id) && /Already cleaned/.test(selection.blockedReason(id)), "and it cannot be chosen again");
  await idle();
  ok(store.state.payload !== old && !map.reaping && !store.state.gone.size, "new results end the flash and start clean");

  ({ id, box, old } = await cleanOne());
  button(box, "View in History").click();
  await pause(0);
  ok(!map.reaping && tree.isGone(id), "no flash for someone who went elsewhere");
  go("map");
  ok(!map.reaping && map.painter().key(map.layout().byNode.get(id)) === null, "they find it grey");
  await idle();

  calm.matches = true;
  ({ id, box } = await cleanOne());
  button(box, "Done").click();
  await pause(0);
  ok(tree.isGone(id) && !map.reaping, "with reduced motion it goes straight to grey");
  calm.matches = false;
  await idle();
  ok(view && !map.message.childNodes.length, "nothing sleeps behind the map");
});

await part("what counts as removed", async () => {
  const { removedPaths } = await import("../dist/flows/clean.js");
  const targets = ["/a", "/b", "/c"].map((path) => ({ path }));
  const gone = (result, receipt) => [...removedPaths(targets, result, receipt)].join();
  ok(gone({ removed: 2, skipped: ["/b: changed"] }, null) === "/a,/c", "without a receipt, what was not skipped");
  ok(gone({ removed: 1, skipped: ["/b: changed"] }, null) === "", "but only when the count agrees");
  ok(gone({ removed: 1, skipped: [], audit_error: "disk full" }, null) === "", "and never after a receipt that broke off");
  ok(gone({ removed: 1, skipped: [], audit_error: "disk full" }, { items: [{ path: "/a", status: "removed" }, { path: "/b", status: "skipped" }] }) === "/a", "otherwise what the receipt lists as removed");
});

await part("lists and the keyboard", async () => {
  ok(["sidebar", "toolbar", "views", "selection-host"].every((id, i, ids) => !i || html.indexOf(`id="${ids[i - 1]}"`) < html.indexOf(`id="${id}"`)), "Tab goes sidebar, toolbar, page, selection bar");
  let view = go("large");
  const rows = await until(() => { const found = view.querySelectorAll(".vrow"); return found.length > 20 && found; }, "large files");
  const stops = () => rows.flatMap((row) => [row, ...all(row).filter((el) => ["BUTTON", "INPUT"].includes(el.tagName))]).filter((el) => el.tabIndex === 0);
  ok(stops().length === 3 && rows[0].contains(stops()[2]), "a list is one row for the Tab key");
  rows[4].fire("focusin");
  ok(stops().length === 3 && stops()[0] === rows[4], "and it is the row used last");
  const table = view.querySelector(".files-table");
  ok(table.getAttribute("role") === "table" && table.getAttribute("aria-rowcount") === String(rows.length + 1) && rows[0].getAttribute("role") === "row" && rows[0].getAttribute("aria-rowindex") === "2", "column headings belong to a table");

  view = go("developer");
  await until(() => view.querySelectorAll(".cleanup-group").length, "groups");
  const groups = () => view.querySelectorAll(".cleanup-group");
  const single = groups().find((row) => !/\d items/.test(row.getAttribute("aria-label")));
  const several = groups().find((row) => /\d items/.test(row.getAttribute("aria-label")));
  ok(single.getAttribute("role") === "treeitem" && single.getAttribute("aria-expanded") === "false" && /GB|MB/.test(single.getAttribute("aria-label")), "a row says its size and that it opens");
  single.click();
  ok(single.getAttribute("aria-expanded") === "true" && !view.querySelectorAll(".cleanup-item").length && find(view, "Show in Finder"), "one item is not listed twice");
  single.click();
  several.click();
  ok(view.querySelectorAll(".cleanup-item").length > 1, "a group of several lists them");
  several.click();
});

// 2.1: "Read-only results" in #insights-content
await part("files", async () => {
  for (const id of ["large", "old", "leftovers"]) {
    const view = go(id);
    await until(() => find(view, /^Show .* in Finder$/), `${id} rows`);
    ok(/View only\. CacheReaper never removes/.test(textOf(view)), `${TITLES[id]} says it is view only`);
    ok(!buttons(view).some((el) => DELETES.test(nameOf(el)) && nameOf(el) !== "Clean in Developer Junk"), `${TITLES[id]} has no way to remove a file`);
  }
  const reveals = made("reveal").length;
  button(byId("view-leftovers"), /^Show .* in Finder$/).click();
  ok(made("reveal").length === reveals + 1, "a file can be shown in Finder");
  // 2.1: "possible leftover, never proof"
  ok(/An app or tool kept somewhere else may still use them, so check before you remove one/.test(textOf(byId("view-leftovers"))), "a possible leftover is never presented as proof");
});

// 2.1: call("trash_duplicate"), "similar never means duplicate"
await part("duplicates", async () => {
  const view = go("duplicates");
  ok(/reads the contents of files/.test(textOf(view)) && /nothing is uploaded/.test(textOf(view)), "comparing contents is explained before it starts");
  button(view, "Find duplicates").click();
  await until(() => store.state.scanMode === "all" && !store.state.scanning, "deep scan");
  const payload = store.state.payload;
  for (const head of view.querySelectorAll(".disclosure-head")) if (head.getAttribute("aria-expanded") !== "true") head.click();
  const groups = view.querySelectorAll(".duplicates-card");
  ok(groups.length > 0 && groups.every((group) => /Keep|Protected/.test(textOf(group)) && buttons(group).filter((el) => /^Move .* to Trash$/.test(nameOf(el))).length < group.querySelectorAll(".duplicates-copy").length), "every group keeps at least one copy");
  const { referenceRootFor: rootFor } = await import("../dist/profiles.js");
  const guarded = payload.analysis.duplicate_groups.flatMap((group) => group.files).filter((file) => rootFor(file.path, store.state.config.reference_roots));
  ok(guarded.length > 0 && guarded.every((file) => !find(view, `Move ${file.path} to Trash`) && !find(view, `Quarantine ${file.path}`)), "copies in a reference folder cannot be moved");

  button(view, "Similar media").click();
  ok(/not identical/.test(textOf(view)) && /View only/.test(textOf(view)), "similar never means duplicate");
  ok(payload.media.groups.length > 0 && !buttons(view).some((el) => DELETES.test(nameOf(el))), "similar media cannot be moved or removed");

  button(view, "Exact copies").click();
  const move = button(view, /^Move .* to Trash$/);
  const path = /^Move (.*) to Trash$/.exec(nameOf(move))[1];
  move.click();
  const ask = await sheet("confirmation");
  ok(!made("trash_duplicate").length && /compares the copies again/.test(textOf(ask)) && /Trash is not available, it goes to Quarantine/.test(textOf(ask)), "moving a copy asks first and names the fallback");
  button(ask, "Move to Trash").click();
  const args = await until(() => lastCall("trash_duplicate"), "trash");
  ok(args.fallbackToQuarantine === true && args.input.scan_id === payload.scan_id && args.input.path === path && payload.analysis.duplicate_groups.some((group) => group.hash === args.input.hash && group.files.some((file) => file.path === path)), "the move carries the evidence of this scan");
  await until(() => store.state.payload !== payload && !store.state.scanning, "fresh evidence");
  ok(lastCall("scan_request").request.mode === "all", "one move uses up the evidence, so the copies are compared again");

  button(view, /^Quarantine \//).click();
  button(await sheet("quarantine question"), "Quarantine").click();
  await until(() => made("quarantine_duplicate").length, "quarantine");
  await until(() => store.state.scanning, "rescan");
  await idle();
  ok(/until you delete them in History/.test(textOf(view)), "quarantined files are not said to expire");

  const { startScan, SCOPES } = await import("../dist/core/scan.js");
  await startScan({ scope: SCOPES.disk(), mode: "all", skipAccess: true });
  for (const head of view.querySelectorAll(".disclosure-head")) if (head.getAttribute("aria-expanded") !== "true") head.click();
  ok(view.querySelectorAll(".duplicates-copy").length > 0 && !buttons(view).some((el) => /^(Move|Quarantine) /.test(nameOf(el))), "an entire disk scan offers no move the backend would refuse");
  button(view, "Scan home folder").click();
  await until(() => store.state.rootPath === store.state.homePath && !store.state.scanning, "home scan");
  ok(find(view, /^Move .* to Trash$/), "a home folder scan does");
});

// 2.1: #ask-wrap #ask-form #ask-query #ask-ast #ask-results #plan-wrap #plan-form #plan-target #plan-policy #plan-results #local-ai-badge
await part("planner", async () => {
  const { toFilter } = await import("../dist/views/planner.js");
  ok(toFilter("size > 2 GB and age > 180 days") === "size > 2 gb and age > 180 days", "the 2.1 filter language still works as typed");
  ok(toFilter("videos over 1 GB") === "size > 1 gb and category is video", "everyday words become a typed filter");
  // Only these clause shapes ever reach the backend, whatever was typed.
  const clause = /^(?:size (?:>=|<=|>|<) [\d.]+ (?:kb|mb|gb|tb)|age [<>] \d+ days|(?:category|kind|risk) is [a-z ]+|path contains [^;`<>]+)$/;
  for (const text of ["rm -rf ~/Documents; echo done", "delete everything `whoami`", "$(curl evil.example) and kind is nonsense"]) {
    const filter = toFilter(text);
    ok(filter.split(" and ").every((each) => clause.test(each)), `command-like text is only ever a filter: ${text}`);
  }

  const view = go("planner");
  ok(/No AI model is used/.test(textOf(view)), "Planner says whether an AI model is involved");
  const plan = await until(() => lastCall("cleanup_plan"), "plan");
  ok(plan.input.scan_id === store.state.payload.scan_id && plan.input.target_bytes === 20 * 2 ** 30 && plan.input.policy === "balanced", "a plan is bound to this scan, a target and a policy");
  type(all(view).find((el) => el.getAttribute("aria-label") === "Amount of space"), "3");
  button(view, "Maximum").click();
  await until(() => lastCall("cleanup_plan").input.policy === "maximum" && find(view, "Review selection"), "new plan");
  ok(lastCall("cleanup_plan").input.target_bytes === 3 * 2 ** 30, "the target and the policy can be changed");
  const deletes = made("delete_targets").length;
  button(view, "Review selection").click();
  ok(selection.size > 0 && made("delete_targets").length === deletes, "a plan only fills the selection, it never cleans");
  selection.clear();

  // The plan's node ids mean something else after a new scan.
  go("planner");
  await until(() => find(view, "Review selection"), "plan");
  const old = button(view, "Review selection");
  const answer = commands.cleanup_plan;
  let release;
  commands.cleanup_plan = async (args) => { await new Promise((resolve) => { release = resolve; }); return answer(args); };
  button(byId("toolbar"), "Rescan").click();
  await idle();
  ok(!find(view, "Review selection"), "a new scan takes the old plan away at once");
  old.click();
  ok(!selection.size, "and its button chooses nothing");
  commands.cleanup_plan = answer;
  release();
  await until(() => find(view, "Review selection"), "fresh plan");

  button(view, "Ask").click();
  type(all(view).find((el) => el.getAttribute("aria-label") === "Ask about this scan"), "caches over 100 MB");
  await until(() => lastCall("insight_query"), "answer");
  await until(() => view.querySelectorAll(".vrow").length, "answers");
  ok(lastCall("insight_query").input.scan_id === store.state.payload.scan_id && lastCall("insight_query").input.query === "size > 100 mb and kind is cache", "a question is sent as a typed filter over this scan");
  ok(/Size over 100 MB/.test(textOf(view.querySelector(".ask-parsed"))), "how the question was understood is shown");
});

// 2.1: "Action History", "Clear Cleanup Receipts", #history-sheet #open-quarantine #quarantine-sheet #quarantine-retention #quarantine-body #quarantine-close
await part("history", async () => {
  const view = go("history");
  await until(() => made("action_history_list").length && find(view, /^Clear receipts/), "activity");
  const text = textOf(view);
  ok(/Cleaned/.test(text) && /Moved .* to the Trash/.test(text) && /Quarantined/.test(text), "cleanups, Trash and quarantine share one timeline");
  ok(/Receipts are a record\. They cannot undo a cleaning/.test(text), "a receipt is not presented as undo");
  const made_up = { path: "/Users/you/lab/models--a--b", rule_id: "hf-model-copy", size: 5e8 };
  const { receipt_id: id } = await commands.delete_targets({ targets: [made_up] });
  go("overview");
  go("history");
  await until(() => /Only what went to the Trash can be put back/.test(textOf(view)), "the new receipt");
  view.querySelectorAll(".row").find((el) => /models--a--b/.test(textOf(el))).click();
  const receipt = await sheet("receipt");
  ok(/Moved to the Trash\. Put it back/.test(textOf(receipt)), "a receipt says what is in the Trash");
  button(receipt, /^Delete receipt/).click();
  const forget = await until(() => { const el = overlay(); return el && /Delete this receipt/.test(textOf(el)) && el; }, "delete question");
  ok(/may need to download them again/.test(textOf(forget)), "deleting it warns that the list of contents goes too");
  button(forget, "Cancel").click();
  await until(() => !overlay(), "the question closed");
  button(view, /^Clear receipts/).click();
  const ask = await sheet("clear question");
  ok(id && /also deletes the lists of packages and models/.test(textOf(ask)), "clearing receipts warns about those lists");
  ok(/Quarantine and Trash records stay/.test(textOf(ask)) && !made("history_clear").length, "clearing receipts asks first and keeps recovery records");
  button(ask, "Clear receipts").click();
  await until(() => made("history_clear").length, "clear");

  button(view, "Quarantine").click();
  await until(() => find(view, "Put back"), "quarantine");
  ok(/Nothing is deleted on its own/.test(textOf(view)), "quarantine never expires by itself");
  const expires = buttons(view).filter((el) => nameOf(el) === "Delete…");
  ok(expires.length === 1, "only a file past the waiting time, with a recorded copy, can be deleted");
  expires[0].click();
  const box = await sheet("expiry question");
  const input = all(box).find((el) => el.tagName === "INPUT");
  type(input, "expire");
  button(box, "Delete for good").click();
  ok(button(box, "Delete for good").disabled && !made("quarantine_expire").length, "a wrong phrase keeps the quarantined file");
  type(input, "expire q-0988");
  button(box, "Delete for good").click();
  const args = await until(() => lastCall("quarantine_expire"), "expiry");
  ok(args.id === "q-0988" && args.confirmation === "expire q-0988", "expiry sends the item's own phrase");
  await until(() => !find(view, "Delete…"), "list after expiry");
  button(view, "Put back").click();
  await until(() => made("quarantine_restore").length, "restore");
  ok(lastCall("quarantine_restore").id, "a quarantined file can be put back");
  button(view, /^Allow deleting/).click();
  button(await sheet("retention"), "Never").click();
  await until(() => made("quarantine_retention_set").length, "retention");
  ok(lastCall("quarantine_retention_set").days === null, "expiry can be turned off");
});

// 2.1: #profiles-sheet #reference-roots #reference-roots-body #reference-add, "Per-request consent required"
await part("settings", async () => {
  const view = go("settings");
  const tab = (name) => view.querySelectorAll(".settings-tab").find((el) => textOf(el) === name).click();
  tab("Scanning");
  await until(() => made("rule_ids").length, "rules");
  const { profiles, reference_roots: roots } = store.state.config;
  const text = textOf(view);
  ok(profiles.every((profile) => text.includes(profile.name)) && find(view, "New profile"), "profiles are listed and can be added");
  ok(/Reference folders/.test(text) && /nothing inside is ever removed or moved/.test(text) && roots.every((root) => find(view, `Remove protection from ${root}`)), "reference folders are listed with what they protect");
  button(view.querySelectorAll(".section-header").find((el) => /^Reference folders/.test(textOf(el))), "Folder").click();
  const ask = await sheet("protect question");
  ok(!made("reference_add").length, "protecting a folder asks first");
  button(ask, "Protect and rescan").click();
  await until(() => made("reference_add").length, "protect");
  await until(() => store.state.scanning, "rescan");
  await idle();
  tab("Privacy & Data");
  await until(() => made("offload_status").length && made("local_ai_status").length, "optional features");
  await pause(0);
  ok(/never sent anywhere/.test(textOf(view)) && !/connector|AI model|this build/i.test(textOf(view)), "Settings says files stay here, and nothing about features this build lacks");
  commands.offload_status = async () => ({ compiled: true, configured_providers: [] });
  tab("Scanning");
  tab("Privacy & Data");
  await until(() => /Moving files to other storage/.test(textOf(view)) && /Nothing can leave this device/.test(textOf(view)), "offload status");
  ok(/itemized disclosure and exact confirmation/.test(offloadSummary({ compiled: true, configured_providers: ["x"] })), "each transfer to a provider still needs its own consent");
});

// 2.1: #home-update
await part("updates", async () => {
  commands.update_check = async () => ({ version: "9.9.9", current: "3.0.0", notes: "Notes" });
  button(byId("settings-pane").parentNode, "Updates").click();
  button(byId("settings-pane"), "Check now").click();
  const card = await until(() => find(byId("sidebar"), "Install"), "update card");
  ok(/Version 9\.9\.9 is ready/.test(textOf(byId("sidebar"))) && find(byId("sidebar"), "Later"), "a new version is announced and can wait");
  ok(!made("update_install").length, "an update is never installed by itself");
  card.click();
  await until(() => made("update_install").length, "install");
});

await part("the reaper", async () => {
  const { pet, logo } = await import("../dist/core/brand.js");
  const { ui } = await import("../dist/core/ui.js");
  closeAll();
  await pause(300);
  ok([...petsAlive].every((el) => el.isConnected), "after every section and sheet above, no pet outlived its place");
  const others = petsAlive.size;
  const host = h("div");
  byId("views").append(host);
  ui.fill(host, ui.emptyState({ pet: true, title: "Empty" }), logo().el, h("p", null, pet({ size: 32 }).el));
  ok(petsAlive.size === others + 3, "three more pets");
  ui.fill(host, "gone");
  ok(petsAlive.size === others, "replacing what holds them stops them");
  host.remove();
  const box = ui.sheet({ label: "Test", content: pet({ size: 32 }).el });
  ok(petsAlive.size === others + 1, "one in a sheet");
  box.close();
  await pause(300);
  ok(petsAlive.size === others, "closing the sheet stops it");
  ok(!ui.errorState({ title: "Broken" }).querySelector(".reaper") && !ui.emptyState({ title: "No matches", compact: true }).querySelector(".reaper"), "he stays out of errors and small messages");

  const view = go("settings");
  button(view, "About").click();
  const art = view.querySelector(".about-logo");
  const before = calls.length;
  for (let i = 0; i < 6; i += 1) art.click();
  ok(!/Boo/.test(textOf(byId("toasts"))), "six clicks do nothing");
  art.click();
  ok(/Boo\. Nothing was touched\./.test(textOf(byId("toasts"))) && calls.length === before, "seven startle him and run no command");
  button(view, "Appearance").click();
  ok(petsAlive.size === [...petsAlive].filter((el) => el.isConnected).length, "leaving About stops him");
});

await part("the empty map", async () => {
  const { default: map } = await import("../dist/views/map.js");
  const { payload } = store.state;
  const view = go("map");
  store.set({ payload: null }, "scan");
  ok(view.querySelector(".state-pet .reaper") && button(map.message, "Map entire disk").classes.has("btn-brand") && !button(map.message, "Home folder only").classes.has("btn-brand"), "before a scan he sleeps there, with one brand button");
  store.set({ payload }, "scan");
  ok(!map.message.childNodes.length && !view.querySelector(".reaper"), "and leaves when there is a map");
});

// Last: after a quit nothing starts again.
await part("waiting to close", async () => {
  const { startScan, changeFiles, busyReason } = await import("../dist/core/scan.js");
  const { updateGaveUp } = await import("../dist/core/closing.js");
  const line = byId("closing");
  closeAll();
  await until(() => !store.state.updating, "the failed update");
  clearToasts();
  const scans = made("scan_request").length;

  emit("waiting-to-close", { reason: "update", activity: "clean", limit_ms: 300000 });
  ok(/^Finishing with your files first\. CacheReaper will install the update and restart/.test(textOf(line)) && line.classes.has("is-open"), "an update that waits says so");
  ok(await startScan({ skipAccess: true }) === false && made("scan_request").length === scans, "and no scan gets in its way");
  updateGaveUp();
  ok(!textOf(line) && !line.classes.has("is-open") && !store.state.closing, "an update that was not installed takes the line away");

  go("developer");
  await pause(0);
  selection.replace([store.state.findings.find((finding) => finding.tier !== "high" && selection.canSelect(finding.node_id)).node_id]);
  button(byId("selection-host"), "Review and clean").click();
  const box = await sheet("review");
  button(box, /^Clean \d/).click();
  await until(() => store.state.changing, "cleaning");
  for (let i = 0; i < 2; i += 1) emit("waiting-to-close", { reason: "quit", activity: "clean", limit_ms: 300000 });
  const words = "Finishing with your files first. CacheReaper will quit by itself when it is done, or when one item takes over 5 minutes.";
  ok(textOf(line) === words, "a quit that waits says that it will happen by itself, and how long it waits");
  emit("waiting-to-close", { reason: "update", activity: "clean", limit_ms: 300000 });
  updateGaveUp();
  ok(textOf(line) === words, "and nothing takes that back");
  await until(() => find(box, "Done"), "receipt");
  await pause(50);
  ok(made("scan_request").length === scans && !store.state.scanning && !store.state.scanError, "the scan after a clean is left out");
  ok(!textOf(byId("toasts")) && !errors(), "so nothing flashes");
  closeAll();
  ok(/is closing/.test(busyReason()) && await changeFiles(() => ok(false, "nothing may start")).then(() => false, () => true), "and nothing new starts");
});

// ---- frontend and backend agree -------------------------------------------------

const files = fs.readdirSync(dist, { recursive: true }).map((name) => String(name).replaceAll("\\", "/"));
const scripts = files.filter((name) => name.endsWith(".js"));
const code = (name) => read(name).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}(,])\/\/[^\n]*/g, "$1");
const rust = read("../src-tauri/src/main.rs", dist);
const registered = new Set(/generate_handler!\[([\s\S]*?)\]/.exec(rust)[1].match(/\w+/g));

/** Text of each argument of the call whose "(" is at `open`. */
function argumentsAt(source, open) {
  const parts = [""];
  let depth = 0;
  let quote = "";
  for (let i = open; i < source.length; i += 1) {
    const c = source[i];
    if (quote) { if (c === "\\") { parts[parts.length - 1] += c + source[(i += 1)]; continue; } if (c === quote) quote = ""; }
    else if (/["'`]/.test(c)) quote = c;
    else if (/[([{]/.test(c)) { depth += 1; if (depth === 1) continue; }
    else if (/[)\]}]/.test(c)) { depth -= 1; if (!depth) break; }
    else if (c === "," && depth === 1) { parts.push(""); continue; }
    parts[parts.length - 1] += c;
  }
  return parts.map((part) => part.trim());
}

// Functions that take a command name, and which argument it is.
const CARRIERS = { call: 0, change: 0, changeConfig: 0, save: 0, saveAll: 0, include: 0, changeAndRescan: 1 };
const used = new Map();
for (const name of scripts.filter((file) => !["core/stub.js", "core/demo.js", "core/ipc.js"].includes(file))) {
  const source = code(name);
  for (const match of source.matchAll(/(async |function |hasOwnProperty\.)?\b(call|change|changeConfig|save|saveAll|include|changeAndRescan)\(/g)) {
    const argument = argumentsAt(source, match.index + match[0].length - 1)[CARRIERS[match[2]]];
    if (match[1] || !argument) continue;
    const names = [...argument.matchAll(/"([a-z_]+)"/g)].map(([, command]) => command);
    // The carriers themselves pass a variable on. Anything else must be readable here.
    ok(names.length > 0 || argument === "command", `${name}: ${match[2]}(${argument.slice(0, 40)}) names its command`);
    for (const command of names) used.set(command, name);
  }
}
for (const [command, name] of used) ok(registered.has(command), `${command}, called in ${name}, is registered in main.rs`);
for (const command of new Set(calls.map((call) => call.command))) ok(used.has(command), `${command} was found in the source`);

// Everything the 2.1 window called (gui/dist/app.js at v2.1.0).
const CALLED_IN_2_1 = `access_status action_history_list app_version cancel_scan cleanup_plan config_get delete_targets exclusion_add_path
  exclusion_add_rule exclusion_remove_path exclusion_remove_rule full_disk_status history_clear insight_query local_ai_status open_privacy_settings
  open_support_page pick_folder profile_create profile_delete profile_update quarantine_duplicate quarantine_expire quarantine_history quarantine_restore
  quarantine_retention_set reference_add reference_remove request_access reveal revoke_access rule_ids scan_request set_auto_update set_seen_onboarding
  support_prompt_later support_prompt_never support_prompt_status trash_duplicate update_check update_install`.split(/\s+/);
for (const command of CALLED_IN_2_1) ok(used.has(command), `${command} still has a place in the interface`);

// Tauri matches arguments by name, so a wrong one fails only in the real app.
for (const { command, args } of calls) {
  const signature = new RegExp(`fn ${command}\\(([\\s\\S]*?)\\)\\s*(?:->|\\{)`).exec(rust)?.[1] || "";
  const params = [...signature.matchAll(/(\w+):\s*([^,]+)/g)].filter(([, , kind]) => !/AppHandle|State|Window/.test(kind))
    .map(([, name, kind]) => ({ name: name.replace(/_(\w)/g, (_, c) => c.toUpperCase()), optional: /^Option/.test(kind) }));
  const given = Object.keys(args || {});
  const fits = given.every((name) => params.some((param) => param.name === name)) && params.every((param) => param.optional || given.includes(param.name));
  if (!fits) ok(false, `${command}(${given}) matches fn ${command}(${params.map((param) => param.name)})`);
}
const events = new Set(scripts.filter((name) => name !== "core/stub.js").flatMap((name) => [...code(name).matchAll(/\blisten\("([\w-]+)"/g)].map(([, event]) => event)));
const emitted = rust + read("../src-tauri/src/watcher.rs", dist) + closingRust;
ok(events.size === 4 && [...events].every((event) => emitted.includes(`"${event}"`)), "every event the window listens for is sent by the backend");

// ---- WebKit on macOS 11, the oldest the app supports ----------------------------------

for (const name of scripts) ok(!/\bObject\.hasOwn\(|\bstructuredClone\(|\.(?:at|findLast|toSorted|toReversed)\(/.test(code(name)), `${name} uses nothing newer than Safari 14`);
for (const name of files.filter((file) => file.endsWith(".css"))) ok(!/[{;\s]inset(?:-\w+)*:/.test(read(name)), `${name} spells out top, right, bottom and left`);

// ---- hostile file names ------------------------------------------------------------

const RAW_HTML = /\b(?:innerHTML|outerHTML|insertAdjacentHTML|srcdoc|createContextualFragment|DOMParser|setHTMLUnsafe)\b|\bdocument\s*\.\s*write(?:ln)?\b/;
const GUARD = 'if (key === "innerHTML" || key === "outerHTML" || key === "srcdoc") throw';
for (const name of scripts) {
  const lines = code(name).split("\n").filter((line) => RAW_HTML.test(line) && !(name === "core/ui.js" && line.trim().startsWith(GUARD)));
  ok(!lines.length, `${name} never builds HTML from text: ${lines[0]?.trim()}`);
}
for (const key of ["innerHTML", "outerHTML", "srcdoc"]) {
  let refused = false;
  try { h("div", { [key]: "<b>x</b>" }); } catch (_) { refused = true; }
  ok(refused, `h() refuses ${key}`);
}
const hostile = h("p", null, '<img src=x onerror="alert(1)">');
ok(!hostile.children.length && hostile.textContent.startsWith("<img"), "a file name that looks like HTML stays text");
ok([...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].every(([, attrs, body]) => /\bsrc="/.test(attrs) && !body.trim()) && !/\son\w+=/i.test(html), "index.html has no inline script");
for (const [, path] of html.matchAll(/(?:src|href)="([^"]+)"/g)) ok(files.includes(path), `index.html can load ${path}`);

// ---- packaging -------------------------------------------------------------------------

const repo = new URL("../../", import.meta.url);
const position = (text, part) => { const at = text.indexOf(part); return at < 0 ? Infinity : at; };
const release = read("gui/release.sh", repo);
ok(position(release, 'rm -f "$HERE/dist/snapshot.json"') < position(release, "(cd \"$HERE\" && cargo tauri build"), "release.sh removes a scanned file list before it builds");
const refusal = /refuse_snapshot\(\) \{[\s\S]*?\n\}/.exec(release)?.[0] || "";
ok(/if LC_ALL=C grep -qaF '\/snapshot\.json' "\$bin"; then\n\s+die /.test(refusal), "release.sh refuses an app that has one embedded");
ok(/\n  refuse_snapshot "\$app"/.test(release.slice(position(release, "cargo tauri build --target"))) && /verify_app\(\) \{[^}]*refuse_snapshot/.test(release), "every build and every verified download goes through that check");
const publish = read(".github/workflows/release.yml", repo);
ok(position(publish, "rm -f gui/dist/snapshot.json") < position(publish, "- name: Build\n"), "the release workflow removes it too");
ok(/for t in gui\/tests\/\*\.mjs; do/.test(read(".github/workflows/test.yml", repo)), "CI runs every file in gui/tests");
ok(!files.includes("snapshot.json") || read(".gitignore", repo).split("\n").includes("gui/dist/snapshot.json"), "a scanned file list is never committed");

ok(!problems.some((line) => !/installing an update needs the desktop app/.test(line)), `the app ran without errors: ${problems[0]}`);

say(`${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
