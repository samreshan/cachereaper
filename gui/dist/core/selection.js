// What is chosen for cleaning. Same rules as 2.1, plus findings the backend
// marks can_clean:false can never be chosen.
import { referenceRootFor } from "../profiles.js";
import { store } from "./store.js";
import { claimedAncestor, isGone, nameOf, parentOf, pathOf, ruleOf, selectedAncestor, sizeOf } from "./tree.js";

const slashes = (path) => String(path || "").replace(/\\/g, "/").replace(/\/+$/, "");
function insideHome(path) {
  const home = slashes(store.state.homePath);
  return !home || slashes(path) === home || slashes(path).startsWith(`${home}/`);
}

/**
 * Which node a click on `index` would select, or why it cannot be.
 * @returns {{ id: number|null, reason: null|"personal"|"gone"|"outside"|"guarded"|"reference", root?: string }}
 */
export function resolve(index) {
  const { nodes, findingByNode, config } = store.state;
  // Only rule findings, or things inside one, can be chosen, in every scan mode.
  const id = nodes[index] ? claimedAncestor(index) : null;
  if (id === null) return { id: null, reason: "personal" };
  if (isGone(id)) return { id: null, reason: "gone" };
  // The backend refuses reference folders too, so ask about them first.
  const path = pathOf(id);
  const root = referenceRootFor(path, config?.reference_roots);
  if (root) return { id: null, reason: "reference", root };
  if (findingByNode.get(id)?.can_clean === false) return { id: null, reason: insideHome(path) ? "guarded" : "outside" };
  return { id, reason: null };
}

/** Sentence for a blocked item, for tooltips. Empty when it can be selected. */
export function blockedReason(index) {
  const { reason, root } = resolve(index);
  if (reason === "personal") return "This is not a known cache, so it can only be viewed.";
  if (reason === "gone") return "Already cleaned. Scan again to update the list.";
  if (reason === "outside") return "Outside your home folder. View only.";
  if (reason === "guarded") return "CacheReaper never removes this one. View only.";
  if (reason === "reference") return `Protected by reference folder ${root}`;
  return "";
}

// Keeps the set free of overlaps, so the total never counts a byte twice. The
// outermost folder always wins, so everything can go in first and whatever sits
// inside another chosen folder come out after, one walk up the tree each.
function addSilently(indices) {
  const { selected } = store.state;
  let added = false;
  for (const index of indices) {
    const { id } = resolve(index);
    if (id === null || selectedAncestor(id) !== null) continue;
    selected.add(id);
    added = true;
  }
  if (added) for (const id of selected) if (id !== 0 && selectedAncestor(parentOf(id)) !== null) selected.delete(id);
  return added;
}

export const selection = {
  resolve,
  blockedReason,
  canSelect: (index) => resolve(index).id !== null,
  has: (index) => store.state.selected.has(index),
  get size() { return store.state.selected.size; },
  ids: () => [...store.state.selected],

  add(index) {
    if (addSilently([index])) store.emit("selection");
  },
  remove(index) {
    if (store.state.selected.delete(index)) store.emit("selection");
  },
  toggle(index) {
    // Clicking anything inside a chosen folder lets go of that folder.
    const id = store.state.selected.has(index) ? index : resolve(index).id;
    if (id === null) return;
    if (store.state.selected.has(id)) selection.remove(id);
    else selection.add(id);
  },
  /** Add or remove many with a single update. */
  setMany(indices, on) {
    const { selected } = store.state;
    if (on) addSilently(indices);
    else for (const index of indices) selected.delete(index);
    store.emit("selection");
  },
  /** Replace the whole selection. */
  replace(indices) {
    store.state.selected.clear();
    selection.setMany(indices, true);
  },
  clear() {
    if (!store.state.selected.size) return;
    store.state.selected.clear();
    store.emit("selection");
  },
  /** "all" | "some" | "none" for a group checkbox. Blocked ids are ignored. */
  stateOf(indices) {
    let on = 0;
    let total = 0;
    for (const index of indices) {
      if (store.state.selected.has(index)) { on += 1; total += 1; }
      else if (resolve(index).id !== null) total += 1;
    }
    return on === 0 ? "none" : on === total ? "all" : "some";
  },
  /**
   * What can be cleaned safely: safe tier, allowed, not protected, never counted
   * twice, and never more than the scan measured. The Overview and the sidebar share it.
   */
  safe() {
    const { findings: all, payload, nodes, cleaned } = store.state;
    if (cleaned) return { findings: [], bytes: 0 }; // some of it is gone, and only a scan knows what is left
    const open = all.filter((f) => f.tier === "low" && !f.excluded && resolve(f.node_id).id === f.node_id);
    const ids = new Set(open.map((f) => f.node_id));
    const findings = open.filter((f) => {
      for (let i = f.node_id; i > 0;) { i = parentOf(i); if (ids.has(i)) return false; }
      return true;
    });
    const stats = payload?.stats || {};
    const total = Number(stats.volume_capacity) || 0;
    const limit = total ? Math.min(total - Math.min(total, Number(stats.volume_free) || 0), nodes[0]?.s ?? Infinity) : Infinity;
    return { findings, bytes: Math.min(limit, findings.reduce((sum, f) => sum + (Number(f.reclaimable_size) || 0), 0)) };
  },
  /** { bytes, count, high, unclassified } */
  stats() {
    const { selected, nodes } = store.state;
    let bytes = 0;
    let high = 0;
    let unclassified = 0;
    for (const id of selected) {
      bytes += sizeOf(id);
      if (!ruleOf(id)) unclassified += 1;
      if (nodes[id].t === "high") high += 1;
    }
    return { bytes, count: selected.size, high, unclassified };
  },
  /** Phrase the user must type before cleaning, or null when a plain confirm is enough. */
  requiredPhrase() {
    const { high, unclassified } = selection.stats();
    if (high > 0) return "delete high risk";
    if (unclassified > 0) return "delete unclassified";
    return null;
  },
  /** Exact argument for `delete_targets`. */
  targets() {
    const { selected, nodes, findingByNode } = store.state;
    return [...selected].map((id) => {
      const finding = findingByNode.get(id);
      return {
        path: pathOf(id),
        rule_id: ruleOf(id),
        tier: nodes[id].t || null,
        expect_name: nameOf(id),
        size: sizeOf(id),
        label: finding?.label || "",
        regen: finding?.regen || nodes[id].g || "",
      };
    });
  },
};
