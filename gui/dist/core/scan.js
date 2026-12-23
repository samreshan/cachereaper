// Starting, following, cancelling and applying scans.
import { cancelViewState, isCurrentScanEvent } from "../lifecycle.js";
import { MODE_DETAILS, normalizeMode } from "../insights.js";
import { baseName } from "./format.js";
import { call, errorText, listen } from "./ipc.js";
import { store } from "./store.js";
import { pathOf } from "./tree.js";
import { toast } from "./ui.js";

const PHASES = {
  starting: "Starting",
  walking: "Reading folders",
  summarizing: "Sorting results",
  hashing: "Comparing file contents",
  "similar-media": "Looking for similar media",
};

let activeScanId = null;
let progressFrame = 0;
let pendingProgress = null;
let bound = null;
let changed = null; // settles when the running changeFiles() is done
let preflight = async () => true;

function newId() {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `scan-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Bound once: listening again on every scan would multiply the messages.
function bindEvents() {
  bound = bound || Promise.all([
    listen("scan-progress", (payload) => {
      if (!isCurrentScanEvent(activeScanId, payload)) return;
      const { phase = "walking", files = 0, reclaimable_bytes = 0, elapsed_ms = 0 } = payload;
      pendingProgress = { phase, label: PHASES[phase] || "Working", files, bytes: reclaimable_bytes, elapsedMs: elapsed_ms };
      if (progressFrame) return;
      progressFrame = requestAnimationFrame(() => {
        progressFrame = 0;
        if (!store.state.scanning || !pendingProgress) return;
        store.set({ progress: { ...store.state.progress, ...pendingProgress } }, "progress");
      });
    }),
    listen("scan-root-changed", (payload) => {
      if (!store.state.payload || payload?.root !== store.state.rootPath) return;
      if (!store.state.stale) store.set({ stale: true }, "stale");
    }),
  ]).catch((error) => {
    bound = null; // allow the next scan to try again
    throw error;
  });
  return bound;
}

/** Turn a payload into store state. Every old node id is invalid afterwards. */
export function applyPayload(payload, scope) {
  const nodes = payload.nodes || [];
  store.state.nodes = nodes; // pathOf below reads these two
  store.state.rootPath = payload.root_path || "";
  const raw = Array.isArray(payload.findings)
    ? payload.findings
    : nodes.flatMap((node, node_id) => (node.r
      ? [{ node_id, rule_id: node.r, tier: node.t, label: node.r, regen: node.g || "", warning: "", source: "snapshot", reclaimable_size: node.s, path: "" }]
      : []));
  const findings = raw.map((finding) => ({
    ...finding,
    path: finding.path || pathOf(finding.node_id),
    mtime: nodes[finding.node_id]?.m || 0,
    can_clean: finding.can_clean !== false,
  }));
  store.state.selected.clear();
  store.set({
    payload,
    findings,
    findingByNode: new Map(findings.map((finding) => [finding.node_id, finding])),
    homePath: payload.home_path || store.state.homePath,
    scanMode: normalizeMode(payload.mode || store.state.scanMode),
    scope: scope || store.state.scope,
    scanning: false,
    progress: null,
    scanError: null,
    stale: false,
    cleaned: false,
    gone: new Set(),
  }, "scan");
}

export const SCOPES = {
  home: () => ({ kind: "home", root: null, profileId: null, name: "Home folder" }),
  disk: () => {
    const { platform, homePath } = store.state;
    const root = platform === "windows" ? (/^[A-Za-z]:/.test(homePath) ? `${homePath.slice(0, 2)}\\` : "C:\\") : "/";
    return { kind: "disk", root, profileId: null, name: "Entire disk" };
  },
  folder: (root) => ({ kind: "folder", root, profileId: null, name: baseName(root) || root }),
  profile: (profile) => ({ kind: "profile", root: null, path: profile.root, profileId: profile.id, name: profile.name }),
};

// Word for word what gui/src-tauri/src/closing.rs answers when it is busy.
const BUSY = {
  scan: "Wait for the scan to finish, then try again.",
  change: "Files are still being cleaned or moved. Try again when that is done.",
  update: "An update is being installed. Try again after CacheReaper restarts.",
  closing: "CacheReaper is closing. Open it again to continue.",
};
const NOT_INSTALLED = "The update was not installed because ";

/** Why files cannot be cleaned or moved right now, or "" when they can. */
export function busyReason() {
  const { scanning, changing, updating, closing } = store.state;
  if (closing?.reason === "quit") return BUSY.closing;
  if (updating) return BUSY.update;
  if (changing) return BUSY.change;
  return scanning ? BUSY.scan : "";
}

/**
 * The sentence to show when a command was only refused because something else is
 * running, or "" for a real failure. Nothing broke, so it is never shown as an error.
 */
export function refusal(error) {
  const text = errorText(error);
  return Object.values(BUSY).includes(text) || text.startsWith(NOT_INSTALLED) ? text : "";
}

/** Run a command that removes or moves files. One at a time, never during a scan or an update. */
export async function changeFiles(work) {
  const reason = busyReason();
  if (reason) throw new Error(reason);
  store.state.changing = true;
  const change = Promise.resolve().then(work).finally(() => { store.state.changing = false; });
  changed = change.catch(() => {}); // the caller reports a failure
  return change;
}

/** A scan that ran during a delete would list what is being removed, so it waits its turn. */
async function waitForChanges() {
  toast("The scan starts when your files have been cleaned or moved.");
  while (store.state.changing) await changed;
}

/**
 * Scan something. Does nothing when a scan is already running.
 * @param {{scope?: object, mode?: "cache"|"whole"|"all", skipAccess?: boolean}} options
 *   scope: one of SCOPES.*(); defaults to the current scope. mode: defaults to the current mode.
 * @returns {Promise<boolean>} true when new results are on screen
 */
export async function startScan({ scope = store.state.scope, mode = store.state.scanMode, skipAccess = false } = {}) {
  // Once a quit or an update is waiting, nothing new starts. The line on screen says why.
  if (store.state.scanning || store.state.closing) return false;
  const chosen = normalizeMode(mode);
  if (!skipAccess && !(await preflight({ scope, mode: chosen }))) return false;
  if (store.state.changing) await waitForChanges();
  if (store.state.scanning || store.state.closing) return false;

  const hadResults = Boolean(store.state.payload);
  const id = newId();
  activeScanId = id;
  pendingProgress = null;
  store.set({
    scanning: true,
    scanError: null,
    progress: {
      phase: "starting", label: PHASES.starting, files: 0, bytes: 0, elapsedMs: 0, cancelling: false,
      root: scope.root || scope.path || "", name: scope.name, mode: chosen,
    },
  }, "scan");

  try {
    await bindEvents();
    const payload = await call("scan_request", {
      request: {
        schema: 2,
        scan_id: id,
        mode: chosen,
        root: scope.profileId ? null : scope.root || null,
        profile_id: scope.profileId || null,
        excluded_paths: [],
        excluded_rules: [],
      },
    });
    activeScanId = null;
    applyPayload(payload, scope);
    return true;
  } catch (error) {
    activeScanId = null;
    const message = errorText(error);
    const cancelled = message.toLowerCase().includes("cancelled");
    const refused = refusal(error);
    store.set({
      scanning: false,
      progress: null,
      scanError: hadResults || cancelled || refused ? null : message,
    }, "scan");
    if (cancelled) toast(hadResults ? "Scan stopped. Your last results are still here." : "Scan stopped.");
    else if (refused) { if (refused !== BUSY.closing) toast(refused); } // closing: the window is about to go
    else {
      console.error(error);
      if (hadResults) toast(`Could not scan ${scope.name}: ${message}`, { tone: "error" });
    }
    return false;
  }
}

/** Scan the same place again in the same mode. */
export function rescan() {
  return startScan({ skipAccess: Boolean(store.state.payload) });
}

export async function cancelScan() {
  if (!activeScanId || store.state.progress?.cancelling) return;
  store.set({ progress: { ...store.state.progress, cancelling: true, label: cancelViewState(true).label } }, "progress");
  try {
    await call("cancel_scan", { scanId: activeScanId });
  } catch (error) {
    console.error(error);
    if (store.state.scanning) {
      store.set({ progress: { ...store.state.progress, cancelling: false } }, "progress");
    }
    toast("Could not stop the scan.", { tone: "error" });
  }
}

/** Ask for a folder and scan it. Resolves false when the person cancels. */
export async function chooseFolder(options = {}) {
  if (store.state.scanning) return false;
  try {
    const picked = await call("pick_folder");
    return picked ? startScan({ ...options, scope: SCOPES.folder(picked) }) : false;
  } catch (error) {
    toast(`Could not open that folder: ${errorText(error)}`, { tone: "error" });
    return false;
  }
}

/** Called before a scan the person asked for. Return false to stop it. */
export function setPreflight(fn) {
  preflight = fn;
}

export const scan = {
  start: startScan, rescan, cancel: cancelScan, chooseFolder, setPreflight, SCOPES, MODES: MODE_DETAILS, listen: bindEvents, busyReason, refusal, changeFiles,
};
