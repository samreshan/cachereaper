// Helpers over the flat node array. Same behaviour as 2.1.
//
// Node: { n name, p parent id, c child ids, s bytes, o bytes of files directly
// here, f file count, m newest mtime (unix s), u unreadable, t tier, r rule id,
// g how to restore, k small folders folded into `o` }. Node 0 is the root.
import { store } from "./store.js";

const nodes = () => store.state.nodes;

export const nameOf = (i) => nodes()[i].n;
export const sizeOf = (i) => nodes()[i].s;
export const ruleOf = (i) => nodes()[i].r || null;
export const childrenOf = (i) => nodes()[i].c || [];
export const parentOf = (i) => (i === 0 ? -1 : nodes()[i].p);

/** Nearest node at or above `index` that a rule claimed, or null. */
export function claimedAncestor(index) {
  let current = index;
  while (current >= 0) {
    if (ruleOf(current)) return current;
    if (current === 0) break;
    current = nodes()[current].p;
  }
  return null;
}

export function pathOf(index) {
  const root = store.state.rootPath;
  const parts = [];
  let i = index;
  while (i > 0) {
    parts.push(nameOf(i));
    i = nodes()[i].p;
  }
  if (!parts.length) return root;
  const separator = root.includes("\\") ? "\\" : "/";
  return `${root.replace(/[\\/]+$/, "")}${separator}${parts.reverse().join(separator)}`;
}

/** Ids from the root down to `index`, inclusive. */
export function ancestry(index) {
  const chain = [];
  let i = index;
  while (i >= 0) {
    chain.push(i);
    if (i === 0) break;
    i = nodes()[i].p;
  }
  return chain.reverse();
}

/** True when `a` is `b` itself or one of its ancestors. */
export function covers(a, b) {
  let i = b;
  let hops = 0;
  while (i >= 0 && hops < 128) {
    if (i === a) return true;
    if (i === 0) return false;
    i = nodes()[i].p;
    hops += 1;
  }
  return false;
}

/** True when this node, or a folder around it, was cleaned since the scan. */
export function isGone(index, gone = store.state.gone) {
  if (!gone.size) return false;
  for (let i = index, hops = 0; i >= 0 && hops < 128; i = nodes()[i].p, hops += 1) {
    if (gone.has(i)) return true;
    if (i === 0) break;
  }
  return false;
}

/** Tier of this node or its nearest claimed ancestor. */
export function inheritedTier(index) {
  let i = index;
  let hops = 0;
  while (i > 0 && hops < 64) {
    if (nodes()[i].t) return nodes()[i].t;
    i = nodes()[i].p;
    hops += 1;
  }
  return nodes()[0]?.t || null;
}

/** The selected node covering `index`, or null. */
export function selectedAncestor(index) {
  const { selected } = store.state;
  let i = index;
  let hops = 0;
  while (i >= 0 && hops < 128) {
    if (selected.has(i)) return i;
    if (i === 0) return null;
    i = nodes()[i].p;
    hops += 1;
  }
  return null;
}

/**
 * Roll drawn leaves up to the largest fully covered folders. Dragging a box over
 * a node_modules hits hundreds of small cells; the user means the folder.
 * @param {Iterable<number>} leaves   drawn "child" cells inside the box
 * @param {number} current            node the map is showing
 * @param {Map<number, number>} drawnUnder  node -> number of drawn leaves below it
 * @returns {Set<number>}
 */
export function collapseToFolders(leaves, current, drawnUnder) {
  const covered = new Map();
  for (const leaf of leaves) {
    let i = leaf;
    let hops = 0;
    while (i >= 0 && hops < 128) {
      covered.set(i, (covered.get(i) || 0) + 1);
      if (i === current || i === 0) break;
      i = nodes()[i].p;
      hops += 1;
    }
  }
  const out = new Set();
  for (const leaf of leaves) {
    let best = leaf;
    let i = leaf;
    let hops = 0;
    while (i !== current && i !== 0 && hops < 128) {
      const parent = nodes()[i].p;
      if (parent === current || parent < 0) break;
      if (covered.get(parent) !== drawnUnder.get(parent)) break;
      best = parent;
      i = parent;
      hops += 1;
    }
    out.add(best);
  }
  return out;
}

export const tree = {
  nameOf, sizeOf, ruleOf, childrenOf, parentOf, claimedAncestor, pathOf, ancestry, covers, isGone, inheritedTier, selectedAncestor, collapseToFolders,
};
