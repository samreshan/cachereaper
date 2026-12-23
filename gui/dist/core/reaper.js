// The reaper himself: a 32x33 pixel character, his moods, and the pixels he
// lifts off things. No imports on purpose, the landing site ships this same file
// next to css/reaper.css. Every pose is whole cells of assets/reaper.svg's grid:
// frames only move rows, move or redraw the eyes, or add loose cells.

const NS = "http://www.w3.org/2000/svg";

export const GRID = { width: 32, height: 33 };
/** The five colours of the original art, by the letter used in ART. */
export const PALETTE = { "#": "#230f0c", r: "#ea1d1f", R: "#fe2d28", t: "#e4c09a", o: "#fef9e2" };
/** How far, in cells, any frame may reach outside the 32x33 box. */
export const OVERHANG = 4;

/** assets/reaper.svg, one letter per cell. */
export const ART = [
  ".................######.........",
  "...............##rRRRR###.......",
  ".............##rRRRRRRRRR#......",
  "............#rrRRRRRRRRRRR#.....",
  "...........#rrRRRRRRRRRRRRR#....",
  "...........#rrRRRRRR#####rRR#...",
  "..........#rrRRRRR###ttt##rR#...",
  "..........#rrRRRR##tooooot##r#..",
  ".........#rrrRRR##ooooooooo###..",
  ".........#rrrRR##to##ooo##ot#r#.",
  ".........#rrRR##to###ooo##oo###.",
  "........#rrrRR##oo###ooo##oo##r#",
  "........#rrrrR##ooo##ooo##oo##r#",
  "........#rrrrR##toooooooooot##r#",
  ".......#rrrrrrR##tooooooooo###r#",
  ".......#rrrrrrrR##toooooot###r#.",
  "......#rrrrrrrrrR###oooo###rr#..",
  "......#rrrrrrrrrrRR###oo#rR##...",
  ".....#rrrrrrrrrrrrrrr#o#rrr##...",
  ".....#rrrrrrrrrrrrrrr##rrrrr#...",
  "....#rrrrrrrrrrrrrrrrrrrrrrrr#..",
  "...##rrrrrrrrrrrrrrrrrrrrrrrr#..",
  "...#rrrrrrrrrrrrrrrrrrrrrrrrr#..",
  "..#rrrrrrrrrrrrrrrrrrrrrrrrrrr#.",
  ".#rrrrrrrrrrrrrrrrrrrrrrrrrrrr#.",
  ".#rrrrrrrrrrrrrrrrrrrrrrrrrrrr#.",
  "#rrrr#rrrrrrrrrrrrrrrrrrrrrrrr#.",
  "######rrrrrrrrrrrrrrrrrrrrrrrr#.",
  "....#rrrrrrrrrrrrrrrrrrr#rrrr#..",
  "...#rrrrrrrrr##rrrrrrrrr#rrr#...",
  "...##rrrrrrr##rrrrrrrrr##r##....",
  "....#########.#rrrrrr###.##.....",
  "..............#######...........",
];

// Eye shapes as [x, y, width, height] runs.
const EYES = {
  open: [[19, 9, 2, 4], [18, 10, 1, 2], [24, 9, 2, 4]],
  half: [[18, 11, 3, 2], [24, 11, 2, 2]],
  closed: [[18, 11, 3, 1], [24, 11, 3, 1]],
  sleep: [[17, 11, 1, 1], [18, 12, 2, 1], [20, 11, 1, 1], [23, 11, 1, 1], [24, 12, 2, 1], [26, 11, 1, 1]],
  happy: [[18, 10, 2, 1], [17, 11, 1, 1], [20, 11, 1, 1], [24, 10, 2, 1], [23, 11, 1, 1], [26, 11, 1, 1]],
  wide: [[18, 9, 3, 4], [24, 9, 3, 4]],
};
const BLANK = ART.map((row, y) => (y < 9 || y > 12 ? row : `${row.slice(0, 18)}oooooooo${row.slice(26)}`));

// Rows that can go when he sinks: each one nearly repeats its neighbour, so the
// outline stays whole. Row 24 is the one repeated when he sits up.
const SINK_ROWS = [25, 22];
const STRETCH_ROW = 24;
const HEM_ROW = 28;
// A lean loses one cell at each of these rows. The cloak widens at them anyway,
// so the edge stays smooth, the head moves as one piece and the hem stays put.
const LEAN_STEPS = [20, 23, 26];

/**
 * A frame. Everything is in whole cells and optional except ms.
 * ms: how long it holds, or [min, max] for an irregular wait
 * eyes: a key of EYES. gaze: [x, y], each -1, 0 or 1
 * dx, dy: the whole figure. lean: hood sideways, hem planted
 * sink: 1 or 2 lower, -1 taller, hem planted. sway: hem sideways
 * loose: [x, y, colour letter] cells floating free
 */
const REST = { ms: 0, eyes: "open", gaze: null, dx: 0, dy: 0, lean: 0, sink: 0, sway: 0, loose: [] };
const f = (ms, pose) => ({ ...REST, ms, ...pose });
const chip = (x, y, key) => [[x, y, key], [x + 1, y, key], [x, y + 1, key], [x + 1, y + 1, key]];
const BLINK = [f([4000, 9000]), f(60, { eyes: "half" }), f(110, { eyes: "closed" }), f(70, { eyes: "half" })];

/**
 * still: the reduced motion pose. loop: false holds the last frame.
 * follow: the eyes obey lookAt(). enter and leave play once around the mood.
 */
export const MOODS = {
  idle: { still: f(0), loop: true, follow: true, frames: BLINK },
  look: {
    still: f(0, { gaze: [1, 0] }), loop: true, follow: true,
    frames: BLINK.map((frame) => ({ ...frame, gaze: [1, 0] })),
  },
  scan: {
    still: f(0, { gaze: [1, 0] }), loop: true,
    frames: [
      f(260, { gaze: [-1, 0] }),
      f(260, { gaze: [-1, 0], dy: -1, sway: 1 }),
      f(420, { gaze: [-1, 0], dy: -2, sway: 1 }),
      f(260, { dy: -2 }),
      f(260, { gaze: [1, 0], dy: -1, sway: -1 }),
      f(420, { gaze: [1, 0], sway: -1 }),
      f(260, { gaze: [1, 0], dy: -1 }),
      f(420, { gaze: [1, 0], dy: -2, sway: 1 }),
      f(260, { dy: -2 }),
      f(260, { gaze: [-1, 0], dy: -1, sway: -1 }),
      f(160, { gaze: [-1, 0], sway: -1 }),
    ],
  },
  reap: {
    still: f(0, { lean: 2, gaze: [1, 0], loose: [...chip(33, 20, "R"), ...chip(34, 13, "t"), [33, 17, "r"]] }), loop: false,
    frames: [
      f(150, { eyes: "half", lean: -1, sink: 1 }),
      f(60, { lean: 1, gaze: [1, 1] }),
      f(120, { lean: 3, sink: 1, gaze: [1, 1], loose: [...chip(32, 27, "R"), [34, 25, "t"]] }),
      f(120, { lean: 3, sink: 1, gaze: [1, 1], loose: [...chip(33, 24, "R"), ...chip(32, 28, "t"), [34, 21, "r"]] }),
      f(120, { lean: 2, gaze: [1, 0], loose: [...chip(33, 19, "R"), ...chip(32, 24, "t"), [35, 17, "r"]] }),
      f(120, { lean: 1, gaze: [1, 0], loose: [...chip(34, 14, "R"), ...chip(33, 19, "t"), [34, 11, "r"]] }),
      f(120, { gaze: [1, 0], loose: [...chip(33, 8, "R"), ...chip(34, 13, "t")] }),
      f(120, { gaze: [0, -1], loose: [[34, 3, "R"], ...chip(33, 7, "t")] }),
      f(140, { gaze: [0, -1], loose: [[33, 2, "t"]] }),
      f(140, { eyes: "closed" }),
      f(120),
    ],
  },
  happy: {
    still: f(0, { eyes: "happy" }), loop: false,
    frames: [
      f(100, { eyes: "closed", sink: 1 }),
      f(50, { eyes: "happy", dy: -1, sink: -1 }),
      f(60, { eyes: "happy", dy: -2 }),
      f(110, { eyes: "happy", dy: -3 }),
      f(60, { eyes: "happy", dy: -2 }),
      f(110, { eyes: "happy", sink: 1 }),
      f(900, { eyes: "happy" }),
    ],
  },
  sleep: {
    still: f(0, { eyes: "sleep", sink: 1 }), loop: true,
    enter: [f(420, { eyes: "half" }), f(320, { eyes: "half", sink: 1 })],
    leave: [f(180, { eyes: "half", sink: 1 }), f(90, { eyes: "half" })],
    frames: [f(1700, { eyes: "sleep", sink: 1 }), f(1500, { eyes: "sleep", sink: 2 })],
  },
  alert: { still: f(0, { eyes: "wide", sink: -1 }), loop: false, frames: [f(0, { eyes: "wide", sink: -1 })] },
};

// ---------------------------------------------------------------------------
// drawing: a frame to cells, cells to one path per colour
// ---------------------------------------------------------------------------

function drawEyes(name, [gx, gy]) {
  const rows = BLANK.map((row) => row.split(""));
  // Closed eyes do not look anywhere, and the hood is too tight for up and across.
  const x = name === "open" || name === "half" ? gx : 0;
  const y = name === "open" && !(x && gy < 0) ? gy : 0;
  for (const [ex, ey, w, h] of EYES[name]) {
    for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) rows[ey + y + j][ex + x + i] = "#";
  }
  return rows;
}

/** Where a shifted row bared some red, draw the outline back over it. */
function mend(cells) {
  const at = (x, y) => (y + OVERHANG) * 64 + x + OVERHANG;
  const full = new Set(cells.map(([x, y]) => at(x, y)));
  for (const cell of cells) {
    const [x, y] = cell;
    if (![at(x + 1, y), at(x - 1, y), at(x, y + 1), at(x, y - 1)].every((id) => full.has(id))) cell[2] = "#";
  }
}

function posed(frame, gaze) {
  const source = drawEyes(frame.eyes, gaze || frame.gaze || [0, 0]);
  let order = source.map((_, y) => y);
  if (frame.sink > 0) order = order.filter((y) => !SINK_ROWS.slice(0, frame.sink).includes(y));
  else if (frame.sink < 0) order.splice(STRETCH_ROW, 0, STRETCH_ROW);
  const top = GRID.height - order.length;
  const cells = [];
  order.forEach((from, i) => {
    const lean = Math.sign(frame.lean) * Math.max(0, Math.abs(frame.lean) - LEAN_STEPS.filter((y) => y <= from).length);
    const shift = lean + (from >= HEM_ROW ? frame.sway : 0);
    source[from].forEach((key, x) => { if (key !== ".") cells.push([x + shift, top + i, key]); });
  });
  if (frame.lean || frame.sway) mend(cells);
  return cells.concat(frame.loose);
}

/** Every cell a frame paints, as [x, y, colour letter], body offset included. */
export function pixels(frame, gaze = null) {
  return posed(frame, gaze).map(([x, y, key]) => [x + frame.dx, y + frame.dy, key]);
}

const HOLD_MS = 1200; // a still pose played once
const WAIT_MS = 1500; // how long a one time mood waits to be seen
const drawn = new Map();

function paths(frame, gaze) {
  const look = gaze || frame.gaze || [0, 0];
  const id = [frame.eyes, look, frame.lean, frame.sink, frame.sway, frame.loose.join()].join("|");
  if (drawn.has(id)) return drawn.get(id);
  const out = {};
  for (const key of Object.keys(PALETTE)) out[key] = "";
  const cells = posed(frame, gaze);
  for (let i = 0; i < cells.length; i += 1) {
    const [x, y, key] = cells[i];
    let run = 1;
    while (cells[i + 1] && cells[i + 1][1] === y && cells[i + 1][0] === x + run && cells[i + 1][2] === key) { run += 1; i += 1; }
    out[key] += `M${x} ${y}h${run}v1h${-run}z`;
  }
  drawn.set(id, out);
  return out;
}

// ---------------------------------------------------------------------------
// one set of page listeners, shared by every pet, gone with the last one
// ---------------------------------------------------------------------------

const pets = new Map(); // element -> { seen(bool), refresh(), awake() }
let motionQuery = null;
let sight = null;

const refreshAll = () => { for (const pet of Array.from(pets.values())) pet.refresh(); };
const motionOff = () => (motionQuery || window.matchMedia("(prefers-reduced-motion: reduce)")).matches;

function join(el, pet) {
  if (!pets.size) {
    motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    motionQuery.addEventListener("change", refreshAll);
    document.addEventListener("visibilitychange", refreshAll);
    if (window.IntersectionObserver) {
      sight = new window.IntersectionObserver((entries) => {
        for (const entry of entries) pets.get(entry.target)?.seen(entry.isIntersecting);
      });
    }
  }
  pets.set(el, pet);
  sight?.observe(el);
}

function quit(el) {
  if (!pets.delete(el)) return;
  sight?.unobserve(el);
  if (pets.size) return;
  motionQuery.removeEventListener("change", refreshAll);
  document.removeEventListener("visibilitychange", refreshAll);
  sight?.disconnect();
  motionQuery = null;
  sight = null;
}

// ---------------------------------------------------------------------------
// the pet
// ---------------------------------------------------------------------------

/**
 * @param {{size?: number, mood?: string, label?: string|null, random?: () => number}} o
 *   size is his width in CSS pixels; he is one 32nd taller. Below 32 a 1x
 *   screen drops parts of his outline. Without a label he is decoration and
 *   hidden from assistive tech.
 * setMood(mood) stays there. setMood(mood, { once: true }) plays it through and
 *   goes back to the mood he was resting in. A one time mood is only cut short
 *   by another one: a resting mood set meanwhile starts when it ends. If he is
 *   not on screen yet it waits 1.5 s to be seen, then is dropped.
 * lookAt(clientX, clientY) turns the eyes (idle and look only); lookAt(null) lets go.
 * reap() is setMood("reap", { once: true }).
 * destroy() is needed: removing the element alone keeps the page listeners.
 * Leave him size / 8 of room that does not clip, for the hop, lean and pixels.
 */
export function createReaper({ size = 48, mood = "idle", label = null, random = Math.random } = {}) {
  const el = document.createElement("span");
  el.className = "reaper";
  if (label) { el.setAttribute("role", "img"); el.setAttribute("aria-label", label); }
  else el.setAttribute("aria-hidden", "true");
  el.style.setProperty("--reaper-size", `${size}px`);

  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${GRID.width} ${GRID.height}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("focusable", "false");
  const layers = Object.entries(PALETTE).map(([key, fill]) => {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("fill", fill);
    svg.appendChild(path);
    return [key, path];
  });
  el.appendChild(svg);

  let resting = check(mood);
  let playing = resting;
  let once = false;
  let waiting = false;
  let queue = [];
  let at = 0;
  let timer = 0;
  let onScreen = true;
  let gaze = null;
  let gone = false;
  let shown = null;

  const awake = () => onScreen && !document.hidden;

  function paint(frame) {
    shown = frame;
    const def = MOODS[playing];
    const d = paths(frame, def.follow ? gaze : null);
    for (const [key, path] of layers) if (path.getAttribute("d") !== d[key]) path.setAttribute("d", d[key]);
    // The whole figure moves by whole device pixels, so sizes that are not a
    // multiple of 32 keep the same pixel pattern instead of shimmering.
    const ratio = window.devicePixelRatio || 1;
    const snap = (cells) => Math.round((cells * size * ratio) / GRID.width) / ratio;
    svg.style.transform = frame.dx || frame.dy ? `translate(${snap(frame.dx)}px, ${snap(frame.dy)}px)` : "";
    if (el.dataset.mood !== playing) el.dataset.mood = playing;
  }

  function stop() { clearTimeout(timer); timer = 0; waiting = false; }

  // The observer reports a frame late, so a pet in a panel that is just opening
  // looks unseen. Keep his one time mood ready, but not for long.
  function hold() {
    stop();
    waiting = true;
    paint(motionOff() ? MOODS[playing].still : MOODS[playing].frames[0]);
    timer = setTimeout(settle, WAIT_MS);
  }

  function step() {
    timer = 0;
    if (at >= queue.length) {
      if (once) { settle(); return; }
      if (!MOODS[playing].loop) return;
      queue = MOODS[playing].frames;
      at = 0;
    }
    const frame = queue[at];
    at += 1;
    paint(frame);
    const wait = Array.isArray(frame.ms) ? frame.ms[0] + random() * (frame.ms[1] - frame.ms[0]) : frame.ms;
    // A pose without an end still ends when it was asked for once.
    if (wait > 0 || once) timer = setTimeout(step, wait || HOLD_MS);
  }

  function start(next, isOnce) {
    stop();
    const before = playing;
    playing = next;
    once = isOnce;
    if (once && !awake()) { hold(); return; }
    if (motionOff()) {
      queue = MOODS[next].frames;
      at = 0;
      paint(MOODS[next].still);
      if (once) timer = setTimeout(settle, HOLD_MS);
      return;
    }
    if (!awake()) {
      queue = MOODS[next].frames;
      at = 0;
      paint(MOODS[next].still);
      return;
    }
    const lead = before === next ? [] : [...(MOODS[before].leave || []), ...(MOODS[next].enter || [])];
    queue = lead.concat(MOODS[next].frames);
    at = 0;
    step();
  }

  function settle() { start(resting, false); }

  function refresh() {
    if (gone) return;
    if (motionOff()) gaze = null;
    if (once) {
      if (!awake()) { if (!waiting) hold(); }
      else if (waiting) start(playing, true);
      else if (motionOff()) settle();
      return;
    }
    if (motionOff()) { settle(); return; }
    if (!awake()) stop();
    else if (!timer) step();
  }

  function seen(value) {
    if (value === onScreen) return;
    onScreen = value;
    refresh();
  }

  join(el, { seen, refresh, awake });
  start(resting, false);

  const pet = {
    el,
    setMood(next, { once: isOnce = false } = {}) {
      check(next);
      if (gone) return;
      if (isOnce) { start(next, true); return; }
      const same = next === resting;
      resting = next;
      if (!once && !same) start(next, false);
    },
    lookAt(clientX, clientY) {
      if (gone) return;
      let next = null;
      if (clientX !== null && clientX !== undefined && !motionOff()) {
        const box = el.getBoundingClientRect();
        // From between his eyes, not from the middle of the cloak.
        next = glance(clientX - (box.left + (box.width * 22) / GRID.width), clientY - (box.top + (box.height * 11) / GRID.height), box.width);
      }
      if (String(next) === String(gaze)) return;
      gaze = next;
      if (shown && MOODS[playing].follow) paint(shown);
    },
    reap() { pet.setMood("reap", { once: true }); },
    destroy() {
      if (gone) return;
      gone = true;
      stop();
      watching.get(el)?.();
      quit(el);
      el.remove();
    },
  };
  return pet;
}

function check(mood) {
  if (!Object.prototype.hasOwnProperty.call(MOODS, mood)) throw new Error(`reaper: no mood called ${mood}`);
  return mood;
}

/** Which way to look for an offset from his face: [x, y], each -1, 0 or 1. */
export function glance(dx, dy, width) {
  const far = Math.hypot(dx, dy);
  if (far < width / 4) return [0, 0];
  const part = (v) => (Math.abs(v) / far > 0.42 ? Math.sign(v) : 0);
  return [part(dx), part(dy)];
}

// ---------------------------------------------------------------------------
// watching the pointer
// ---------------------------------------------------------------------------

const watchers = new Set();
const watching = new Map(); // pet element -> its stop function
let pointer = null;
let pointerFrame = 0;

function onPointer(event) {
  pointer = event.type === "pointermove" ? [event.clientX, event.clientY] : null;
  askWatchers();
}

// Scrolling moves him under a pointer that stays where it is.
function onScroll() { if (pointer) askWatchers(); }

function askWatchers() {
  if (!pointerFrame) pointerFrame = requestAnimationFrame(tellWatchers);
}

function tellWatchers() {
  pointerFrame = 0;
  for (const watcher of Array.from(watchers)) watcher();
}

/**
 * Let a pet watch the pointer while it is within `radius` CSS pixels of him.
 * All pets share the same passive listeners and one frame. Returns a stop function;
 * destroy() calls it too. Watching again replaces the earlier radius.
 */
export function watchPointer(pet, { radius = 280 } = {}) {
  if (!pets.has(pet.el)) return () => {}; // already destroyed
  watching.get(pet.el)?.();
  const tell = () => {
    if (!pets.get(pet.el)?.awake()) return;
    if (!pointer) { pet.lookAt(null); return; }
    const box = pet.el.getBoundingClientRect();
    const x = pointer[0] - box.left - box.width / 2;
    const y = pointer[1] - box.top - box.height / 2;
    if (box.width && Math.hypot(x, y) <= radius) pet.lookAt(pointer[0], pointer[1]);
    else pet.lookAt(null);
  };
  if (!watchers.size) {
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    document.documentElement.addEventListener("pointerleave", onPointer, { passive: true });
  }
  watchers.add(tell);
  const stop = () => {
    if (!watchers.delete(tell)) return;
    watching.delete(pet.el);
    pet.lookAt(null);
    if (watchers.size) return;
    window.removeEventListener("pointermove", onPointer);
    window.removeEventListener("scroll", onScroll, { capture: true });
    document.documentElement.removeEventListener("pointerleave", onPointer);
    if (pointerFrame) cancelAnimationFrame(pointerFrame);
    pointerFrame = 0;
    pointer = null;
  };
  watching.set(pet.el, stop);
  return stop;
}

// ---------------------------------------------------------------------------
// reaped pixels
// ---------------------------------------------------------------------------

const MAX_PIXELS = 24;
const MAX_BURSTS = 3;
const BURST_MS = 900;
let bursts = 0;

/**
 * A few square pixels leave `target` and vanish. Decoration only: never catches
 * a click, never moves layout, removes itself. Does nothing with reduced motion,
 * in a hidden window, off screen, or when three are already running.
 * @param {Element} target
 * @param {{count?: number, cell?: number, fall?: boolean, colors?: string[], random?: () => number}} o
 *   cell is the pixel size in CSS px. fall drops them instead of lifting them.
 */
export function reapPixels(target, {
  count = 10, cell = 4, fall = false, colors = [PALETTE.R, PALETTE.r, PALETTE.t, PALETTE.o], random = Math.random,
} = {}) {
  if (bursts >= MAX_BURSTS || document.hidden || motionOff()) return false;
  const box = target.getBoundingClientRect();
  if (!box.width || !box.height || box.bottom < 0 || box.right < 0 || box.top > window.innerHeight || box.left > window.innerWidth) return false;
  const pick = (from, to) => from + Math.floor(random() * (to - from + 1));
  const layer = document.createElement("div");
  layer.className = "reaper-pixels";
  layer.setAttribute("aria-hidden", "true");
  layer.style.left = `${Math.round(box.left)}px`;
  layer.style.top = `${Math.round(box.top)}px`;
  const columns = Math.max(1, Math.floor(box.width / cell));
  const rows = Math.max(1, Math.floor(box.height / cell));
  for (let i = 0; i < Math.min(MAX_PIXELS, Math.max(0, Math.floor(count))); i += 1) {
    const bit = document.createElement("i");
    // Steps match the distance in cells, so each one lands on the grid.
    const far = pick(4, 9);
    const set = (name, value) => bit.style.setProperty(name, value);
    set("left", `${pick(0, columns - 1) * cell}px`);
    set("top", `${pick(0, rows - 1) * cell}px`);
    set("width", `${cell}px`);
    set("height", `${cell}px`);
    set("background-color", colors[i % colors.length]);
    set("--reaper-far", `${(fall ? far : -far) * cell}px`);
    set("animation-duration", `${far * 65}ms`);
    set("animation-delay", `${pick(0, 5) * 50}ms`);
    set("animation-timing-function", `steps(${far}, end)`);
    layer.appendChild(bit);
  }
  document.body.appendChild(layer);
  bursts += 1;
  setTimeout(() => { layer.remove(); bursts -= 1; }, BURST_MS);
  return true;
}
