// Turns the folder tree into rectangles for the disk map. Pure: no DOM, no
// store, so node can test it (gui/tests/map.test.mjs).
//
// Block types:
//   frame  a folder drawn as a titled container with its contents inside
//   child  a folder drawn as one tile. The only type counted when a drag box is
//          rolled up to folders
//   file   one large file. `node` is the folder that holds it
//   own    the other files directly in a folder, plus small folders folded into
//          it. Clicking means the folder; never counted in the roll-up
//   rest   items too small to draw. Stands for many, so it is inert
import { squarify } from "../treemap.js";

const MIN_AREA = 190;
const MIN_FRAME = [[84, 54], [92, 58], [104, 66], [120, 76]];
// A known cache is one thing to choose, so it stays whole until it is large.
const MIN_CLAIMED_FRAME = [168, 112];
const HEADER = [24, 21, 19];
const PADDING = [4, 3, 2];
const GAPS = [4, 2, 1];
const MAX_DEPTH = 10;

const at = (table, depth) => table[Math.min(depth, table.length - 1)];

/** Folder id -> its large files, biggest first. */
export function indexFiles(mapFiles = []) {
  const index = new Map();
  for (const file of mapFiles || []) {
    if (!(file.s > 0)) continue;
    const list = index.get(file.p);
    if (list) list.push(file);
    else index.set(file.p, [file]);
  }
  for (const list of index.values()) list.sort((a, b) => b.s - a.s);
  return index;
}

/** What a folder contains, as weighted items. */
function contents(nodes, files, id) {
  const node = nodes[id];
  const items = [];
  for (const child of node.c || []) if (nodes[child].s > 0) items.push({ type: "child", node: child, value: nodes[child].s });
  let loose = node.o || 0;
  for (const file of files.get(id) || []) {
    const value = Math.min(file.s, loose);
    if (value <= 0) break;
    items.push({ type: "file", node: id, file, value });
    loose -= value;
  }
  if (loose > 0) items.push({ type: "own", node: id, value: loose, count: node.k || 0 });
  return items;
}

/** True when opening this folder shows something other than itself. */
export function canOpen(nodes, files, id) {
  return Boolean(nodes[id] && ((nodes[id].c || []).length || files.has(id)));
}

/**
 * A run of folders that each hold just one folder reads as one title,
 * "Data / Library", instead of a box in a box in a box.
 */
function follow(nodes, files, id) {
  const chain = [id];
  let last = id;
  for (let hop = 0; hop < 32; hop += 1) {
    const { c = [], s, r } = nodes[last];
    if (r || c.length !== 1) break;
    const next = c[0];
    if (nodes[next].r || nodes[next].s < s * 0.985 || !canOpen(nodes, files, next)) break;
    chain.push(next);
    last = next;
  }
  return chain;
}

/**
 * @param {{ nodes: object[], files: Map<number, object[]>, root: number, width: number, height: number, inset?: number }} options
 * @returns {{ root: number, width: number, height: number, blocks: object[], byNode: Map<number, object>, drawnUnder: Map<number, number> }}
 *   Blocks are listed parents first, so the last hit is the deepest one.
 */
export function layoutMap({ nodes, files, root, width, height, inset = 0 }) {
  const layout = { root, width, height, blocks: [], byNode: new Map(), drawnUnder: new Map() };
  if (!nodes[root] || width < 8 || height < 8) return layout;
  const { blocks, byNode, drawnUnder } = layout;

  const add = (block) => {
    blocks.push(block);
    if (block.type === "frame" || block.type === "child") for (const id of block.chain || [block.node]) byNode.set(id, block);
    if (block.type !== "child") return;
    let id = block.node;
    for (let hop = 0; id >= 0 && hop < 128; hop += 1) {
      drawnUnder.set(id, (drawnUnder.get(id) || 0) + 1);
      if (id === 0) break;
      id = nodes[id].p;
    }
  };

  /** Items big enough to draw, plus one for everything that is not. */
  const drawable = (id, w, h) => {
    const items = contents(nodes, files, id);
    let total = 0;
    for (const item of items) total += item.value;
    const floor = (total * MIN_AREA) / (w * h);
    const shown = [];
    let value = 0;
    let count = 0;
    const ids = [];
    for (const item of items) {
      if (item.value >= floor) { shown.push(item); continue; }
      if (item.type === "child") ids.push(item.node);
      value += item.value;
      count += item.type === "own" ? item.count : 1;
    }
    if (value > 0) shown.push({ type: "rest", node: id, value, count, ids });
    return shown;
  };

  const fill = (id, box, depth) => {
    const gap = at(GAPS, depth);
    // One gap wider and taller, because every block gives its last gap away.
    const cells = squarify(drawable(id, box.w, box.h), { x: box.x, y: box.y, w: box.w + gap, h: box.h + gap });
    for (const { item, x, y, w, h } of cells) {
      // Whole pixels, so every separation line is equally sharp.
      const left = Math.round(x);
      const top = Math.round(y);
      const block = {
        ...item, depth: depth + 1, x: left, y: top,
        w: Math.round(x + w) - gap - left, h: Math.round(y + h) - gap - top,
      };
      if (block.w < 1 || block.h < 1) continue;
      if (item.type !== "child" || !frame(block, depth)) add(block);
    }
  };

  const frame = (block, depth) => {
    if (depth + 1 >= MAX_DEPTH) return false;
    const [minW, minH] = nodes[block.node].r ? MIN_CLAIMED_FRAME : at(MIN_FRAME, depth);
    if (block.w < minW || block.h < minH || !canOpen(nodes, files, block.node)) return false;
    const chain = follow(nodes, files, block.node);
    const inner = chain[chain.length - 1];
    const head = at(HEADER, depth);
    const pad = at(PADDING, depth);
    const body = { x: block.x + pad, y: block.y + head, w: block.w - pad * 2, h: block.h - head - pad };
    const shown = drawable(inner, body.w, body.h);
    if (!shown.some((item) => item.type === "child" || item.type === "file")) return false;
    add({ ...block, type: "frame", chain, head, body });
    fill(inner, body, depth + 1);
    return true;
  };

  if (canOpen(nodes, files, root)) fill(root, { x: inset, y: inset, w: width - inset * 2, h: height - inset * 2 }, 0);
  else add({ type: "child", node: root, value: nodes[root].s, depth: 1, x: inset, y: inset, w: width - inset * 2, h: height - inset * 2 });
  return layout;
}

/**
 * How much of each folder known caches take: folder id -> { low, medium, high }
 * in bytes. A folder that is itself a cache has no entry.
 */
export function cacheShares(nodes) {
  const shares = new Map();
  const inside = (id) => {
    for (let at = nodes[id].p, hop = 0; at >= 0 && hop < 128; at = nodes[at].p, hop += 1) {
      if (nodes[at].r) return true;
      if (at === 0) break;
    }
    return false;
  };
  nodes.forEach((node, id) => {
    if (!node.r || !node.t || id === 0 || inside(id)) return;
    for (let at = node.p, hop = 0; at >= 0 && hop < 128; at = nodes[at].p, hop += 1) {
      if (!shares.has(at)) shares.set(at, { low: 0, medium: 0, high: 0 });
      shares.get(at)[node.t] += node.s;
      if (at === 0) break;
    }
  });
  return shares;
}

/** Outermost known caches inside any of these folders. `claimed` is every node a rule matched. */
export function cachesInside(nodes, claimed, folders) {
  const out = new Set();
  if (!folders.size) return out;
  for (const id of claimed) {
    let top = id;
    let found = false;
    for (let at = nodes[id].p, hop = 0; id !== 0 && at >= 0 && hop < 128; at = nodes[at].p, hop += 1) {
      if (nodes[at].r) top = at;
      if (folders.has(at)) found = true;
      if (at === 0) break;
    }
    if (found) out.add(top);
  }
  return out;
}

/** The deepest block at a point, or null in a gap. */
export function blockAt(layout, x, y) {
  for (let i = layout.blocks.length - 1; i >= 0; i -= 1) {
    const b = layout.blocks[i];
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return b;
  }
  return null;
}

/** Blocks a box touches. Containers are left out: their contents answer for them. */
export function blocksIn(layout, box) {
  return layout.blocks.filter((b) => b.type !== "frame" && b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y);
}

/** Where a folder is, or the nearest folder above it that is drawn. */
export function blockFor(layout, nodes, id) {
  for (let hop = 0; id > 0 && id !== layout.root && hop < 128; hop += 1) {
    const block = layout.byNode.get(id);
    if (block) return block;
    id = nodes[id].p;
  }
  return null;
}

/** The next block for an arrow key: the closest one that way, favouring a straight line. */
export function neighbour(blocks, from, direction) {
  if (!from) return blocks.reduce((best, b) => (!best || b.value > best.value ? b : best), null);
  const across = direction === "left" || direction === "right";
  const forward = direction === "right" || direction === "down";
  const span = (b) => (across ? [b.x, b.x + b.w, b.y, b.y + b.h] : [b.y, b.y + b.h, b.x, b.x + b.w]);
  const [a0, a1, c0, c1] = span(from);
  let best = null;
  let score = Infinity;
  for (const block of blocks) {
    if (block === from) continue;
    const [b0, b1, d0, d1] = span(block);
    const distance = forward ? b0 - a1 : a0 - b1;
    if (distance < -1) continue;
    const overlap = Math.min(c1, d1) - Math.max(c0, d0);
    const value = distance + (overlap > 0 ? 0 : 1e4 - overlap) + Math.abs((c0 + c1) / 2 - (d0 + d1) / 2) * 0.05;
    if (value < score) { score = value; best = block; }
  }
  return best;
}
