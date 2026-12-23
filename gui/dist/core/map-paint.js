// Draws a laid out disk map. Canvas only; names go through fillText, never HTML.
import { inkOn } from "./map-color.js";

const FAMILY = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const FACES = {
  small: `500 11px ${FAMILY}`, medium: `600 13px ${FAMILY}`, region: `600 15px ${FAMILY}`, figure: `400 13px ${FAMILY}`,
};

const widths = new Map();
function widthOf(ctx, face, text) {
  const key = `${face}\n${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    if (widths.size > 20000) widths.clear();
    ctx.font = FACES[face];
    width = ctx.measureText(text).width;
    widths.set(key, width);
  }
  return width;
}

/**
 * The text if it fits. With `least`, it may be shortened in the middle to that
 * many letters or more: names differ at the end as often as at the start.
 */
function fit(ctx, face, text, room, least = 0) {
  if (widthOf(ctx, face, text) <= room) return text;
  if (!least) return "";
  const letters = Array.from(text);
  const cut = (keep) => {
    const tail = Math.floor(keep * 0.45);
    return `${letters.slice(0, keep - tail).join("").replace(/[\s._-]+$/, "")}…${letters.slice(letters.length - tail).join("").replace(/^[\s._-]+/, "")}`;
  };
  let low = least - 1;
  let high = Math.min(letters.length - 2, Math.ceil(room / 3));
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (widthOf(ctx, face, cut(middle)) <= room) low = middle;
    else high = middle - 1;
  }
  return low < least ? "" : cut(low);
}

/** Adds a rectangle to the path. `radius` is one number, or [top left, top right, bottom right, bottom left]. */
export function roundRect(ctx, x, y, w, h, radius) {
  const limit = Math.max(0, Math.min(w, h) / 2);
  const [a, b, c, d] = (Array.isArray(radius) ? radius : [radius, radius, radius, radius]).map((r) => Math.max(0, Math.min(r, limit)));
  ctx.beginPath();
  if (a + b + c + d < 0.5) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + a, y);
  ctx.arcTo(x + w, y, x + w, y + h, b);
  ctx.arcTo(x + w, y + h, x, y + h, c);
  ctx.arcTo(x, y + h, x, y, d);
  ctx.arcTo(x, y, x + w, y, a);
  ctx.closePath();
}

/** Corners of a block: square, except where it meets a rounded corner of the whole map. */
export function radiusOf(block, outer, { width, height }) {
  const left = block.x <= 0;
  const top = block.y <= 0;
  const right = block.x + block.w >= width;
  const bottom = block.y + block.h >= height;
  return [top && left, top && right, bottom && right, bottom && left].map((meets) => (meets ? outer : 0));
}

/** Rounds to whole device pixels, whatever the display scale. */
export function pixels(ctx) {
  const scale = ctx.getTransform().a || 1;
  return (value) => Math.round(value * scale) / scale;
}

/** The part of a block that carries colour: all of it but its own dividing lines. */
export function faceOf(block, snap) {
  const x = snap(block.x);
  const y = snap(block.y);
  const [right, bottom] = block.seam || [0, 0];
  return { x, y, w: Math.max(0, snap(block.x + block.w) - x - snap(right)), h: Math.max(0, snap(block.y + block.h) - y - snap(bottom)) };
}

/**
 * @param {CanvasRenderingContext2D} ctx already scaled for the display
 * @param {{ layout: object, paint: object, text: (block) => {name: string, size: string, note?: string}, avoid?: {x: number, y: number, w: number, h: number}[] }} options
 *   avoid: places that labels must leave free (window buttons, a floating bar)
 * @returns {Map<object, object>} the words on each tile, for writeLabel()
 */
export function paintMap(ctx, { layout, paint, text, avoid = [] }) {
  const { colors } = paint;
  const snap = pixels(ctx);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colors.base;
  ctx.fillRect(0, 0, layout.width, layout.height);
  const words = new Map();
  const least = regionOf(layout);
  let owed = null; // a top folder whose name did not go on its first tile
  const holders = new Map(); // corner -> the innermost large folder that starts there
  for (const block of layout.blocks) {
    if (block.type === "frame") {
      if (block.w * block.h >= least) holders.set(`${block.x},${block.y}`, block);
      continue;
    }
    const face = faceOf(block, snap);
    const { x, y, w, h } = face;
    const fill = paint.fill(block);

    // Its lines. The wide ones between top folders are the base colour showing.
    const thin = block.seam.map((width) => width === 1);
    const right = thin[0] ? snap(block.x + block.w) : x + w;
    const bottom = thin[1] ? snap(block.y + block.h) : y + h;
    ctx.fillStyle = paint.seam(fill);
    if (thin[0]) ctx.fillRect(x + w, y, right - x - w, bottom - y);
    if (thin[1]) ctx.fillRect(x, y + h, right - x, bottom - y - h);
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);

    const { lines, named } = labelFor(ctx, { block, face, text, paint, avoid, least, holder: holders.get(`${block.x},${block.y}`), owed: owed === block.top });
    if (named !== undefined) owed = named ? null : block.top;
    if (!lines) continue;
    const label = { ink: inkOn(fill), lines };
    words.set(block, label);
    writeLabel(ctx, label);
  }
  return words;
}

/** Always at full strength: inkOn() leaves no room to fade. Weight and size set the order. */
export function writeLabel(ctx, { ink, lines }) {
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = ink;
  for (const line of lines) {
    ctx.font = FACES[line.face];
    ctx.fillText(line.text, line.x, line.y);
  }
}

// Smallest folder, in square pixels, that always carries its name. On a small map, a fiftieth of it.
const REGION = 24000;
const regionOf = ({ width, height }) => Math.min(REGION, (width * height) / 50);
const PAD = { small: 8, medium: 10, region: 10 };
const RISE = { small: 9, medium: 11, region: 13 };

/**
 * Few words. A large top folder is named once, on its first tile. Below that,
 * tiles are named by size: the larger ones shortened if need be, small ones only
 * where the whole name fits, strips never.
 *
 * A plain folder's name alone never goes on a tile whose colour is a risk tier:
 * "Projects" on green says that the projects are safe to delete. There it reads
 * "Projects › target", or moves to the folder's first grey tile.
 * @returns {{ lines: object[]|null, named?: boolean }} `named`: whether the top folder has its name now
 */
function labelFor(ctx, { block, face, text, paint, avoid, least, holder, owed }) {
  const { top } = block;
  const graded = paint.graded(block);
  const corner = block.x === top.x && block.y === top.y && top.w * top.h >= least;
  if (corner && block !== top && graded && !paint.key(top)) {
    const path = place(pathFor(ctx, face, text(top).name, text(block)), face, ctx, avoid);
    return { lines: path || place(nameFor(ctx, block, face, text, false), face, ctx, avoid), named: Boolean(path) };
  }
  const first = corner || (owed && !graded);
  let own = first && block === top ? [] : nameFor(ctx, block, face, text, first);
  // A folder deeper down lends its name to a first tile that has none to show.
  if (!own.length && !first && holder && (!graded || paint.key(holder))) own = nameFor(ctx, { ...block, type: "frame", node: holder.node, chain: holder.chain }, face, text, true);
  const region = first ? regionFor(ctx, face, text(top), block === top) : [];
  // Short of room, the folder's name matters more than the tile's.
  const lines = place([...region, ...own], face, ctx, avoid) || (region.length && own.length ? place(region, face, ctx, avoid) : null);
  return owed ? { lines, named: Boolean(lines && region.length) } : { lines };
}

/** "Projects › target", in one size and only whole. On a narrow tile it wraps after the arrow. */
function pathFor(ctx, { w, h }, folder, { name, note }) {
  if (w < 56 || h < 32 || RAW.test(name)) return [];
  const shown = `${folder} › ${name}`;
  const room = (style) => w - PAD[style] * 2;
  const face = ["medium", "small"].find((style) => fit(ctx, style, shown, room(style)));
  if (face) return [{ face, text: shown }, ...noteFor(ctx, { w, h }, note)];
  const rows = [`${folder} ›`, name];
  return h > 52 && rows.every((row) => fit(ctx, "small", row, room("small"))) ? [...rows.map((row) => ({ face: "small", text: row })), ...(h > 72 ? noteFor(ctx, { w, h }, note) : [])] : [];
}

const noteFor = (ctx, { w, h }, note) => (note && h > 52 && widthOf(ctx, "small", note) <= w - 20 ? [{ face: "small", text: note }] : []);

// Device ids, UUIDs and hashes. They need a letter and a digit, so dates and words are left alone.
const RAW = /(^|\/ )(?=[^/]*\d)(?=[^/]*[a-f])([0-9a-f]{12,}|[0-9a-f]{6,}(-[0-9a-f]{4,})+)$/i;

function regionFor(ctx, { w, h }, { name, size }, whole) {
  if (w < 56 || h < 32) return [];
  const face = ["region", "medium"].find((style) => fit(ctx, style, name, w - PAD.region * 2)) || "small";
  const shown = fit(ctx, face, name, face === "small" ? w - PAD.small - 5 : w - PAD.region * 2, 10);
  if (!shown) return [];
  return [{ face, text: shown }, ...(whole && h > 72 && widthOf(ctx, "figure", size) <= w - 20 ? [{ face: "figure", text: size }] : [])];
}

function nameFor(ctx, block, { w, h }, text, below) {
  const quiet = block.type === "rest" || block.type === "own";
  const area = w * h;
  if (w < 48 || h < 40 || area < (quiet ? 15000 : 3600)) return [];
  const { name, size, note } = text(block);
  // "4f" says nothing at a glance; the hover card has it. "uv" does.
  if (!name || (block.depth > 1 && /^(.|[0-9a-f]{2})$/i.test(name)) || RAW.test(name)) return [];
  let face = quiet || below || area < 15000 || w < 120 ? "small" : "medium";
  let shown = fit(ctx, face, name, w - PAD[face] * 2);
  if (!shown) {
    face = "small";
    shown = fit(ctx, face, name, w - PAD.small - 5, area >= 9000 ? 14 : 0);
  }
  if (!shown) return [];
  const figure = !quiet && !below && area >= 15000 && w >= 120 && h > 72 && widthOf(ctx, "figure", size) <= w - 20;
  return [{ face, text: shown }, ...(figure ? [{ face: "figure", text: size }] : []), ...noteFor(ctx, { w, h }, note)];
}

/** Stack the lines at the top left, moved down past anything in `avoid`. Null when they do not fit. */
function place(rows, { x, y, w, h }, ctx, avoid) {
  if (!rows.length) return null;
  const pad = PAD[rows[0].face];
  let start = y + pad - 1;
  for (let pass = 0; pass <= avoid.length; pass += 1) {
    let base = start;
    const lines = rows.map(({ face, text }, i) => {
      base += i ? (face === "figure" ? 19 : rows[0].face === "small" ? 16 : 20) : RISE[face];
      return { face, text, x: x + pad, y: base };
    });
    const width = Math.max(...lines.map((line) => widthOf(ctx, line.face, line.text)));
    const block = avoid.find((a) => x + pad < a.x + a.w && x + pad + width > a.x && start < a.y + a.h && base + 4 > a.y);
    if (!block) return base + 6 < y + h ? lines : null;
    start = block.y + block.h + 8;
  }
  return null;
}
