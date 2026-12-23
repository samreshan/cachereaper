// The reaper: his frames stay on the grid and in his five colours, and he
// leaves nothing running behind him.
import fs from "node:fs";
import {
  ART, createReaper, glance, GRID, MOODS, OVERHANG, PALETTE, pixels, reapPixels, watchPointer,
} from "../dist/core/reaper.js";

let checks = 0;
let failures = 0;
const ok = (value, label) => { checks += 1; if (!value) { failures += 1; console.error(`  FAIL  ${label}`); } };

// ---- the art --------------------------------------------------------------

const svg = fs.readFileSync(new URL("../../assets/reaper.svg", import.meta.url), "utf8");
const source = Array.from({ length: GRID.height }, () => Array(GRID.width).fill("."));
const letter = Object.fromEntries(Object.entries(PALETTE).map(([key, color]) => [color, key]));
for (const [, x, y, w, h, fill] of svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#\w+)"/g)) {
  for (let j = 0; j < Number(h); j += 1) for (let i = 0; i < Number(w); i += 1) source[Number(y) + j][Number(x) + i] = letter[fill];
}
ok(source.map((row) => row.join("")).join("\n") === ART.join("\n"), "ART is assets/reaper.svg, pixel for pixel");
ok(Object.keys(PALETTE).length === 5, "five colours");

const raster = (cells) => { const map = new Map(); for (const [x, y, key] of cells) map.set(`${x},${y}`, key); return map; };
const same = (a, b) => a.size === b.size && [...a].every(([at, key]) => b.get(at) === key);
const base = raster(ART.flatMap((row, y) => [...row].map((key, x) => [x, y, key])).filter(([, , key]) => key !== "."));
ok(same(raster(pixels(MOODS.idle.still)), base), "at rest he is exactly the original art");

// ---- every frame ----------------------------------------------------------

ok(Object.keys(MOODS).join() === "idle,look,scan,reap,happy,sleep,alert", "the seven moods");
// Red touching the page means a hole in his outline.
const holes = (map) => {
  let n = 0;
  for (const [at, key] of map) {
    if (key === "#") continue;
    const [x, y] = at.split(",").map(Number);
    for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!map.has(`${x + i},${y + j}`)) n += 1;
  }
  return n;
};
// A lone cell sticking out reads as dirt.
const spurs = (map) => [...map.keys()].filter((at) => {
  const [x, y] = at.split(",").map(Number);
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([i, j]) => map.has(`${x + i},${y + j}`)).length < 2;
}).length;
ok(holes(base) === 0, "the original has a whole outline");
for (const [name, mood] of Object.entries(MOODS)) {
  ok(mood.still && !Array.isArray(mood.still.ms), `${name} has a still pose`);
  const frames = [mood.still, ...mood.frames, ...(mood.enter || []), ...(mood.leave || [])];
  frames.forEach((frame, i) => {
    const at = `${name} frame ${i}`;
    const cells = pixels(frame);
    ok(cells.every(([x, y]) => Number.isInteger(x) && Number.isInteger(y)), `${at} is on whole pixels`);
    ok(cells.every(([, , key]) => Object.prototype.hasOwnProperty.call(PALETTE, key)), `${at} uses the five colours`);
    ok(cells.every(([x, y]) => x >= -OVERHANG && y >= -OVERHANG && x < GRID.width + OVERHANG && y < GRID.height), `${at} stays near his box`);
    ok(new Set(cells.map(([x, y]) => `${x},${y}`)).size === cells.length, `${at} paints no cell twice`);
    ok(holes(raster(pixels({ ...frame, loose: [] }))) === 0, `${at} keeps his outline whole`);
    ok(spurs(raster(pixels({ ...frame, loose: [] }))) <= spurs(base), `${at} has no stray cell`);
    const long = Array.isArray(frame.ms) ? frame.ms[0] : frame.ms;
    ok(i === 0 || long >= 50 || (!mood.loop && mood.frames.length === 1), `${at} holds for at least three screen frames`);
  });
}
ok(MOODS.idle.frames[0].ms.join() === "4000,9000", "he blinks every 4 to 9 seconds");
for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) {
  const map = raster(pixels(MOODS.idle.still, [x, y]));
  // Flood the eyes: they must stay islands in the face, not join the hood.
  const todo = [[24 + x, 11]]; const seen = new Set();
  while (todo.length) {
    const [i, j] = todo.pop(); const id = `${i},${j}`;
    if (seen.has(id) || map.get(id) !== "#") continue;
    seen.add(id); todo.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  ok(seen.size === 8, `right eye keeps its shape looking ${x},${y}`);
}
ok(glance(1, 1, 48).join() === "0,0" && glance(200, 0, 48).join() === "1,0" && glance(-90, 90, 48).join() === "-1,1", "glances point the right way");

// ---- the living pet, in a stub page ---------------------------------------

function fakeTarget() {
  const live = new Map();
  return {
    live,
    addEventListener(type, fn) { live.set(type, (live.get(type) || new Set()).add(fn)); },
    removeEventListener(type, fn) { live.get(type)?.delete(fn); },
    emit(type, event = {}) { for (const fn of [...(live.get(type) || [])]) fn({ type, ...event }); },
    count() { return [...live.values()].reduce((sum, set) => sum + set.size, 0); },
  };
}
class FakeElement {
  constructor() {
    this.children = []; this.attrs = {}; this.dataset = {}; this.parent = null;
    this.style = { setProperty(name, value) { this[name] = value; } };
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] ?? null; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; }
  getBoundingClientRect() { return { left: 100, top: 100, right: 148, bottom: 150, width: 48, height: 50 }; }
}
const motion = { ...fakeTarget(), matches: false };
const observers = new Set();
let clock = 0; let ids = 0; const timers = new Map(); const raf = new Map();
globalThis.setTimeout = (fn, ms) => { timers.set(ids += 1, { fn, at: clock + ms }); return ids; };
globalThis.clearTimeout = (id) => timers.delete(id);
globalThis.requestAnimationFrame = (fn) => { raf.set(ids += 1, fn); return ids; };
globalThis.cancelAnimationFrame = (id) => raf.delete(id);
globalThis.window = {
  ...fakeTarget(), devicePixelRatio: 2, innerWidth: 1000, innerHeight: 800, matchMedia: () => motion,
  IntersectionObserver: class {
    constructor(tell) { this.tell = tell; this.on = new Set(); observers.add(this); }
    observe(el) { this.on.add(el); }
    unobserve(el) { this.on.delete(el); }
    disconnect() { observers.delete(this); }
  },
};
globalThis.document = {
  ...fakeTarget(), hidden: false, body: new FakeElement(), documentElement: fakeTarget(),
  createElement: () => new FakeElement(), createElementNS: () => new FakeElement(),
};
const advance = (ms) => {
  const end = clock + ms;
  for (;;) {
    const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!next || next[1].at > end) break;
    timers.delete(next[0]); clock = next[1].at; next[1].fn();
  }
  clock = end;
};
const paint = () => { for (const [id, fn] of [...raf]) { raf.delete(id); fn(); } };
const listeners = () => window.count() + document.count() + document.documentElement.count() + motion.count() + observers.size;
const drawing = (pet) => pet.el.children[0].children.map((path) => path.attrs.d).join("|");
const see = (pet, isIntersecting) => { for (const o of observers) o.tell([{ target: pet.el, isIntersecting }]); };

const pet = createReaper({ size: 48, random: () => 0 });
const rest = drawing(pet);
ok(pet.el.attrs["aria-hidden"] === "true" && !pet.el.attrs.role, "decoration is hidden from assistive tech");
ok(timers.size === 1, "one timer per pet");
advance(4100);
ok(drawing(pet) !== rest, "he blinks");
advance(300);
ok(drawing(pet) === rest, "and opens his eyes again");

pet.lookAt(900, 110);
ok(drawing(pet) !== rest, "he looks at a point");
pet.lookAt(null);
ok(drawing(pet) === rest, "and lets go");

pet.setMood("scan");
advance(300);
ok(/^translate\(0px, -[\d.]+px\)$/.test(pet.el.children[0].style.transform), "he floats while scanning");
ok(Number.isInteger(parseFloat(pet.el.children[0].style.transform.split(", ")[1]) * 2), "by whole device pixels");
pet.reap();
ok(pet.el.dataset.mood === "reap", "reap plays at once");
advance(1400);
ok(pet.el.dataset.mood === "scan", "then he goes back to what he was doing");
pet.setMood("happy");
advance(5000);
ok(pet.el.dataset.mood === "happy" && timers.size === 0, "happy holds its last pose without a timer");

pet.setMood("idle");
pet.setMood("alert", { once: true });
advance(1300);
ok(pet.el.dataset.mood === "idle", "alert played once ends too");
see(pet, false);
ok(timers.size === 0, "off screen he stops");
pet.reap();
ok(timers.size === 1 && pet.el.dataset.mood === "reap", "a one time mood waits a moment to be seen");
advance(1600);
ok(timers.size === 0 && pet.el.dataset.mood === "idle", "and is dropped when nobody comes");
pet.setMood("happy", { once: true });
advance(300);
see(pet, true);
advance(1300);
ok(pet.el.dataset.mood === "happy", "seen in time, it plays from the start");
advance(200);
ok(pet.el.dataset.mood === "idle", "and ends as usual");
pet.setMood("happy", { once: true });
see(pet, false); advance(100); see(pet, true); advance(100);
ok(pet.el.dataset.mood === "happy", "a panel that slides in keeps its hop");
advance(1500);
pet.reap(); advance(200);
pet.setMood("idle");
ok(pet.el.dataset.mood === "reap", "repeating the resting mood does not cut a reap");
pet.setMood("sleep");
ok(pet.el.dataset.mood === "reap", "nor does a new resting mood");
advance(1300);
ok(pet.el.dataset.mood === "sleep", "which follows when the reap ends");
pet.setMood("idle"); advance(300);
ok(timers.size === 1, "and he starts again when seen");
document.hidden = true; document.emit("visibilitychange");
ok(timers.size === 0, "a hidden window stops him");
document.hidden = false; document.emit("visibilitychange");
ok(timers.size === 1, "a visible one starts him");

pet.lookAt(900, 110);
motion.matches = true; motion.emit("change");
ok(timers.size === 0 && drawing(pet) === rest, "reduced motion: still, no timers");
pet.lookAt(900, 110);
ok(drawing(pet) === rest, "reduced motion: he does not follow");
pet.setMood("sleep");
advance(9000);
const asleep = drawing(pet);
advance(9000);
ok(asleep !== rest && drawing(pet) === asleep, "reduced motion: sleep is one still pose");
pet.setMood("happy", { once: true });
ok(pet.el.dataset.mood === "happy", "reduced motion: a one time mood shows its still pose");
advance(1300);
ok(pet.el.dataset.mood === "sleep" && timers.size === 0, "reduced motion: and goes away again");
see(pet, false);
pet.setMood("happy", { once: true });
see(pet, true);
ok(pet.el.dataset.mood === "happy", "reduced motion: the still pose waits to be seen too");
advance(1300);
ok(pet.el.dataset.mood === "sleep" && timers.size === 0, "reduced motion: then ends");
ok(reapPixels(pet.el) === false, "reduced motion: no loose pixels");
motion.matches = false; motion.emit("change");
ok(timers.size === 1, "motion comes back when allowed");

let threw = false;
try { pet.setMood("constructor"); } catch { threw = true; }
ok(threw, "an unknown mood is an error");

const second = createReaper({ mood: "sleep", label: "CacheReaper" });
ok(second.el.attrs.role === "img" && second.el.attrs["aria-label"] === "CacheReaper", "a labelled pet is an image");
const shared = listeners();
const unwatch = watchPointer(pet); const unwatchSecond = watchPointer(second);
ok(listeners() === shared + 3, "all pets share one set of pointer listeners");
pet.setMood("idle"); advance(1000);
const before = drawing(pet);
window.emit("pointermove", { clientX: 20, clientY: 120 }); window.emit("pointermove", { clientX: 10, clientY: 120 });
ok(raf.size === 1, "many moves, one frame");
paint();
ok(drawing(pet) !== before, "he watches a near pointer");
window.emit("pointermove", { clientX: 900, clientY: 700 }); paint();
ok(drawing(pet) === before, "and ignores a far one");
window.emit("pointermove", { clientX: 20, clientY: 120 }); paint();
const box = pet.el.getBoundingClientRect;
let reads = 0;
pet.el.getBoundingClientRect = () => { reads += 1; return { left: 100, top: 900, width: 48, height: 50 }; };
window.emit("scroll"); paint();
ok(reads > 0 && drawing(pet) === before, "scrolled away from the pointer, he lets go");
see(pet, false); reads = 0;
window.emit("pointermove", { clientX: 20, clientY: 120 }); paint();
ok(reads === 0, "off screen he does not measure anything");
see(pet, true);
pet.el.getBoundingClientRect = box;
window.emit("pointermove", { clientX: 20, clientY: 120 });
unwatch(); unwatch(); unwatchSecond();
ok(raf.size === 0 && listeners() === shared, "watching stops cleanly");

const { reap } = pet;
watchPointer(pet, { radius: 50 }); watchPointer(pet);
ok(listeners() === shared + 3, "watching twice is watching once");
window.emit("pointermove", { clientX: 20, clientY: 120 });
reap();
ok(pet.el.dataset.mood === "reap", "reap works as a bare callback");
pet.destroy(); pet.destroy();
ok(raf.size === 0 && window.count() === 0, "destroy stops the watching too");
ok(timers.size === 1, "destroying one in the middle of a reap leaves only the other");
pet.setMood("happy"); pet.lookAt(1, 1);
ok(timers.size === 1, "a destroyed pet stays gone");
watchPointer(pet)();
watchPointer(pet);
ok(window.count() === 0, "and cannot be set to watch");
second.destroy();
ok(timers.size === 0 && listeners() === 0, "nothing is left after the last one");

// ---- loose pixels ---------------------------------------------------------

const target = new FakeElement();
ok(reapPixels(target, { count: 500, random: Math.random }), "a burst starts");
const layer = document.body.children[0];
ok(layer.children.length <= 24, "a burst is capped");
ok(layer.children.every((bit) => parseFloat(bit.style["--reaper-far"]) % 4 === 0 && bit.style["--reaper-far"].startsWith("-")), "bits move whole cells, upwards");
const longest = Math.max(...layer.children.map((bit) => parseFloat(bit.style["animation-duration"]) + parseFloat(bit.style["animation-delay"])));
reapPixels(target); reapPixels(target, { fall: true });
ok(!document.body.children[2].children[0].style["--reaper-far"].startsWith("-"), "or fall");
ok(reapPixels(target) === false && document.body.children.length === 3, "at most three bursts at once");
advance(longest);
ok(document.body.children.length === 3, "a burst outlives its slowest bit");
advance(1000);
ok(document.body.children.length === 0 && timers.size === 0, "bursts clean up after themselves");
ok(reapPixels(target) === true, "and free their place");
advance(1000);

const css = fs.readFileSync(new URL("../dist/css/reaper.css", import.meta.url), "utf8");
const code = fs.readFileSync(new URL("../dist/core/reaper.js", import.meta.url), "utf8");
ok(!/^\s*import\s/m.test(code) && !/innerHTML|\beval\b/.test(code), "the module stands alone and is CSP safe");
ok(!/[\u2013\u2014]/.test(code + css), "no dashes");

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
