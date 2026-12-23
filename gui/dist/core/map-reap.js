// The moment after a clean: blocks that were just removed flash bone once, let a
// few pixels go and drain to the grey that is already drawn under them. Pure:
// the caller owns the clock and the canvas.

export const BONE = "#fef9e2";
export const FLASH_MS = 190;
const DRAIN_MS = 560;
const FALL_MS = 820;
const LATE_MS = 180;
export const REAP_MS = FLASH_MS + LATE_MS + FALL_MS;
const CELL = 4; // the reaper's own pixels, near enough
const MAX_CHIPS = 24;

/**
 * @param {{x: number, y: number, w: number, h: number, fill: string}[]} tiles where they are and the colour they had
 * @returns {{ tiles: object[], chips: {x: number, y: number, far: number, late: number, fill: string}[] }}
 */
export function planReap(tiles, random = Math.random) {
  const pick = (from, to) => from + Math.floor(random() * (to - from + 1));
  const chips = [];
  const large = tiles.filter((t) => t.w >= CELL * 5 && t.h >= CELL * 5).sort((a, b) => b.w * b.h - a.w * a.h);
  for (const tile of large) {
    const count = Math.min(10, Math.max(3, Math.round((tile.w * tile.h) / 1500)), MAX_CHIPS - chips.length);
    for (let i = 0; i < count; i += 1) {
      chips.push({
        x: tile.x + pick(0, Math.floor(tile.w / CELL) - 1) * CELL, y: tile.y + pick(0, Math.floor(tile.h / CELL) - 1) * CELL,
        far: pick(6, 14), late: random() * LATE_MS, fill: tile.fill,
      });
    }
  }
  return { tiles, chips };
}

/** How solid the bone is `ms` after the start: full once, then gone. */
export function boneAt(ms) {
  if (ms < FLASH_MS) return 1;
  const left = Math.max(0, 1 - (ms - FLASH_MS) / DRAIN_MS);
  return left * left;
}

/** Draw over the finished map. Returns false when there is nothing left to draw. */
export function drawReap(g, { tiles, chips }, ms, strength = 1) {
  if (ms >= REAP_MS) return false;
  const bone = boneAt(ms) * strength;
  if (bone > 0) {
    g.globalAlpha = bone;
    g.fillStyle = BONE;
    for (const { x, y, w, h } of tiles) g.fillRect(x, y, w, h);
  }
  g.globalAlpha = 1;
  for (const chip of chips) {
    const part = (ms - FLASH_MS - chip.late) / FALL_MS;
    if (part < 0 || part >= 1) continue;
    g.fillStyle = chip.fill;
    g.fillRect(chip.x, chip.y + Math.floor(part * part * chip.far) * CELL, CELL, CELL);
  }
  return true;
}
