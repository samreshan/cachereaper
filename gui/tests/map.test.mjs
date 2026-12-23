// Disk map tests. Run: node gui/tests/map.test.mjs
import { Spring, project, reveal, viewport } from "../dist/core/map-camera.js";
import { ageKey, contrast, inkOn, kinds, painter } from "../dist/core/map-color.js";
import { paintMap } from "../dist/core/map-paint.js";
import { blockAt, blockFor, blocksIn, cachesInside, cacheShares, canOpen, indexFiles, layoutMap, neighbour } from "../dist/core/map-layout.js";

let failures = 0;
let checks = 0;
const ok = (value, label) => { checks += 1; if (!value) { failures += 1; console.error(`  FAIL  ${label}`); } };
const near = (a, b, within, label) => ok(Math.abs(a - b) <= within, `${label} (${a} vs ${b})`);

/** Build a flat node array from a nested description. */
function tree(spec) {
  const nodes = [];
  const add = (entry, p) => {
    const id = nodes.length;
    const node = { n: entry.n, p, c: [], s: 0, o: entry.o || 0, f: 1, m: entry.m || 1000, r: entry.r || null, t: entry.t || null, k: entry.k || 0 };
    nodes.push(node);
    for (const child of entry.c || []) node.c.push(add(child, id));
    node.s = node.o + node.c.reduce((sum, child) => sum + nodes[child].s, 0);
    return id;
  };
  add(spec, -1);
  return nodes;
}
const named = (nodes, name) => nodes.findIndex((node) => node.n === name);

const nodes = tree({ n: "/", c: [
  { n: "Users", c: [{ n: "you", c: [
    { n: "Projects", c: [{ n: "app", o: 40, c: [{ n: "node_modules", o: 700, r: "node-modules", t: "medium" }, { n: "target", o: 260, r: "rust-target", t: "low" }] }, { n: "notes", o: 500 }] },
    { n: "Movies", o: 3000 },
    { n: "Caches", c: [{ n: "one", o: 400, r: "app-cache", t: "low", c: [{ n: "inner", o: 90, r: "app-cache", t: "low" }] }, { n: "two", o: 300, r: "app-cache", t: "low" }] },
  ] }] },
  { n: "System", o: 900, k: 12 },
  ...Array.from({ length: 60 }, (_, i) => ({ n: `tiny${i}`, o: 1 })),
] });
const files = indexFiles([{ p: named(nodes, "Movies"), n: "b.mov", s: 900, m: 5 }, { p: named(nodes, "Movies"), n: "a.mov", s: 1800, m: 5 }]);
const layout = layoutMap({ nodes, files, root: 0, width: 1000, height: 700 });
const of = (name) => layout.byNode.get(named(nodes, name));

// --- geometry ---------------------------------------------------------------
ok(layout.blocks.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 1000 && b.y + b.h <= 700), "blocks stay inside the map");
ok(layout.blocks.every((b) => [b.x, b.y, b.w, b.h].every(Number.isInteger)), "edges sit on whole pixels");
{
  const tiles = layout.blocks.filter((b) => b.type !== "frame");
  let overlaps = 0;
  tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => { if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlaps += 1; }));
  ok(overlaps === 0, `tiles never overlap (${overlaps})`);
}
{
  const movies = of("Movies");
  ok(movies.type === "frame", "a folder with large files opens into them");
  const inside = layout.blocks.filter((b) => b.node === movies.node && b !== movies);
  ok(inside.every((b) => b.x >= movies.body.x && b.y >= movies.body.y && b.x + b.w <= movies.body.x + movies.body.w && b.y + b.h <= movies.body.y + movies.body.h), "contents stay inside their folder");
  ok(inside.filter((b) => b.type === "file").map((b) => b.file.n).join() === "a.mov,b.mov", "large files get their own blocks");
  near(inside.reduce((sum, b) => sum + b.value, 0), 3000, 0, "file blocks and the remainder add up to the folder");
  const [a, b] = inside;
  near((a.w * a.h) / (b.w * b.h), a.value / b.value, 0.12, "area follows size");
}
ok(of("Users") === of("you") && of("Users").chain.length === 2, "single-folder runs share one title");
ok(layout.blocks.filter((b) => b.depth === 1).some((b) => b.type === "rest" && b.count === 60 && b.ids.length === 60), "items too small to draw are gathered");
ok(of("System").type === "child", "a folder with only small files is one tile");
{
  const inside = layoutMap({ nodes, files, root: named(nodes, "Movies"), width: 400, height: 300 });
  ok(inside.blocks.some((b) => b.type === "own" && b.value === 300), "loose files are a remainder block");
  ok(layoutMap({ nodes, files, root: 0, width: 0, height: 0 }).blocks.length === 0, "no size, no blocks");
  ok(layoutMap({ nodes: [], files, root: 0, width: 100, height: 100 }).blocks.length === 0, "no nodes, no blocks");
  const lying = layoutMap({ nodes: tree({ n: "x", o: 100 }), files: indexFiles([{ p: 0, n: "big", s: 400, m: 1 }]), root: 0, width: 300, height: 300 });
  near(lying.blocks.reduce((sum, b) => sum + b.value, 0), 100, 0, "a file never counts for more than its folder");
}

// --- pointing and dragging ------------------------------------------------------
{
  const block = of("notes");
  ok(blockAt(layout, block.x + 1, block.y + 1) === block, "the deepest block is hit");
  ok(blockAt(layout, of("Movies").x + 2, of("Movies").y + 2) === of("Movies"), "a title belongs to its folder");
  ok(blockAt(layout, -5, 5) === null, "outside is nothing");
  const all = blocksIn(layout, { x: 0, y: 0, w: 1000, h: 700 });
  ok(all.length && all.every((b) => b.type !== "frame"), "a box returns tiles, not containers");
  const leaves = all.filter((b) => b.type === "child").length;
  ok(layout.drawnUnder.get(0) === leaves, "drawn counts match the tiles, so whole folders roll up");
  ok(blockFor(layout, nodes, named(nodes, "inner")) !== null, "an undrawn folder resolves to the block that holds it");
}
{
  const claimed = nodes.map((node, id) => (node.r ? id : -1)).filter((id) => id >= 0);
  const found = [...cachesInside(nodes, claimed, new Set([named(nodes, "Caches")]))].map((id) => nodes[id].n);
  ok(found.join() === "one,two", `outermost caches only (${found})`);
  ok(cachesInside(nodes, claimed, new Set([named(nodes, "Movies")])).size === 0, "personal folders hold nothing to choose");
  const shares = cacheShares(nodes);
  ok(shares.get(named(nodes, "Caches")).low === 790, "nested caches are not counted twice");
  ok(shares.get(named(nodes, "app")).medium === 700 && shares.get(named(nodes, "app")).low === 260, "shares split by risk");
  ok(!shares.has(named(nodes, "Movies")), "no caches, no share");
}
ok(canOpen(nodes, files, named(nodes, "Movies")) && !canOpen(nodes, files, named(nodes, "System")), "folders open when there is something to see");

// --- keyboard ----------------------------------------------------------------------
{
  const cell = (name, x, y) => ({ name, x, y, w: 10, h: 10, value: x + y });
  const grid = [cell("a", 0, 0), cell("b", 11, 0), cell("c", 0, 11), cell("d", 11, 11)];
  ok(neighbour(grid, grid[0], "right").name === "b" && neighbour(grid, grid[0], "down").name === "c", "arrows go straight");
  ok(neighbour(grid, grid[3], "left").name === "c" && neighbour(grid, grid[3], "up").name === "b", "and back");
  ok(neighbour(grid, grid[0], "left") === null, "and stop at the edge");
  ok(neighbour(grid, null, "left").name === "d", "the first press picks the largest");
}

// --- zoom ------------------------------------------------------------------------------
{
  const r = { x: 200, y: 100, w: 300, h: 200 };
  const start = viewport(0, r, 1000, 700);
  const end = viewport(1, r, 1000, 700);
  near(start.x + start.y, 0, 1e-9, "starts at the outer map");
  near(start.w, 1000, 1e-9, "all of it");
  near(end.x, 200, 1e-6, "ends on the folder");
  near(end.h, 200, 1e-6, "exactly");
  const full = project(r, end, 1000, 700);
  near(full.w, 1000, 1e-6, "which then fills the view");
  ok(reveal(0) === 0 && reveal(1) === 1, "inner map fades from nothing to solid");
  const edge = viewport(0.5, { x: 0, y: 0, w: 1000, h: 350 }, 1000, 700);
  ok(Number.isFinite(edge.x) && edge.w === 1000, "full-width folders do not divide by zero");

  const spring = new Spring(0, 1);
  let peak = 0;
  for (let i = 0; i < 12; i += 1) { spring.step(1 / 60); peak = Math.max(peak, spring.value); }
  const speed = spring.velocity;
  spring.target = 0;
  spring.step(1 / 600);
  ok(speed > 0 && spring.velocity > 0 && spring.velocity < speed, "turning back keeps the speed it had");
  let steps = 0;
  while (!spring.step(1 / 60) && steps < 600) steps += 1;
  ok(spring.value === 0 && steps < 120 && peak <= 1, "and settles without overshoot");
}

// --- colour ---------------------------------------------------------------------------
{
  const kindOf = kinds(nodes);
  ok(kindOf.ofNode(named(nodes, "Movies")) === "video" && kindOf.ofNode(named(nodes, "notes")) === "developer", "kind comes from the folder");
  ok(kindOf.ofFile({ p: named(nodes, "notes"), n: "scan.pdf" }) === "documents", "a file's own type wins");
  ok(kindOf.ofNode(named(nodes, "one")) === "apps", "a cache is what its rule says");
  ok(kindOf.ofFile({ p: named(nodes, "you"), n: "Docker.raw" }) !== "photos" && kindOf.ofFile({ p: named(nodes, "you"), n: "IMG_1.dng" }) === "photos", "a disk image is not a photo");
  ok(ageKey(1000, 1000 + 86400 * 5) === "age0" && ageKey(1000, 1000 + 86400 * 800) === "age4", "age buckets");
  const tierOf = (id) => { for (let i = id; i >= 0; i = nodes[i].p) if (nodes[i].t) return nodes[i].t; return null; };
  for (const dark of [false, true]) {
    for (const mode of ["safe", "kind", "age"]) {
      const paint = painter({ mode, dark, nodes, kindOf, tierOf, shares: cacheShares(nodes) });
      // What is really drawn: every word, against the colour painted under it.
      const faint = [];
      let words = 0;
      let under = "";
      const ctx = {
        globalAlpha: 1, fillStyle: "", beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, rect() {}, save() {}, restore() {}, clip() {}, fillRect() {},
        measureText: (text) => ({ width: text.length * 6 }),
        fill() { under = this.fillStyle; },
        fillText(text) { words += 1; if (this.globalAlpha !== 1 || contrast(this.fillStyle, under) < 4.5) faint.push(text); },
      };
      paintMap(ctx, { layout, paint, text: (block) => ({ name: nodes[block.node].n, size: "1.0 GB" }) });
      ok(words > 5 && !faint.length, `${dark ? "dark" : "light"} ${mode} names and sizes are drawn at 4.5 to 1 or better: ${faint}`);
      const names = mode === "safe" ? ["low", "medium", "high"] : mode === "age" ? ["age0", "age1", "age2", "age3", "age4"] : ["apps", "developer", "photos", "video", "audio", "documents", "archives", "system", "other"];
      for (const name of names) ok(contrast(paint.colors[name], inkOn(paint.colors[name])) >= 4.5, `${dark ? "dark" : "light"} ${name} label is readable`);
      for (const block of layout.blocks) ok(contrast(paint.fill(block), inkOn(paint.fill(block))) >= 4.5, `${dark ? "dark" : "light"} ${mode} ${block.type} label is readable`);
    }
  }
  const paint = painter({ mode: "safe", dark: false, nodes, kindOf, tierOf, shares: cacheShares(nodes) });
  ok(paint.levels({ type: "child", node: named(nodes, "app"), value: 1000 }).map(([tier, share]) => `${tier}${share}`).join() === "low0.26,medium0.7", "mixed folders show how much is cleanable");
  ok(paint.levels({ type: "child", node: named(nodes, "Movies"), value: 3000 }) === null, "personal folders stay plain");
}

// --- size -----------------------------------------------------------------------------
{
  const big = { n: "root", c: Array.from({ length: 40 }, (_, a) => ({ n: `a${a}`, c: Array.from({ length: 40 }, (_, b) => ({ n: `b${b}`, c: Array.from({ length: 25 }, (_, c) => ({ n: `c${c}`, o: 1 + ((a * 7 + b * 13 + c * 29) % 97) ** 2 })) })) })) };
  const many = tree(big);
  layoutMap({ nodes: many, files: new Map(), root: 0, width: 2560, height: 1440 });
  const started = performance.now();
  const map = layoutMap({ nodes: many, files: new Map(), root: 0, width: 2560, height: 1440 });
  const took = performance.now() - started;
  ok(many.length > 40000 && took < 250, `40k folders lay out quickly (${took.toFixed(1)} ms, ${map.blocks.length} blocks)`);
  console.log(`  ${many.length} folders -> ${map.blocks.length} blocks in ${took.toFixed(1)} ms`);
}

if (failures) { console.error(`map: ${failures} of ${checks} checks failed`); process.exit(1); }
console.log(`map: ${checks} checks passed`);
