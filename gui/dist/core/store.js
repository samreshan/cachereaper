// One plain object and a list of listeners.
//
// `change` tells listeners what moved:
//   "scan"      payload, nodes, findings, scanning, scanError, scope
//   "progress"  progress only; fires often while scanning
//   "selection" selected
//   "theme"     theme, dark
//   "config"    config
//   "view"      view (shell only)
//   "stale"     stale: files changed on disk since the scan
//   "gone"      gone: cleaned items, once the receipt has been closed
//   "closing"   closing

const listeners = new Set();

export const store = {
  state: {
    payload: null,          // last scan payload, or null before the first scan
    nodes: [],              // payload.nodes
    findings: [],           // payload.findings, each with path, mtime and can_clean filled in
    findingByNode: new Map(), // node id -> finding
    rootPath: "",
    homePath: "",
    scanMode: "whole",      // cache | whole | all
    scope: { kind: "home", root: null, profileId: null, name: "Home folder" },
    scanning: false,
    progress: null,         // { phase, label, files, bytes, elapsedMs, cancelling, root, mode }
    scanError: null,        // message when a scan failed and there is nothing to show
    stale: false,
    cleaned: false,         // something was cleaned since the scan, so its totals are too high
    gone: new Set(),        // node ids removed since the scan, for certain
    closing: null,          // { reason: "quit" | "update", activity } while the backend holds one back
    changing: false,        // files are being cleaned or moved; see core/scan.js
    updating: false,        // an update is being installed and will restart the app
    config: null,
    theme: "system",        // system | light | dark (the preference)
    dark: false,            // what is on screen
    view: "overview",
    selected: new Set(),    // node ids
    platform: "macos",      // macos | windows | linux
    chrome: { platform: "macos", glass: "none" },
    version: "",
  },

  set(patch, change) {
    Object.assign(store.state, patch);
    store.emit(change);
  },

  /** Tell listeners something moved after mutating state in place. */
  emit(change) {
    for (const fn of [...listeners]) {
      try {
        fn(change, store.state);
      } catch (error) {
        console.error(error);
      }
    }
  },

  /** @returns {() => void} unsubscribe */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
