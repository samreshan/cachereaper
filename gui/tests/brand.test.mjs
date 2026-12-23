// The reaper's voice and colour stay where they are allowed: wit only in the
// listed lines, brand red never on data, and every pair readable.
import fs from "node:fs";

let checks = 0;
let failures = 0;
const ok = (value, label) => { checks += 1; if (!value) { failures += 1; console.error(`  FAIL  ${label}`); } };
const dist = new URL("../dist/", import.meta.url);
const read = (name) => fs.readFileSync(new URL(name, dist), "utf8");
const files = fs.readdirSync(dist, { recursive: true }).map((name) => String(name).replaceAll("\\", "/"));

// ---- voice ------------------------------------------------------------------

const WIT = /\b(ghosts?|ghostly|haunt\w*|spirits?|souls?|bones?|grave\w*|tombs?|bur(?:y|ied|ial)|dead|undead|laid to rest|resting|reaps?|reaped|reaping|reaper|sown|boo)\b/i;
// Section titles, empty states, scan titles, the receipt title and About. Anything
// else, above all errors, permissions, warnings and confirm buttons, stays plain.
const ALLOWED = {
  "views/overview.js": ["The reaper is resting", "Looking for ghosts", "No ghosts here"],
  "views/cleanup.js": ["No ghosts here"],
  "views/history.js": ["Nothing buried yet"],
  "views/settings.js": ["Reap what your tools have sown.", "Boo. Nothing was touched."],
  "flows/clean.js": [" laid to rest"],
  "flows/onboarding.js": ["ghosts"],
};
const SKIP = /^core\/(reaper|brand|demo|stub)\.js$/; // no words for people, or invented file names
/** Text a person could read: string and template literals, without code in ${}. */
function phrases(source) {
  const out = [];
  const plain = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}(,])\/\/[^\n]*/g, "$1");
  for (const [text] of plain.matchAll(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) out.push(text.slice(1, -1).replace(/\$\{[^}]*\}/g, ""));
  return out;
}
for (const name of files.filter((file) => file.endsWith(".js") && !SKIP.test(file))) {
  const found = phrases(read(name)).filter((text) => WIT.test(text) && !/^[.\/\w-]*(?:\/|\.)[\w.\/-]*$/.test(text) && !/^(reaper|reap)$/.test(text));
  const allowed = ALLOWED[name] || [];
  for (const text of found) ok(allowed.includes(text), `${name} may not joke here: ${text}`);
  for (const text of allowed) ok(found.includes(text), `${name} still says: ${text}`);
}
// The same lines, by the job they do.
const JOBS = /(?:errorState|confirmDialog|alertDialog|notice|tierBadge)\(\{[\s\S]*?\}\)|"aria-label":[^\n]*|ariaLabel:[^\n]*|\btone: "error"[^\n]*/g;
for (const name of files.filter((file) => file.endsWith(".js") && !SKIP.test(file))) {
  for (const [call] of read(name).matchAll(JOBS)) ok(!phrases(call).some((text) => WIT.test(text)), `${name}: errors, questions, warnings and labels stay plain: ${call.slice(0, 80)}`);
}
for (const name of files.filter((file) => /^(core|views|flows)\/.*\.js$/.test(file))) {
  ok(!phrases(read(name)).some((text) => /[\u2013\u2014]/.test(text)), `${name} has no long dashes in its text`);
}

// ---- colour -----------------------------------------------------------------

const ALLOWED_RED = [".btn-brand", ".btn-brand:hover, .btn-brand:active", '.nav-item[aria-current="page"] .icon', ".onboarding-title em", "::selection"];
const users = [];
for (const name of files.filter((file) => file.endsWith(".css") && file !== "css/tokens.css")) {
  const css = read(name).replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/--brand|--selection/.test(body)) users.push(selector.trim());
}
ok(users.sort().join("|") === [...ALLOWED_RED].sort().join("|"), `brand red is used only where the brief allows it: ${users}`);
for (const name of files.filter((file) => file.endsWith(".js"))) ok(!/--brand|#d81a1c|#cf1b1d|#ff5a52/i.test(read(name)), `${name} does not draw with brand red`);
ok(!/variant: "brand"/.test(read("flows/clean.js")) && !/variant: "brand"/.test(read("core/ui.js")), "a sheet that deletes, and every question, has no brand red button");

// The flash after a clean uses bone and the colours the map already had.
const colours = files.filter((name) => /^(core\/map-[\w-]+|views\/map)\.js$/.test(name)).flatMap((name) => (read(name).match(/#[0-9a-f]{6}\b/gi) || []).map((hex) => [name, hex.toLowerCase()]));
ok(colours.length > 40 && colours.every(([, hex]) => !["#ea1d1f", "#fe2d28", "#d81a1c", "#c4171a", "#e8282a", "#cf1b1d", "#ff5a52"].includes(hex)), "none of the map's colours is the reaper's or the brand's red");
ok(!/core\/reaper\.js/.test(read("views/map.js") + read("core/map-reap.js")), "and his own red pixels never fall on it");

const tokens = read("css/tokens.css").replace(/\/\*[\s\S]*?\*\//g, "");
const block = (selector) => Object.fromEntries([...tokens.slice(tokens.indexOf(selector)).match(/\{([^}]*)\}/)[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value]));
const light = block(":root {");
const dark = { ...light, ...block(':root[data-theme="dark"] {') };
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const shine = (hex) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [hi, lo] = [shine(a), shine(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
for (const [name, theme] of Object.entries({ light, dark })) {
  for (const ink of ["--ink", "--ink-2", "--brand-ink", "--low-ink", "--medium-ink", "--high-ink"]) {
    for (const under of ["--bg", "--surface", "--surface-sunken", "--glass-solid"]) ok(ratio(theme[ink], theme[under]) >= 4.5, `${name} ${ink} on ${under}: ${ratio(theme[ink], theme[under]).toFixed(2)}`);
  }
  for (const under of ["--brand", "--brand-hover"]) ok(ratio("#ffffff", theme[under]) >= 4.5, `${name} white on ${under}: ${ratio("#ffffff", theme[under]).toFixed(2)}`);
  ok(ratio(theme["--primary-ink"], theme["--primary"]) >= 4.5, `${name} main button text`);
  // Warm, never pink: red leads, by a little.
  for (const token of ["--bg", "--surface-sunken", "--surface-hover", "--glass-solid"]) {
    const [r, g, b] = rgb(theme[token]);
    ok(r >= g && r >= b && r - Math.min(g, b) <= 12, `${name} ${token} leans warm and stays neutral`);
  }
}
ok(["--low", "--medium", "--high"].every((tier) => ![light, dark].some((theme) => theme[tier] === theme["--brand"])), "no risk tier is brand red");

// ---- logo ---------------------------------------------------------------------

const art = new URL("../../assets/", import.meta.url);
for (const name of ["logo.png", "logo-dark.png"]) {
  ok(fs.readFileSync(new URL(`assets/${name}`, dist)).equals(fs.readFileSync(new URL(name, art))), `${name} is the original artwork`);
  ok(read("core/brand.js").split(`"assets/${name}"`).length === 2, `${name} is named once`);
}

console.log(`${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
