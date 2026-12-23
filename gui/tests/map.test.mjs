// Disk map tests. Run: node gui/tests/map.test.mjs
import { Spring, project, reveal, viewport } from "../dist/core/map-camera.js";
import { ageKey, contrast, inkOn, kinds, liftOf, mix, painter, palette } from "../dist/core/map-color.js";
import { BONE, boneAt, drawReap, FLASH_MS, planReap, REAP_MS } from "../dist/core/map-reap.js";
import { faceOf, paintMap, radiusOf } from "../dist/core/map-paint.js";
import { blockAt, blockFor, blocksIn, cachesInside, cacheShares, cardBeside, canOpen, follow, indexFiles, layoutMap, neighbour } from "../dist/core/map-layout.js";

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
const tilesOf = (map) => map.blocks.filter((b) => b.type !== "frame");

/** Every pixel of the box belongs to exactly one tile. Returns [bare, doubled]. */
function coverage(tiles, box) {
  const seen = new Uint8Array(box.w * box.h);
  for (const t of tiles) for (let y = t.y - box.y; y < t.y - box.y + t.h; y += 1) for (let x = t.x - box.x; x < t.x - box.x + t.w; x += 1) seen[y * box.w + x] += 1;
  return [seen.filter((n) => n === 0).length, seen.filter((n) => n > 1).length];
}

ok(layout.blocks.every((b) => [b.x, b.y, b.w, b.h].every(Number.isInteger) && b.w > 0 && b.h > 0), "edges sit on whole pixels");
for (const [width, height, inset] of [[1000, 700, 0], [977, 613, 0], [1728, 1020, 0], [333, 777, 0], [600, 400, 7]]) {
  const map = layoutMap({ nodes, files, root: 0, width, height, inset });
  const area = { x: inset, y: inset, w: width - inset * 2, h: height - inset * 2 };
  const [bare, doubled] = coverage(tilesOf(map), area);
  ok(bare === 0 && doubled === 0, `${width}x${height}: tiles cover the area exactly once (${bare} bare, ${doubled} doubled)`);
  const total = tilesOf(map).reduce((sum, b) => sum + b.value, 0);
  near(total, nodes[0].s, 0, `${width}x${height}: and account for every byte`);
  // Rounding moves an edge by half a pixel at most.
  ok(tilesOf(map).every((b) => Math.abs(b.w * b.h - (b.value / total) * area.w * area.h) <= b.w + b.h + 1), `${width}x${height}: area follows size`);
  for (const frame of map.blocks.filter((b) => b.type === "frame")) {
    const inner = tilesOf(map).filter((b) => b.x >= frame.x && b.y >= frame.y && b.x + b.w <= frame.x + frame.w && b.y + b.h <= frame.y + frame.h);
    ok(coverage(inner, frame).every((n) => n === 0), `${width}x${height}: a folder is covered by its contents`);
  }
}
{
  // Lines: read them back pixel by pixel, as they are painted.
  const area = { w: 1000, h: 700 };
  const owner = new Array(area.w * area.h);
  for (const t of tilesOf(layout)) for (let y = t.y; y < t.y + t.h; y += 1) for (let x = t.x; x < t.x + t.w; x += 1) owner[y * area.w + x] = t;
  let wrong = 0;
  for (const t of tilesOf(layout)) {
    const [right, bottom] = t.seam;
    const beside = t.x + t.w < area.w ? owner[t.y * area.w + t.x + t.w] : null;
    const below = t.y + t.h < area.h ? owner[(t.y + t.h) * area.w + t.x] : null;
    if (right !== (!beside ? 0 : beside.top === t.top ? 1 : 2)) wrong += 1;
    if (bottom !== (!below ? 0 : below.top === t.top ? 1 : 2)) wrong += 1;
  }
  ok(wrong === 0, `one line per shared edge: thin inside a top folder, wide between them, none outside (${wrong} wrong)`);
  ok(layout.blocks.every((b) => b.top.depth === 1 && b.top.x <= b.x && b.top.y <= b.y && b.top.x + b.top.w >= b.x + b.w && b.top.y + b.top.h >= b.y + b.h), "every block knows its top folder");
  ok(layout.blocks.filter((b) => b.depth === 1).map((b) => b.rank).join() === layout.blocks.filter((b) => b.depth === 1).map((_, i) => i).join(), "top folders are ranked");
}
{
  const movies = of("Movies");
  ok(movies.type === "frame", "a folder with large files opens into them");
  const inside = layout.blocks.filter((b) => b.node === movies.node && b !== movies);
  ok(inside.filter((b) => b.type === "file").map((b) => b.file.n).join() === "a.mov,b.mov", "large files get their own blocks");
  near(inside.reduce((sum, b) => sum + b.value, 0), 3000, 0, "file blocks and the remainder add up to the folder");
}
ok(of("Users") === of("you") && of("Users").chain.length === 2, "single-folder runs share one block");
ok(layout.blocks.filter((b) => b.depth === 1).some((b) => b.type === "rest" && b.count === 60 && b.ids.length === 60), "items too small to draw are gathered");
ok(follow(nodes, files, named(nodes, "Users")).includes(named(nodes, "you")) && follow(nodes, files, named(nodes, "Movies")).length === 1, "and are passed in one step");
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
  ok(blockAt(layout, of("Movies").x, of("Movies").y).file?.n === "a.mov", "a folder is all contents, no title");
  let bare = 0;
  for (let y = 0; y < 700; y += 7) for (let x = 0; x < 1000; x += 7) if ((blockAt(layout, x, y)?.type || "frame") === "frame") bare += 1;
  ok(bare === 0, "there is a tile under every point");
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

// --- the card -----------------------------------------------------------------------
{
  const page = { w: 984, h: 760 };
  const card = { w: 292, h: 180 };
  const covers = (at, b) => at.x < b.x + b.w && at.x + card.w > b.x && at.y < b.y + b.h && at.y + card.h > b.y;
  for (const [name, box] of Object.entries({ left: { x: 0, y: 52, w: 400, h: 600 }, right: { x: 500, y: 300, w: 484, h: 400 }, low: { x: 20, y: 720, w: 60, h: 30 }, wide: { x: 0, y: 52, w: 984, h: 300 }, under: { x: 0, y: 400, w: 984, h: 340 } })) {
    const at = cardBeside(box, card, page);
    ok(!covers(at, box) && at.x >= 8 && at.y >= 8 && at.x + card.w <= page.w - 8 && at.y + card.h <= page.h - 8, `${name}: the card is beside its block and on the page`);
  }
  const whole = cardBeside({ x: 0, y: 52, w: 984, h: 700 }, card, page);
  ok(whole.x > 600 && whole.y > 400, "in a block that fills the map it stays away from the name");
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
        globalAlpha: 1, fillStyle: "", beginPath() {}, moveTo() {}, arcTo() {}, closePath() {}, rect() {}, save() {}, restore() {}, clip() {}, getTransform: () => ({ a: 1 }),
        fillRect() { under = this.fillStyle; },
        measureText: (text) => ({ width: text.length * 6 }),
        fill() { under = this.fillStyle; },
        fillText(text) { words += 1; if (this.globalAlpha !== 1 || contrast(this.fillStyle, under) < 4.5) faint.push(text); },
      };
      paintMap(ctx, { layout, paint, text: (block) => ({ name: nodes[block.node].n, size: "1.0 GB" }) });
      ok(words > 5 && !faint.length, `${dark ? "dark" : "light"} ${mode} names and sizes are drawn at 4.5 to 1 or better: ${faint}`);
      const names = mode === "safe" ? ["low", "medium", "high"] : mode === "age" ? ["age0", "age1", "age2", "age3", "age4"] : ["apps", "developer", "photos", "video", "audio", "documents", "archives", "system", "other"];
      for (const name of names) ok(contrast(paint.colors[name], inkOn(paint.colors[name])) >= 4.5, `${dark ? "dark" : "light"} ${name} label is readable`);
      const toned = painter({ mode: "kind", dark, nodes, kindOf: { ofNode: (name) => name }, tierOf });
      for (const name of names) for (const rank of [0, 1, 2, 3]) {
        const fill = toned.fill({ type: "child", node: name, top: { rank } });
        ok(contrast(fill, inkOn(fill)) >= 4.5, `${dark ? "dark" : "light"} ${name} label is readable in top folder ${rank}`);
      }
      for (const block of layout.blocks) for (const rank of [0, 1, 2, 3]) {
        const fill = paint.fill({ ...block, top: { rank } });
        ok(contrast(fill, inkOn(fill)) >= 4.5, `${dark ? "dark" : "light"} ${mode} ${block.type} label is readable in top folder ${rank} (${fill})`);
      }
    }
  }
  for (const dark of [false, true]) {
    const paint = painter({ mode: "safe", dark, nodes, kindOf, tierOf, shares: cacheShares(nodes) });
    const at = (rank, extra) => paint.fill({ type: "child", node: named(nodes, "notes"), value: 500, top: { rank }, ...extra });
    ok(at(0) !== at(1) && contrast(at(0), at(1)) < 1.25, "greys of two top folders differ, barely");
    ok(at(0) === at(0, { node: named(nodes, "Movies"), value: 3000 }), "greys inside one top folder do not");
    const mixed = paint.fill({ type: "child", node: named(nodes, "app"), value: 1000 });
    ok(mixed !== paint.fill({ type: "child", node: named(nodes, "target"), value: 260 }) && mixed !== at(0), "a folder that holds caches is neither grey nor the full colour");
  }
  for (const dark of [false, true]) {
    // Selected names are written again above the wash, so only the tile changes.
    const colors = palette(dark);
    const [blue, alpha] = colors.wash;
    for (const [name, solid] of Object.entries(colors)) {
      if (typeof solid !== "string" || name === "base") continue;
      for (const tone of colors.tones) {
        const fill = mix(solid, tone > 0 ? "#ffffff" : "#000000", Math.abs(tone));
        const washed = mix(fill, blue, alpha);
        ok(contrast(inkOn(fill), washed) >= 4.5, `${dark ? "dark" : "light"} ${name} ${tone}: a selected name is readable`);
        ok(contrast(inkOn(fill), mix(fill, "#ffffff", liftOf(fill))) >= 3.7, `${dark ? "dark" : "light"} ${name} ${tone}: and one under the pointer`);
      }
    }
    // One colour only: a folder with two kinds inside leans towards the larger.
    const lean = painter({ mode: "safe", dark, nodes, kindOf, tierOf, shares: new Map([[1, { low: 600, medium: 200, high: 0 }]]) });
    const alone = painter({ mode: "safe", dark, nodes, kindOf, tierOf, shares: new Map([[1, { low: 600, medium: 0, high: 0 }]]) });
    const folder = { type: "child", node: 1, value: 1000, top: { rank: 0 } };
    ok(lean.fill(folder) === alone.fill(folder), "two kinds of cache never mix into a third colour");
    const some = painter({ mode: "safe", dark, nodes, kindOf, tierOf, shares: new Map([[1, { low: 0, medium: 0, high: 400 }]]) });
    ok(some.fill(folder) === colors.neutral && some.levels(folder).length === 1, "less than half stays grey, but the legend still finds it");
    // The colour says how much, and never depends on whether the tile was large enough to split.
    const full = (tier, share, type = "child") => {
      const paint = painter({ mode: "safe", dark, nodes, kindOf, tierOf: () => null, shares: new Map([[1, { low: 0, medium: 0, high: 0, [tier]: share * 1000 }]]) });
      const block = { ...folder, type, ids: [1] };
      return { fill: paint.fill(block), key: paint.key(block), graded: paint.graded(block), lit: paint.matches(block, tier) };
    };
    const far = (a, b) => [1, 3, 5].reduce((sum, i) => sum + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);
    for (const tier of ["low", "medium", "high"]) {
      const theme = `${dark ? "dark" : "light"} ${tier}`;
      for (const type of ["child", "rest"]) ok(full(tier, 0.95, type).fill === colors[tier] && full(tier, 1, type).key === tier, `${theme}: a ${type} that is all cache has the full colour`);
      const steps = [0.3, 0.5, 0.65, 0.8, 0.94].map((share) => far(full(tier, share).fill, colors.neutral));
      ok(steps[0] === 0 && steps.every((value, i) => !i || value > steps[i - 1]) && steps[3] > 40, `${theme}: more cache, more colour (${steps})`);
      ok(full(tier, 0.94).key === null && full(tier, 0.94).lit && full(tier, 0.94).graded && !full(tier, 0.3).graded, `${theme}: a mixed folder is not called one`);
    }
    // Pink is light, reddish and as blue as it is green. The Review lean is a clay instead.
    if (!dark) for (const share of [0.5, 0.65, 0.8, 0.94]) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(full("high", share).fill.slice(i, i + 2), 16)); ok(g > b && r < 214, `light: a folder with ${share} Review is not pink`); }
  }
  const paint = painter({ mode: "safe", dark: false, nodes, kindOf, tierOf, shares: cacheShares(nodes) });
  ok(paint.levels({ type: "child", node: named(nodes, "app"), value: 1000 }).map(([tier, share]) => `${tier}${share}`).join() === "low0.26,medium0.7", "mixed folders show how much is cleanable");
  ok(paint.levels({ type: "child", node: named(nodes, "Movies"), value: 3000 }) === null, "personal folders stay plain");
}

// --- paint ---------------------------------------------------------------------------
{
  // A canvas that only remembers rectangles and words.
  const record = (scale) => {
    const calls = { rects: [], words: [] };
    return { calls, getTransform: () => ({ a: scale }), measureText: (t) => ({ width: t.length * 6 }), fillRect(...r) { calls.rects.push(r); }, fillText(...t) { calls.words.push(t); } };
  };
  const kindOf = kinds(nodes);
  const paint = painter({ mode: "safe", dark: false, nodes, kindOf, tierOf: (id) => nodes[id].t, shares: cacheShares(nodes) });
  for (const scale of [1, 1.25, 1.5, 2]) {
    const ctx = record(scale);
    paintMap(ctx, { layout, paint, text: (b) => ({ name: b.file ? b.file.n : nodes[b.node].n, size: "1 GB" }) });
    const whole = (v) => Math.abs(v * scale - Math.round(v * scale)) < 1e-6;
    ok(ctx.calls.rects.every(([x, y, w, h]) => [x, y, x + w, y + h].every(whole)), `${scale}x: every edge is on a device pixel`);
    ok(ctx.calls.words.some(([t]) => t === "a.mov") && !ctx.calls.words.some(([t]) => t.startsWith("tiny")), `${scale}x: large tiles are named`);
    const snap = (v) => Math.round(v * scale) / scale;
    ok(tilesOf(layout).every((b) => faceOf(b, snap).w > 0 && faceOf(b, snap).h > 0), `${scale}x: no tile is all line`);
  }
  const kindsOf = kinds(nodes);
  for (const dark of [false, true]) for (const mode of ["safe", "kind", "age"]) {
    // Every word, against the colour painted under it.
    const ctx = record(2);
    const faint = [];
    const rects = [];
    ctx.globalAlpha = 1;
    ctx.fillRect = function fillRect(x, y, w, h) { rects.push([x, y, w, h, this.fillStyle]); };
    ctx.fillText = function fillText(word, x, y) {
      const under = rects.filter(([a, b, w, h]) => x >= a && x < a + w && y >= b && y < b + h).pop()[4];
      if (this.globalAlpha !== 1 || contrast(this.fillStyle, under) < 4.5) faint.push(word);
      this.calls.words.push([word]);
    };
    paintMap(ctx, { layout, paint: painter({ mode, dark, nodes, kindOf: kindsOf, tierOf: (id) => nodes[id].t, shares: cacheShares(nodes) }), text: (b) => ({ name: nodes[b.node].n, size: "1.0 GB" }) });
    ok(ctx.calls.words.length > 5 && !faint.length, `${dark ? "dark" : "light"} ${mode}: names and sizes are drawn at 4.5 to 1 or better (${faint})`);
  }
  {
    // Which words, and where.
    const spec = tree({ n: "/", c: [
      { n: "Movies", c: [{ n: "A001_C004_081712_long_take.mov", o: 5000 }, { n: "B", o: 2500 }, { n: "4f", o: 2500 }] },
      { n: "Pictures", c: [{ n: "Library", o: 4000 }, { n: "uv", o: 3000 }] },
    ] });
    const map = layoutMap({ nodes: spec, files: new Map(), root: 0, width: 420, height: 700 });
    const plain = painter({ mode: "safe", dark: false, nodes: spec, kindOf: kinds(spec), tierOf: () => null });
    const label = (b) => ({ name: b.chain ? b.chain.map((id) => spec[id].n).join(" / ") : spec[b.node].n, size: "1 GB" });
    const draw = (avoid) => { const ctx = record(1); const words = paintMap(ctx, { layout: map, paint: plain, text: label, avoid }); return { words: ctx.calls.words, map: words }; };
    const free = draw();
    const said = free.words.map(([word]) => word);
    ok(said.filter((word) => word === "Movies").length === 1 && said.filter((word) => word === "Pictures").length === 1, `a large top folder is named once (${said})`);
    ok(said.includes("uv") && !said.includes("4f") && !said.includes("B"), "short names count, shards do not");
    ok(said.every((word) => !word.includes("…") || (word.length >= 15 && /^A001.*mov$/.test(word))), "a shortened name keeps both ends");
    ok(free.map.size > 2 && [...free.map.keys()].every((b) => b.type !== "frame"), "the words are handed back by tile");
    const bar = { x: 0, y: 0, w: 420, h: 52 };
    const moved = draw([bar]);
    ok(moved.words.every(([, , y]) => y - 12 >= bar.h), "no word sits under a floating bar");
    ok(moved.words.some(([word]) => word === "Movies"), "the name moves below it instead");
  }
  {
    // A plain folder's name on a green tile would call the folder safe.
    const spec = tree({ n: "/", c: [{ n: "Projects", c: [{ n: "target", o: 6000, r: "rust-target", t: "low" }, { n: "thesis", o: 4000 }] }, { n: "DerivedData", o: 5000, r: "xcode", t: "low" }] });
    const say = (width, height, mode, name = (b) => spec[b.node].n) => {
      const map = layoutMap({ nodes: spec, files: new Map(), root: 0, width, height });
      const paint = painter({ mode, dark: false, nodes: spec, kindOf: kinds(spec), tierOf: (id) => spec[id].t, shares: cacheShares(spec) });
      return [...paintMap(record(1), { layout: map, paint, text: (b) => ({ name: name(b), size: "1 GB", note: b.node === named(spec, "target") ? "Can't undo" : "" }) })].map(([b, { lines }]) => `${spec[b.node].n}: ${lines.map((line) => line.text).join(", ")}`);
    };
    const wide = say(900, 600, "safe");
    ok(wide.includes("target: Projects › target, Can't undo") && wide.some((line) => /^DerivedData: DerivedData/.test(line)), `a coloured tile says whose it is and which part (${wide})`);
    ok(say(100, 640, "safe").some((line) => /^target: Projects ›, target/.test(line)), `on a narrow tile the path wraps (${say(100, 640, "safe")})`);
    const narrow = say(230, 640, "safe", (b) => (b.node === named(spec, "target") ? "a-very-long-name-of-a-build-folder-indeed" : spec[b.node].n));
    ok(narrow.some((line) => /^target: a-very/.test(line)) && narrow.some((line) => /^thesis: Projects, thesis/.test(line)), `without room for both, the folder is named on its first grey tile (${narrow})`);
    ok(say(900, 600, "kind").some((line) => /^target: Projects, target/.test(line)), "in the other modes colour says nothing about safety, so nothing changes");
    for (const [name, shown] of [["00008120-000A1C38E1", false], ["38208A10-8A1F-4C02-9D11-0A1B2C3D4E5F", false], ["9f86d081884c7d659a2f", false], ["2023-2024", true], ["20230101-20231231", true], ["Northline", true], ["decade", true]]) {
      ok(say(900, 600, "safe", (b) => (spec[b.node].n === "thesis" ? name : spec[b.node].n)).some((line) => line.includes(name)) === shown, `${name} ${shown ? "is a name" : "is left to the hover card"}`);
    }
  }
  const silent = record(2);
  paintMap(silent, { layout, paint, text: () => ({ name: "", size: "" }) });
  ok(silent.calls.words.length === 0, "a map can be drawn without words");
  ok(radiusOf({ x: 0, y: 0, w: 10, h: 10 }, 12, layout).join() === "12,0,0,0" && radiusOf({ x: 0, y: 0, w: 1000, h: 700 }, 12, layout).join() === "12,12,12,12", "only the outside is rounded");
}

// --- just cleaned ----------------------------------------------------------------------
{
  const kindOf = kinds(nodes);
  const tierOf = (id) => { for (let i = id; i >= 0; i = nodes[i].p) if (nodes[i].t) return nodes[i].t; return null; };
  const one = named(nodes, "one");
  const isGone = (id) => id === one || nodes[id].p === one;
  for (const dark of [false, true]) for (const mode of ["safe", "kind", "age"]) {
    const paint = painter({ mode, dark, nodes, kindOf, tierOf, isGone, shares: cacheShares(nodes, new Set([one])) });
    const block = { type: "child", node: one, value: 490, top: { rank: 0 } };
    ok(paint.fill(block) === palette(dark).neutral && paint.key(block) === null, `${dark ? "dark" : "light"} ${mode}: a cleaned block is plain grey`);
    ok(paint.fill({ ...block, node: named(nodes, "inner") }) === palette(dark).neutral, "and so is everything that was in it");
    if (mode === "safe") ok(paint.fill({ ...block, node: named(nodes, "two") }) === palette(dark).low, "its neighbour keeps its colour");
  }
  ok(cacheShares(nodes, new Set([one])).get(named(nodes, "Caches")).low === 300, "a cleaned cache no longer counts as cleanable");

  const drawn = (plan, ms, strength) => {
    const rects = [];
    const g = { globalAlpha: 1, fillStyle: "", fillRect(...r) { rects.push([...r, this.fillStyle, this.globalAlpha]); } };
    return { more: drawReap(g, plan, ms, strength), bone: rects.filter((r) => r[4] === BONE), chips: rects.filter((r) => r[4] !== BONE), alpha: g.globalAlpha };
  };
  const tiles = [{ x: 0, y: 0, w: 200, h: 100, fill: "#79c893" }, { x: 210, y: 0, w: 60, h: 60, fill: "#efb95c" }, { x: 300, y: 0, w: 6, h: 6, fill: "#79c893" }];
  const plan = planReap(tiles);
  ok(BONE === "#fef9e2" && drawn(plan, 0).bone.length === 3 && drawn(plan, 0).bone.every((r) => r[5] === 1), "every cleaned tile flashes bone");
  ok(drawn(plan, 0, 0.75).bone[0][5] === 0.75 && drawn(plan, 0).alpha === 1, "softer in the dark theme");
  const steps = Array.from({ length: 200 }, (_, i) => boneAt((i * REAP_MS) / 200));
  ok(steps.every((value, i) => !i || value <= steps[i - 1]) && steps[0] === 1 && steps[199] === 0, "once: it only ever fades");
  ok(!drawn(plan, REAP_MS).more && !drawn(plan, REAP_MS).bone.length && !drawn(plan, REAP_MS).chips.length && REAP_MS < 1500, "and ends with nothing drawn over the map");
  ok(plan.chips.length >= 6 && plan.chips.length <= 24 && !plan.chips.some((chip) => chip.x >= 300), "a few pixels fall, none from a tile of their own size");
  ok(plan.chips.every((chip) => tiles.some((t) => t.fill === chip.fill && chip.x >= t.x && chip.y >= t.y && chip.x + 4 <= t.x + t.w && chip.y + 4 <= t.y + t.h)), "each in the colour of the tile it leaves");
  ok(!drawn(plan, FLASH_MS - 1).chips.length && drawn(plan, FLASH_MS + 400).chips.length > 0 && drawn(plan, FLASH_MS + 400).chips.every((r) => (r[1] % 4) === 0), "after the flash, in whole steps");
  ok(planReap(Array.from({ length: 5000 }, (_, i) => ({ x: i, y: 0, w: 40, h: 40, fill: "#79c893" }))).chips.length === 24, "never more than two dozen");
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
