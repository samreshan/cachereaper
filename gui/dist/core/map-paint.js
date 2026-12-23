// Draws a laid out disk map. Canvas only; names go through fillText, never HTML.
import { inkOn } from "./map-color.js";

const FAMILY = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
const FACES = {
  head0: `600 12px ${FAMILY}`, head1: `600 11px ${FAMILY}`, size: `400 11px ${FAMILY}`,
  small: `500 11px ${FAMILY}`, medium: `600 13px ${FAMILY}`, large: `600 15px ${FAMILY}`, figure: `400 13px ${FAMILY}`,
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

/** Shorten to fit, or "" when fewer than three letters would survive. */
function fit(ctx, face, text, room) {
  if (widthOf(ctx, face, text) <= room) return text;
  let low = 0;
  let high = Math.min(text.length, Math.ceil(room / 3));
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (widthOf(ctx, face, `${text.slice(0, middle)}…`) <= room) low = middle;
    else high = middle - 1;
  }
  return low < 3 ? "" : `${text.slice(0, low).trimEnd()}…`;
}

export function roundRect(ctx, x, y, w, h, radius) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  if (r < 0.5) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function radiusOf(block, outer) {
  if (block.depth === 1) return Math.max(5, outer);
  return block.type === "frame" ? 6 : Math.min(4, Math.min(block.w, block.h) / 5);
}

/**
 * @param {CanvasRenderingContext2D} ctx already scaled for the display
 * @param {{ layout: object, paint: object, text: (block) => {name: string, size: string}, corner?: {w: number, h: number}|null, radius?: number }} options
 *   corner: space at the top left that labels must leave free (window buttons)
 */
export function paintMap(ctx, { layout, paint, text, corner = null, radius = 8 }) {
  const { colors } = paint;
  ctx.fillStyle = colors.base;
  ctx.fillRect(0, 0, layout.width, layout.height);
  ctx.textBaseline = "alphabetic";

  const label = (face, value, x, y, room, alpha, align = "left") => {
    const shown = fit(ctx, face, value, room);
    if (!shown) return 0;
    ctx.font = FACES[face];
    ctx.globalAlpha = alpha;
    ctx.textAlign = align;
    ctx.fillText(shown, x, y);
    return widthOf(ctx, face, shown);
  };

  for (const block of layout.blocks) {
    const { x, y, w, h } = block;
    const fill = paint.fill(block);
    ctx.globalAlpha = 1;
    ctx.fillStyle = fill;
    roundRect(ctx, x, y, w, h, radiusOf(block, radius));
    ctx.fill();

    // A plain folder with caches inside fills up from the bottom by their share.
    const levels = paint.levels(block);
    if (levels) {
      ctx.save();
      ctx.clip();
      const labelled = w >= 44 && h >= 19;
      let floor = y + h;
      for (const [tier, share] of levels) {
        let next = floor - Math.max(1, Math.round(h * share));
        // Do not draw an edge through the words.
        if (labelled && next > y + 4 && next < y + 36) next = next < y + 18 || h < 44 ? y + 4 : y + 36;
        next = Math.min(floor, next);
        ctx.fillStyle = colors[tier];
        ctx.fillRect(x, next, w, floor - next);
        floor = next;
      }
      ctx.restore();
    }

    const ink = inkOn(fill);
    let left = x + (block.depth === 1 ? 9 : 7);
    if (corner && x < corner.w && y < corner.h) left = Math.max(left, corner.w);
    const right = x + w - (block.depth === 1 ? 9 : 7);

    if (block.type === "frame") {
      ctx.fillStyle = ink;
      const face = block.depth === 1 ? "head0" : "head1";
      const base = y + Math.round(block.head / 2) + 4;
      const { name, size } = text(block);
      const sizeWidth = widthOf(ctx, "size", size);
      const room = right - left - sizeWidth - 10;
      // The name matters more than the size.
      const both = room > 40 && (w > 170 || widthOf(ctx, face, name) <= room);
      const used = label(face, name, left, base, both ? room : right - left, 0.92);
      if (used && both) label("size", size, right, base, sizeWidth + 1, 0.62, "right");
      continue;
    }

    // Light along the top edge, on tiles large enough to look solid.
    if (w > 26 && h > 18 && block.type !== "rest") {
      ctx.fillStyle = colors.edge;
      ctx.fillRect(x + 4, y, w - 8, 1);
    }
    if (w < 44 || h < 19) continue;
    ctx.fillStyle = ink;
    const { name, size } = text(block);
    const quiet = block.type === "rest" || block.type === "own";
    const big = !quiet && w > 150 && h > 84;
    const face = big ? (w > 250 && h > 150 ? "large" : "medium") : "small";
    const line = face === "large" ? 19 : face === "medium" ? 17 : 14;
    const base = y + (big ? line + 5 : h < 26 ? Math.round(h / 2) + 4 : 16);
    const inset = big ? 4 : 0;
    const used = label(face, name, left + inset, base, right - left - inset, quiet ? 0.6 : 0.9);
    if (used && h > base - y + line + 2 && widthOf(ctx, big ? "figure" : "size", size) <= right - left - inset) label(big ? "figure" : "size", size, left + inset, base + line, right - left - inset, quiet ? 0.5 : 0.64);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";
}
