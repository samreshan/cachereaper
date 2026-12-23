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
  base: "#ffffff", panel: ["#eceef1", "#e3e5e9", "#edeef1"], neutral: "#d0d2d9", quiet: 0.45, ink: "#1d1d1f", mix: 0.24, edge: "rgba(255,255,255,0.2)",
  low: "#79c893", medium: "#efb95c", high: "#ec8882",
  apps: "#a5bddd", developer: "#8fcac2", photos: "#ecb2bf", video: "#b4b2dc", audio: "#f0bd98", documents: "#e6d08c", archives: "#cbb9a0", system: "#b9bfca", other: "#d9dadf",
  age0: "#d3d6db", age1: "#b5d1d3", age2: "#8dbcc0", age3: "#55959b", age4: "#266a72",
};
const DARK = {
  base: "#111113", panel: ["#212124", "#29292d", "#313135"], neutral: "#404046", quiet: 0.5, ink: "#f5f5f7", mix: 0.3, edge: "rgba(255,255,255,0.075)",
  low: "#2f7f4b", medium: "#94620f", high: "#a63c40",
  apps: "#44638f", developer: "#2b706a", photos: "#8f4a60", video: "#585494", audio: "#91562f", documents: "#776526", archives: "#6a5845", system: "#4b5260", other: "#3d3d43",
  age0: "#35373b", age1: "#2f4b50", age2: "#2f656c", age3: "#377d86", age4: "#6fc0c9",
};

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

// ---- kind -----------------------------------------------------------------

const list = (text) => text.split(" ");
const EXTENSIONS = new Map(Object.entries({
  video: list("mp4 mov mkv avi m4v webm mts m2ts mxf prores braw r3d"),
  photos: list("jpg jpeg png heic heif gif tif tiff psd psb raw dng cr2 cr3 nef arw webp svg lrcat lrdata ai photoslibrary"),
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
 * `tierOf(node)` is the risk tier of a folder or whatever claimed it.
 */
export function painter({ mode, dark, nodes, kindOf, tierOf, shares = new Map(), now = Date.now() / 1000 }) {
  const colors = palette(dark);
  const key = (block) => {
    if (block.type === "rest") return mode === "safe" ? tierOf(block.node) : null;
    if (mode === "safe") return tierOf(block.node);
    if (mode === "kind") return block.type === "file" ? kindOf.ofFile(block.file) : kindOf.ofNode(block.node);
    return block.type === "frame" ? null : ageKey(block.type === "file" ? block.file.m : nodes[block.node].m, now);
  };
  const fills = new Map();
  const cached = (name, make) => { if (!fills.has(name)) fills.set(name, make()); return fills.get(name); };
  /** Caches inside a plain folder: [tier, share of the block] from the bottom up. */
  const levels = (block) => {
    if (mode !== "safe" || (block.type !== "child" && block.type !== "rest") || tierOf(block.node)) return null;
    const sum = { low: 0, medium: 0, high: 0 };
    for (const id of block.type === "rest" ? block.ids : [block.node]) {
      const own = nodes[id].r && nodes[id].t ? { [nodes[id].t]: nodes[id].s } : shares.get(id);
      if (own) for (const tier of Object.keys(own)) sum[tier] += own[tier];
    }
    const parts = Object.entries(sum).filter(([, bytes]) => bytes / block.value > 0.01).map(([tier, bytes]) => [tier, bytes / block.value]);
    return parts.length ? parts : null;
  };
  return {
    colors,
    key,
    levels,
    /** Whether a legend entry should light this block up. */
    matches: (block, name) => key(block) === name || Boolean(name && levels(block)?.some(([tier]) => tier === name)),
    fill(block) {
      const name = key(block);
      const colored = name && name !== "other" ? colors[name] : null;
      if (block.type === "frame") {
        const level = Math.min(block.depth, colors.panel.length) - 1;
        const panel = colors.panel[level];
        return colored ? cached(`p${level}${name}`, () => mix(panel, colored, colors.mix)) : panel;
      }
      const solid = colored || (name === "other" ? colors.other : colors.neutral);
      if (block.type === "rest" || block.type === "own") {
        const level = Math.min(Math.max(block.depth - 1, 1), colors.panel.length) - 1;
        return cached(`q${level}${name}`, () => mix(solid, colors.panel[level], colors.quiet));
      }
      // Neighbours of one colour differ by a breath, so edges stay visible.
      const step = (block.node * 7 + (block.file ? block.file.n.length : 0)) % 5;
      return cached(`t${name}${step}`, () => mix(solid, step % 2 ? "#ffffff" : "#000000", step * (dark ? 0.013 : 0.012)));
    },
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
