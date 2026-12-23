// Colours for the disk map. Pure: takes data and a theme, returns hex strings.
import { groupOf } from "./groups.js";

export const MODES = Object.freeze([
  { id: "safe", label: "What's safe" },
  { id: "kind", label: "Kind" },
  { id: "age", label: "Age" },
]);

const KINDS = [
  ["apps", "Apps"], ["developer", "Developer"], ["photos", "Photos"], ["video", "Video"], ["audio", "Audio"],
  ["documents", "Documents"], ["archives", "Archives"], ["system", "System"], ["other", "Other"],
];
const AGES = [["age0", "This month", 31], ["age1", "6 months", 183], ["age2", "1 year", 366], ["age3", "2 years", 731], ["age4", "Older", Infinity]];

const LIGHT = {
  base: "#faf7f6", neutral: "#d6d0ce", quiet: 0.2, tones: [0, 0.07, -0.05, 0.13], wash: ["#007aff", 0.12],
  low: "#79c893", medium: "#efb95c", high: "#ec8882", lean: { high: "#b3503a" }, // a thin wash of the red itself is pink
  apps: "#a5bddd", developer: "#8fcac2", photos: "#bfa3cc", video: "#b4b2dc", audio: "#f0bd98", documents: "#e6d08c", archives: "#cbb9a0", system: "#b9bfca", other: "#dad5d3",
  age0: "#d9d4d2", age1: "#b5d1d3", age2: "#8dbcc0", age3: "#55959b", age4: "#266a72",
};
const DARK = {
  base: "#171213", neutral: "#474041", quiet: 0.2, tones: [0, -0.1, 0.05, -0.18], wash: ["#0060d0", 0.14],
  low: "#2f7f4b", medium: "#94620f", high: "#a63c40", lean: {},
  apps: "#44638f", developer: "#2b706a", photos: "#6f4a80", video: "#585494", audio: "#91562f", documents: "#776526", archives: "#6a5845", system: "#4b5260", other: "#443d3e",
  age0: "#3d3738", age1: "#2f4b50", age2: "#2f656c", age3: "#35767f", age4: "#6fc0c9",
};

const SEAM = 0.6;
const WHOLE = 0.95; // from here a folder is that cache, whatever else is in it
const HALF = 0.5; // below this a folder stays grey, or a dense map turns into pale bands
/** How much of the tier's colour a folder takes when caches of that tier fill `share` of it. */
const lean = (share) => (share < HALF ? 0 : 0.25 + ((share - HALF) / (WHOLE - HALF)) * 0.35);

export const palette = (dark) => (dark ? DARK : LIGHT);

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function mix(a, b, amount) {
  const [x, y] = [channels(a), channels(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex) {
  const [r, g, b] = channels(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const inks = new Map();
/** The more readable of near-black and white on this fill. */
export function inkOn(fill) {
  if (!inks.has(fill)) inks.set(fill, contrast(fill, "#16161a") >= contrast(fill, "#ffffff") ? "#16161a" : "#ffffff");
  return inks.get(fill);
}

/** How much a tile brightens under the pointer. Less where the words are white, so they stay readable. */
export const liftOf = (fill) => (inkOn(fill) === "#ffffff" ? 0.08 : 0.24);

// ---- kind -----------------------------------------------------------------

const list = (text) => text.split(" ");
const EXTENSIONS = new Map(Object.entries({
  video: list("mp4 mov mkv avi m4v webm mts m2ts mxf prores braw r3d"),
  photos: list("jpg jpeg png heic heif gif tif tiff psd psb dng cr2 cr3 nef arw webp svg lrcat lrdata ai photoslibrary"),
  audio: list("mp3 m4a wav aif aiff flac aac ogg logicx band caf"),
  documents: list("pdf doc docx pages key numbers ppt pptx xls xlsx txt md rtf epub csv mbox pst"),
  archives: list("zip tar gz tgz bz2 xz 7z rar iso dmg pkg xip zst"),
  apps: list("app exe msi"),
  developer: list("vmdk qcow2 vdi utm sqlite wasm o a rlib so dylib js ts rs py"),
}).flatMap(([kind, names]) => names.map((name) => [name, kind])));
const FOLDERS = new Map(Object.entries({
  apps: ["applications", "application support", "containers", "group containers", "caches", "program files", "program files (x86)", "appdata", "webkit"],
  developer: list("projects developer code repos dev opt go homebrew node_modules .git .npm .cargo .rustup .gradle .m2 .docker .nuget .vscode"),
  photos: ["pictures", "photos", "lightroom"],
  video: ["movies", "videos"],
  audio: ["music"],
  documents: ["documents", "desktop", "mail", "messages"],
  archives: ["mobilesync", "backups"],
  system: ["system", "private", "usr", "bin", "sbin", "var", "windows", "programdata", "cores"],
}).flatMap(([kind, names]) => names.map((name) => [name, kind])));

const extension = (name) => (name.lastIndexOf(".") > 0 ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "");

/** Answers "what kind of thing is this" for one scan. Remembers what it worked out. */
export function kinds(nodes) {
  const known = new Map();
  const ofNode = (id) => {
    const path = [];
    let at = id;
    while (at >= 0 && !known.has(at) && path.length < 256) { path.push(at); if (at === 0) break; at = nodes[at].p; }
    let kind = known.get(at) || null;
    let settled = kind ? kind.settled : false;
    kind = kind ? kind.name : "other";
    for (const step of path.reverse()) {
      const { r, n } = nodes[step];
      if (r) { kind = groupOf(r) || kind; settled = true; }
      else if (!settled) {
        const named = FOLDERS.get(n.toLowerCase()) || EXTENSIONS.get(extension(n));
        // Inside Application Support, "Code" is an app.
        if (named === "developer" && kind === "apps" && n[0] !== ".") { known.set(step, { name: kind, settled }); continue; }
        // "bin" or "var" only mean the system near the top of the disk.
        if (named && (named !== "system" || kind === "other")) kind = named;
      }
      known.set(step, { name: kind, settled });
    }
    return kind;
  };
  return {
    ofNode,
    ofFile(file) {
      const folder = ofNode(file.p);
      return known.get(file.p).settled ? folder : EXTENSIONS.get(extension(file.n)) || folder;
    },
  };
}

export function ageKey(mtime, now) {
  if (!mtime) return "age0";
  const days = (now - mtime) / 86400;
  return AGES.find(([, , limit]) => days < limit)[0];
}

// ---- blocks ----------------------------------------------------------------

/**
 * Colour key of every block: a palette name, or null for plain.
 * `tierOf(node)` is the risk tier of a folder or whatever claimed it. `sharp`
 * draws every line in the full base colour, for people who ask for more contrast.
 * `isGone(node)` is true for what was cleaned since the scan: plain grey in every mode.
 */
export function painter({ mode, dark, nodes, kindOf, tierOf, shares = new Map(), now = Date.now() / 1000, sharp = false, isGone = () => false }) {
  const colors = palette(dark);
  const key = (block) => {
    if (isGone(block.node)) return null;
    if (mode === "safe") {
      const most = tierOf(block.node) ? null : mostly(block);
      return most ? (most[1] >= WHOLE ? most[0] : null) : tierOf(block.node);
    }
    if (mode === "kind") return block.type === "file" ? kindOf.ofFile(block.file) : kindOf.ofNode(block.node);
    return block.type === "frame" ? null : ageKey(block.type === "file" ? block.file.m : nodes[block.node].m, now);
  };
  const fills = new Map();
  const cached = (name, make) => { if (!fills.has(name)) fills.set(name, make()); return fills.get(name); };
  /** Caches inside a plain folder: [tier, share of the block]. */
  const levels = (block) => {
    if (mode !== "safe" || (block.type !== "child" && block.type !== "rest") || isGone(block.node) || tierOf(block.node)) return null;
    const sum = { low: 0, medium: 0, high: 0 };
    for (const id of block.type === "rest" ? block.ids : [block.node]) {
      const own = isGone(id) ? null : nodes[id].r && nodes[id].t ? { [nodes[id].t]: nodes[id].s } : shares.get(id);
      if (own) for (const tier of Object.keys(own)) sum[tier] += own[tier];
    }
    const parts = Object.entries(sum).filter(([, bytes]) => bytes / block.value > 0.01).map(([tier, bytes]) => [tier, bytes / block.value]);
    return parts.length ? parts : null;
  };
  /** The tier that takes the most of a plain folder: [tier, share], or null. */
  const mostly = (block) => (levels(block) || []).reduce((best, part) => (!best || part[1] > best[1] ? part : best), null);
  return {
    colors,
    key,
    levels,
    /** True when the tile's colour says how safe it is to delete. A folder's name on it would read as the answer. */
    graded: (block) => mode === "safe" && Boolean(key(block) || lean(mostly(block)?.[1] || 0)),
    /** Whether a legend entry should light this block up. */
    matches: (block, name) => key(block) === name || Boolean(name && levels(block)?.some(([tier]) => tier === name)),
    fill(block) {
      const name = key(block);
      const rank = (block.top?.rank || 0) % colors.tones.length;
      const quiet = !name && (block.type === "rest" || block.type === "own");
      const plain = cached(`${name}${rank}${quiet}`, () => {
        const solid = (name && colors[name]) || colors.neutral;
        // Top folders differ by a breath, so a large area of one colour has shape.
        const tone = colors.tones[rank];
        const toned = mix(solid, tone > 0 ? "#ffffff" : "#000000", Math.abs(tone));
        return quiet ? mix(toned, colors.base, colors.quiet) : toned;
      });
      // A plain folder leans towards the cache that fills most of it, the more
      // the fuller. One only: two together make a colour the legend does not have.
      const most = name ? null : mostly(block);
      return most ? mix(plain, colors.lean[most[0]] || colors[most[0]], lean(most[1])) : plain;
    },
    /** The line beside a tile: its own colour, most of the way to the base. */
    seam: (fill) => cached(`s${fill}`, () => mix(fill, colors.base, sharp ? 1 : SEAM)),
  };
}

/** Legend rows: { key, label, color }. `present` limits it to colours on screen. */
export function legendFor(mode, dark, present, tiers) {
  const colors = palette(dark);
  const row = ([key, label]) => ({ key, label, color: colors[key] });
  if (mode === "safe") return [...["low", "medium", "high"].map((tier) => row([tier, tiers[tier].label])), { key: null, label: "Everything else", color: colors.neutral }];
  if (mode === "age") return AGES.map(row);
  return KINDS.filter(([key]) => present.has(key)).map(row);
}
