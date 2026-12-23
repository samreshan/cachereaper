// What is chosen for cleaning. Same rules as 2.1, plus findings the backend
// marks can_clean:false can never be chosen.
import { referenceRootFor } from "../profiles.js";
import { store } from "./store.js";
import { claimedAncestor, covers, nameOf, pathOf, ruleOf, sizeOf } from "./tree.js";

/**
 * Which node a click on `index` would select, or why it cannot be.
 * @returns {{ id: number|null, reason: null|"personal"|"outside"|"reference", root?: string }}
 */
export function resolve(index) {
  const { scanMode, nodes, findingByNode, config } = store.state;
  if (!nodes[index]) return { id: null, reason: "personal" };
  let id = index;
  // Whole and All show personal files as read-only. Only rule findings, or
  // things inside one, can be chosen there.
  if (scanMode !== "cache") {
    const claimed = claimedAncestor(index);
    if (claimed === null) return { id: null, reason: "personal" };
    id = claimed;
  }
  const claimed = claimedAncestor(id);
  if (claimed !== null && findingByNode.get(claimed)?.can_clean === false) return { id: null, reason: "outside" };
  const root = referenceRootFor(pathOf(id), config?.reference_roots);
  if (root) return { id: null, reason: "reference", root };
  return { id, reason: null };
}

/** Sentence for a blocked item, for tooltips. Empty when it can be selected. */
export function blockedReason(index) {
  const { reason, root } = resolve(index);
  if (reason === "personal") return "This is not a known cache, so it can only be viewed.";
  if (reason === "outside") return "Outside your home folder. Review only.";
  if (reason === "reference") return `Protected by reference folder ${root}`;
  return "";
}

// Keeps the set free of overlaps, so the total never counts a byte twice.
function addSilently(index) {
  const { id } = resolve(index);
  if (id === null) return false;
  const { selected } = store.state;
  for (const existing of [...selected]) {
    if (covers(existing, id)) return false;
    if (covers(id, existing)) selected.delete(existing);
  }
  selected.add(id);
  return true;
}

export const selection = {
  resolve,
  blockedReason,
  canSelect: (index) => resolve(index).id !== null,
  has: (index) => store.state.selected.has(index),
  get size() { return store.state.selected.size; },
  ids: () => [...store.state.selected],

  add(index) {
    if (addSilently(index)) store.emit("selection");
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
    for (const index of indices) {
      if (on) addSilently(index);
      else selected.delete(index);
    }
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
