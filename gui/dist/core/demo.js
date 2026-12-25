// Deterministic demo disk for browser development. Every name here is invented.
// Only core/stub.js imports this file, and only outside the desktop app.
import { RULE_INFO } from "./groups.js";

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;
const DAY = 86400;

// label, regen, tier, warning for the rules the demo uses
const RULES = {
  "app-cache": ["app HTTP cache", "re-fetched by the app", "low"],
  "app-code-cache": ["app code cache", "recompiled on next launch", "low"],
  "app-gpu-cache": ["app GPU shader cache", "recompiled on next launch", "low"],
  "app-cachestorage": ["service worker cache", "re-fetched by the app", "low"],
  "container-cache": ["sandboxed app cache", "rebuilt by the app", "low"],
  "macos-user-cache": ["macOS per-app user caches", "rebuilt by the app", "low"],
  "google-updater-crx": ["Google Updater downloaded update packages", "re-downloaded when needed", "low"],
  "adobe-orphaned": ["Adobe support folders for uninstalled versions", "reinstall that version", "medium"],
  "claude-vm-bundles": ["Claude Desktop VM images", "re-downloaded by the app", "medium"],
  "npm-cache": ["npm content cache", "npm install", "low"],
  "npm-npx": ["npx one-off package downloads", "re-downloaded on next npx", "low"],
  "pnpm-store": ["pnpm content store", "pnpm install", "low"],
  "pip-cache2": ["pip wheel cache", "pip install", "low"],
  "uv-cache": ["uv package cache", "uv sync", "low"],
  "cargo-registry": ["cargo crate sources + archives", "cargo build", "low"],
  "gradle-cache": ["gradle dependency cache", "gradle build", "low"],
  "rustup-toolchains": ["rust toolchains", "rustup toolchain install", "high", "Removes installed compilers."],
  "homebrew-cache": ["homebrew downloads", "re-downloaded by brew", "low"],
  playwright: ["playwright browsers", "npx playwright install", "low"],
  "xcode-deriveddata": ["Xcode DerivedData", "rebuilt by Xcode", "low"],
  "xcode-archives": ["Xcode archives (shipped builds, dSYMs)", "cannot be rebuilt exactly", "high", "Needed to symbolicate crashes from shipped builds."],
  "simulator-devices": ["simulator devices + their data", "recreate in Xcode", "high", "Deletes app data inside simulators."],
  "simulator-caches": ["simulator caches", "rebuilt by Simulator", "low"],
  "node-modules": ["installed npm packages", "npm install", "medium"],
  "next-build": ["Next.js build cache", "next build", "low"],
  "rust-target": ["Rust build output", "cargo build", "low"],
  "hf-model-copy": ["Hugging Face downloads kept in a project", "downloaded again by the script that uses it", "medium", "a model can be withdrawn or need approval, so check that you can still get it"],
  "python-packages-copy": ["Python packages installed into a folder", "pip install --target again with the same versions", "medium", "a package you built yourself looks the same, so check that none of them is yours"],
  venv: ["Python virtualenv", "python -m venv && pip install", "medium"],
  "dist-dir": ["dist output (git-ignored)", "run the build", "medium"],
  "turbo-cache": ["Turborepo cache", "turbo run build", "low"],
  pycache: ["Python bytecode", "recreated by Python", "low"],
  "go-modcache": ["go module cache", "go mod download", "medium"],
  "docker-modules": ["Docker Desktop modules", "reinstalled by Docker Desktop", "high", "only when Docker is not running"],
  trash: ["Trash contents", "cannot be undone", "medium", "this is your Trash - check it before emptying"],
  "xdg-cache": ["XDG cache entries", "rebuilt on demand", "low"],
  "tmp-folders": ["per-user temp caches", "recreated by apps", "high", "Quit running apps first."],
  "system-cache": ["system-wide caches", "rebuilt by macOS", "high", "Needs an administrator."],
};

// what the two kinds of download hold, and who uses them
const DOWNLOADS = {
  "hf-model-copy": [["example/voice-small"], "3 files in this project use it, such as train.py"],
  "python-packages-copy": [["numpy==2.3.0", "onnxruntime==1.24.0", "pillow==12.0.0", "protobuf==7.1.0", "scipy==1.17.0", "tokenizers==0.23.0", "tqdm==4.70.0"], "1 file in this project uses it: run.sh"],
};

function randomizer(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PACKAGES = ("react react-dom next typescript esbuild webpack lodash rxjs three d3 vite rollup terser postcss tailwindcss eslint prettier "
  + "jest vitest playwright-core sharp prisma date-fns zod axios express fastify graphql mongoose sequelize electron socket.io "
  + "framer-motion lucide-react chart.js monaco-editor firebase aws-sdk stripe underscore moment core-js caniuse-lite browserslist "
  + "acorn chokidar rimraf glob minimatch semver yargs commander chalk debug uuid nanoid immer redux zustand swr").split(" ");
const CRATES = "tokio serde syn hyper reqwest rustls regex clap rayon image wgpu bindgen openssl-sys ring tower axum tracing sqlx libsqlite3-sys tauri wry objc2 windows-sys".split(" ");
const PROJECTS = [
  ["harbor-web", "next", 1.42], ["atlas-dashboard", "next", 1.18], ["field-notes", "next", 0.84], ["pixel-forge", "rust", 6.9],
  ["tidewater", "rust", 3.6], ["lumen-cli", "rust", 1.9], ["orchard-api", "node", 0.62], ["papertrail", "node", 0.44],
  ["invoice-kit", "node", 0.51], ["signal-lab", "python", 2.8], ["weather-model", "python", 4.3], ["scraper", "python", 0.7],
  ["mobile-shop", "node", 1.9], ["design-tokens", "node", 0.32], ["component-lab", "node", 0.96], ["trail-maps", "next", 1.05],
  ["game-jam", "node", 0.7], ["portfolio", "next", 0.58], ["old-client-site", "node", 0.81], ["thesis-tools", "python", 1.1],
];
const APPS = [
  ["Google/Chrome/Default", 4.1], ["Slack", 2.3], ["Discord", 1.6], ["Code", 1.9], ["Notion", 0.9], ["Figma", 1.2],
  ["Microsoft/Teams", 1.4], ["Signal", 0.4], ["Linear", 0.35], ["Obsidian", 0.22], ["Postman", 0.6], ["Zoom", 0.28],
];

/**
 * @param {{root?: string|null, mode?: string, scanId?: string, removed?: Set<string>, referenceRoots?: string[], excludedPaths?: string[], excludedRules?: string[]}} options
 */
export function buildDemoPayload({ root = null, mode = "whole", scanId = "demo", removed = new Set(), excludedPaths = [], excludedRules = [] } = {}) {
  const home = "/Users/you";
  const wholeDisk = root === "/";
  const now = Math.floor(Date.now() / 1000);
  const random = randomizer(20261223);
  const between = (low, high) => low + (high - low) * random();
  const nodes = [];
  const files = []; // { p, n, s, m }

  const add = (parent, name, { rule = null, own = 0, count = 0, days = 20, folded = 0 } = {}) => {
    const id = nodes.length;
    const info = rule ? RULES[rule] : null;
    nodes.push({
      n: name, p: parent, c: [], s: 0, o: Math.round(own), f: Math.round(count), m: now - Math.round(days * DAY), u: false,
      t: info ? info[2] : null, r: rule, g: info ? info[1] : null, x: "readable", k: folded,
    });
    if (parent >= 0) nodes[parent].c.push(id);
    return id;
  };
  const dirs = (parent, path) => path.split("/").reduce((at, name) => nodes[at].c.find((id) => nodes[id].n === name) ?? add(at, name), parent);
  const file = (parent, name, size, days) => {
    nodes[parent].o += Math.round(size);
    nodes[parent].f += 1;
    files.push({ p: parent, n: name, s: Math.round(size), m: now - Math.round(days * DAY) });
  };
  /** Spread `bytes` over named children with a long tail. */
  const spread = (parent, names, bytes, days = 30) => {
    const weights = names.map(() => random() ** 3 + 0.02);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    names.forEach((name, i) => {
      const size = (bytes * weights[i]) / total;
      const slash = name.lastIndexOf("/");
      add(slash < 0 ? parent : dirs(parent, name.slice(0, slash)), name.slice(slash + 1), { own: size, count: Math.max(1, size / (18 * KB)), days: days * between(0.6, 1.4), folded: random() < 0.3 ? Math.floor(between(2, 40)) : 0 });
    });
  };
  const hashes = (n) => Array.from({ length: n }, () => Math.floor(random() * 0xffffff).toString(16).padStart(6, "0"));

  // ---- frame ------------------------------------------------------------
  const top = add(-1, wholeDisk ? "/" : "you", { days: 0 });
  let user = top;
  if (wholeDisk) {
    const applications = add(top, "Applications", { days: 3 });
    for (const [name, size] of [["Xcode.app", 11.8], ["Final Cut Pro.app", 5.9], ["Logic Pro.app", 2.4], ["Google Chrome.app", 1.3], ["Figma.app", 0.6], ["Slack.app", 0.5], ["Docker.app", 2.1], ["Visual Studio Code.app", 0.7], ["Notion.app", 0.4], ["Blender.app", 1.1]]) {
      spread(add(applications, name), ["Contents/Frameworks", "Contents/Resources", "Contents/MacOS", "Contents/PlugIns"], size * GB, 60);
    }
    const system = add(top, "System", { days: 40 });
    spread(add(system, "Library"), ["Frameworks", "PrivateFrameworks", "AssetsV2", "Extensions", "Fonts", "Speech", "CoreServices", "Desktop Pictures"], 14.6 * GB, 40);
    spread(add(system, "Applications"), ["Music.app", "Photos.app", "Maps.app", "Mail.app", "Safari.app"], 1.1 * GB, 40);
    const library = add(top, "Library", { days: 6 });
    spread(add(library, "Caches", { rule: "system-cache", days: 2 }), ["com.apple.iconservices.store", "com.apple.amsengagementd", "Homebrew"], 1.7 * GB, 6);
    spread(add(library, "Application Support"), ["Apple", "Adobe", "GarageBand", "Logic"], 6.2 * GB, 200);
    const priv = add(top, "private", { days: 0 });
    file(dirs(priv, "var/vm"), "sleepimage", 8 * GB, 0);
    spread(dirs(priv, "var/folders"), hashes(5), 1.3 * GB, 2);
    spread(add(top, "opt"), ["homebrew/Cellar", "homebrew/lib", "homebrew/share"], 5.4 * GB, 30);
    user = add(add(top, "Users"), "you", { days: 0 });
  }

  // ---- Library ----------------------------------------------------------
  const library = add(user, "Library", { days: 0 });
  const support = add(library, "Application Support");
  for (const [name, size] of APPS) {
    const app = dirs(support, name);
    const cache = add(app, "Cache", { rule: "app-cache", days: between(0, 9) });
    spread(add(cache, "Cache_Data"), hashes(14), size * 0.62 * GB, 5);
    spread(add(app, "Code Cache", { rule: "app-code-cache", days: 1 }), ["js", "wasm"], size * 0.14 * GB, 4);
    spread(add(app, "GPUCache", { rule: "app-gpu-cache", days: 2 }), ["data_0", "data_1", "data_2"], size * 0.05 * GB, 4);
    spread(add(dirs(app, "Service Worker"), "CacheStorage", { rule: "app-cachestorage", days: 3 }), hashes(6), size * 0.19 * GB, 6);
    spread(app, ["IndexedDB", "Local Storage", "blob_storage"], size * 0.3 * GB, 12);
  }
  spread(add(support, "MobileSync"), ["Backup/00008120-000A1C", "Backup/00008101-001D2E"], 21.4 * GB, 140);
  spread(add(dirs(support, "Claude"), "vm_bundles", { rule: "claude-vm-bundles", days: 12 }), ["claudevm.bundle"], 9.7 * GB, 12);
  spread(add(dirs(support, "Adobe"), "After Effects 2022", { rule: "adobe-orphaned", days: 610 }), ["Presets", "Media Core Plug-ins", "Logs"], 1.3 * GB, 610);
  for (const [name, size] of [["OldNotes", 0.7], ["Sketchbook Trial", 0.42], ["TransferBuddy", 0.16]]) spread(add(support, name, { days: 420 }), ["Data", "Logs"], size * GB, 420);

  const caches = add(library, "Caches");
  for (const [name, size] of [
    ["com.spotify.client", 3.8], ["com.apple.Safari", 1.9], ["Google", 2.6], ["com.tinyspeck.slackmacgap", 0.7], ["com.figma.Desktop", 0.5],
    ["com.apple.Music", 1.2], ["ru.keepcoder.Telegram", 1.7], ["com.microsoft.VSCode.ShipIt", 0.9], ["com.apple.helpd", 0.06], ["com.hnc.Discord", 0.3],
    ["com.apple.dt.Xcode", 0.8], ["net.whatsapp.WhatsApp", 0.4], ["company.thebrowser.Browser", 1.1], ["com.linear", 0.12],
  ]) spread(add(caches, name, { rule: "macos-user-cache", days: between(0, 40) }), hashes(name.length % 9 + 5), size * GB, 14);
  spread(add(caches, "Homebrew", { rule: "homebrew-cache", days: 8 }), ["downloads", "Cask", "api", "bootsnap"], 4.4 * GB, 30);
  spread(add(caches, "ms-playwright", { rule: "playwright", days: 31 }), ["chromium-1148", "chromium-1155", "firefox-1466", "webkit-2104"], 2.6 * GB, 31);
  const containers = add(library, "Containers");
  for (const [name, size] of [["com.apple.Safari", 0.6], ["com.apple.mail", 0.9], ["com.apple.Photos", 0.4], ["ru.keepcoder.Telegram", 1.2], ["com.apple.podcasts", 2.2]]) {
    spread(add(dirs(containers, `${name}/Data/Library`), "Caches", { rule: "container-cache", days: between(0, 12) }), hashes(6), size * GB, 7);
  }
  // No rule claims the virtual disk; docker-modules is a small folder in ~/.docker.
  file(dirs(containers, "com.docker.docker/Data/vms/0/data"), "Docker.raw", 31.5 * GB, 1);
  add(add(user, ".docker"), "modules", { rule: "docker-modules", own: 0.4 * GB, count: 38, days: 12 });
  spread(add(library, "Messages"), ["Attachments/2a", "Attachments/4f", "Attachments/9c", "Attachments/d1"], 11.2 * GB, 200);
  spread(add(library, "Mail"), ["V10/Inbox.mbox", "V10/Archive.mbox"], 3.9 * GB, 60);
  spread(add(library, "Photos"), ["Libraries"], 0.7 * GB, 20);
  const developer = add(library, "Developer");
  const xcode = add(developer, "Xcode");
  spread(add(xcode, "DerivedData", { rule: "xcode-deriveddata", days: 4 }), [...hashes(8).map((hash) => `TrailMaps-${hash}`), "ModuleCache.noindex"], 14.2 * GB, 20);
  spread(add(xcode, "Archives", { rule: "xcode-archives", days: 45 }), ["2026-03-02", "2026-05-18", "2026-09-30", "2026-11-08"], 5.6 * GB, 120);
  const simulator = add(developer, "CoreSimulator");
  spread(add(simulator, "Devices", { rule: "simulator-devices", days: 16 }), hashes(7).map((hash) => `${hash.toUpperCase()}-8A1F-4C02`), 12.7 * GB, 40);
  spread(add(simulator, "Caches", { rule: "simulator-caches", days: 16 }), ["dyld"], 3.1 * GB, 16);
  if (wholeDisk) spread(add(library, "Logs"), ["DiagnosticReports", "CoreSimulator"], 0.2 * GB, 10);

  // ---- tool caches ------------------------------------------------------
  const npm = add(user, ".npm");
  spread(add(npm, "_cacache", { rule: "npm-cache", days: 2 }), ["content-v2", "index-v5", "tmp"], 5.3 * GB, 20);
  spread(add(npm, "_npx", { rule: "npm-npx", days: 9 }), hashes(9), 1.1 * GB, 30);
  spread(add(dirs(library, "pnpm"), "store", { rule: "pnpm-store", days: 6 }), ["v3/files/00", "v3/files/4a", "v3/files/9f", "v10"], 3.4 * GB, 25);
  const cargo = add(user, ".cargo");
  const registry = add(cargo, "registry", { rule: "cargo-registry", days: 3 });
  spread(add(registry, "src"), CRATES, 2.1 * GB, 50);
  spread(add(registry, "cache"), CRATES.slice(0, 14), 0.6 * GB, 50);
  spread(add(dirs(user, ".rustup"), "toolchains", { rule: "rustup-toolchains", days: 22 }), ["stable-aarch64-apple-darwin", "nightly-aarch64-apple-darwin", "1.84.0-aarch64-apple-darwin"], 4.2 * GB, 60);
  spread(add(dirs(user, ".gradle"), "caches", { rule: "gradle-cache", days: 71 }), ["modules-2", "8.9", "transforms-4", "jars-9"], 3.7 * GB, 71);
  spread(add(dirs(user, "go/pkg"), "mod", { rule: "go-modcache", days: 33 }), ["github.com", "golang.org", "google.golang.org", "cache"], 1.8 * GB, 40);
  const cache = add(user, ".cache");
  spread(add(cache, "uv", { rule: "uv-cache", days: 5 }), ["archive-v0", "wheels-v5", "simple-v16"], 4.9 * GB, 20);
  spread(add(cache, "pip", { rule: "pip-cache2", days: 51 }), ["http-v2", "wheels"], 1.4 * GB, 60);
  spread(add(cache, "huggingface", { rule: "xdg-cache", days: 88 }), ["hub/models--mistral", "hub/models--whisper", "hub/models--clip"], 8.8 * GB, 88);
  spread(add(cache, "fontconfig", { rule: "xdg-cache", days: 200 }), hashes(3), 14 * MB, 200);

  // ---- projects ---------------------------------------------------------
  const code = add(user, "Projects");
  const lab = add(add(code, "voice-lab", { days: 3, own: 90 * KB, count: 9 }), "experiments", { days: 3 });
  spread(add(lab, "run-14", { days: 3 }), ["checkpoints", "samples"], 3.4 * GB, 3);
  spread(add(lab, "corpus", { days: 40 }), ["clean", "raw"], 1.9 * GB, 40);
  spread(add(add(lab, "models"), "models--example--voice-small", { rule: "hf-model-copy", days: 12 }), ["blobs"], 1.2 * GB, 12);
  spread(add(lab, "libs", { rule: "python-packages-copy", days: 12 }), ["numpy", "scipy", "onnxruntime"], 640 * MB, 12);
  spread(add(lab, "downloads", { days: 60 }), ["sets"], 820 * MB, 60);
  for (const [name, kind, size] of PROJECTS) {
    const age = between(1, 260);
    const project = add(code, name, { days: age, own: between(20, 400) * KB, count: 14 });
    spread(add(project, "src"), ["app", "components", "lib", "assets", "styles", "tests"], between(2, 60) * MB, age);
    spread(add(project, ".git"), ["objects", "refs", "hooks"], between(8, 220) * MB, age);
    if (kind === "rust") {
      const target = add(project, "target", { rule: "rust-target", days: age });
      for (const profile of ["debug", "release"]) {
        const out = add(target, profile);
        spread(add(out, "deps"), CRATES.slice(0, 18), size * (profile === "debug" ? 0.48 : 0.2) * GB, age);
        spread(add(out, "build"), CRATES.slice(6, 16), size * 0.06 * GB, age);
        if (profile === "debug") spread(add(out, "incremental"), hashes(6), size * 0.2 * GB, age);
      }
    } else if (kind === "python") {
      const env = add(project, ".venv", { rule: "venv", days: age });
      spread(dirs(env, "lib/python3.12/site-packages"), ["torch", "numpy", "scipy", "pandas", "transformers", "sklearn", "matplotlib", "PIL", "cv2", "pip", "sympy", "networkx"], size * GB, age);
      spread(add(project, "__pycache__", { rule: "pycache", days: age }), ["cpython-312"], 3 * MB, age);
      spread(add(project, "data"), ["raw", "processed", "checkpoints"], between(0.2, 2.4) * GB, age);
    } else {
      const modules = add(project, "node_modules", { rule: "node-modules", days: age });
      const start = Math.floor(random() * 12);
      const chosen = PACKAGES.slice(start, start + 34);
      const share = kind === "next" ? 0.55 : 0.92;
      spread(modules, chosen, size * share * GB, age);
      for (const id of nodes[modules].c.slice(0, 16)) {
        const bytes = nodes[id].o;
        if (bytes < 6 * MB) continue;
        nodes[id].o = Math.round(bytes * 0.1);
        spread(id, ["dist", "lib", "esm", "node_modules"], bytes * 0.9, age);
      }
      if (kind === "next") {
        const next = add(project, ".next", { rule: "next-build", days: age });
        spread(add(next, "cache"), ["webpack", "images", "swc", "fetch-cache"], size * 0.36 * GB, age);
        spread(next, ["server", "static", "trace"], size * 0.09 * GB, age);
      } else if (random() < 0.5) spread(add(project, "dist", { rule: "dist-dir", days: age }), ["assets", "js"], between(4, 90) * MB, age);
    }
  }
  const monorepo = add(code, "studio-monorepo", { days: 2, count: 20, own: 300 * KB });
  spread(add(monorepo, ".turbo", { rule: "turbo-cache", days: 2 }), ["cache", "daemon"], 1.6 * GB, 4);
  spread(add(monorepo, "node_modules", { rule: "node-modules", days: 2 }), PACKAGES, 2.4 * GB, 10);
  spread(add(monorepo, "packages"), ["ui", "web", "docs", "config", "email"], 180 * MB, 5);

  // ---- personal files ---------------------------------------------------
  const movies = add(user, "Movies", { days: 5 });
  const raw = add(movies, "Raw Footage", { days: 160 });
  [["DJI_0412.MP4", 9.6, 402], ["DJI_0413.MP4", 7.2, 402], ["A001_C004_0817.mov", 14.8, 128], ["A001_C007_0817.mov", 6.1, 128], ["interview-take-2.mov", 4.4, 211]].forEach(([n, s, d]) => file(raw, n, s * GB, d));
  const exports = add(movies, "Exports", { days: 5 });
  [["trailer-final.mov", 3.1, 19], ["trailer-final-2.mov", 3.1, 18], ["wedding-cut.mp4", 5.7, 333], ["reel-2025.mp4", 1.9, 290]].forEach(([n, s, d]) => file(exports, n, s * GB, d));
  file(dirs(movies, "Screen Recordings"), "Screen Recording 2026-04-11.mov", 2.7 * GB, 256);
  const pictures = add(user, "Pictures", { days: 1 });
  const photos = add(pictures, "Photos Library.photoslibrary", { days: 1 });
  spread(add(photos, "originals"), "0123456789ABCDEF".split(""), 38.6 * GB, 300);
  spread(add(photos, "resources"), ["derivatives", "renders", "cpl"], 6.3 * GB, 100);
  spread(add(photos, "database"), ["search", "Photos.sqlite"], 1.2 * GB, 1);
  const lightroom = add(pictures, "Lightroom", { days: 48 });
  file(lightroom, "Catalog Previews.lrdata", 4.8 * GB, 48);
  file(lightroom, "Catalog.lrcat", 1.3 * GB, 48);
  const downloads = add(user, "Downloads", { days: 0, own: 640 * MB, count: 212 });
  [["ubuntu-24.04-desktop.iso", 5.8, 318], ["Xcode_16.2.xip", 3.3, 201], ["project-archive.zip", 2.9, 97], ["project-archive (1).zip", 2.9, 97], ["dataset-2024.tar.gz", 4.6, 412], ["figma-export.zip", 0.9, 34], ["Docker.dmg", 0.6, 150], ["lecture-07.mp4", 1.4, 188], ["keynote-assets.zip", 1.1, 72]].forEach(([n, s, d]) => file(downloads, n, s * GB, d));
  const documents = add(user, "Documents", { days: 1, own: 820 * MB, count: 604 });
  file(add(documents, "Virtual Machines", { days: 233 }), "Windows 11.utm", 27.4 * GB, 233);
  const backups = add(documents, "Archive 2023", { days: 700 });
  [["site-backup-2023.tar", 6.6, 720], ["phone-photos-2022.zip", 8.2, 990], ["trailer-final.mov", 3.1, 19]].forEach(([n, s, d]) => file(backups, n, s * GB, d));
  spread(add(documents, "Clients"), ["Harborview", "Northline", "Oak and Rye", "Cobalt"], 5.1 * GB, 180);
  const desktop = add(user, "Desktop", { days: 0, own: 310 * MB, count: 58 });
  file(desktop, "presentation-draft.key", 0.8 * GB, 14);
  const music = add(user, "Music", { days: 90 });
  spread(add(music, "Music"), ["Media.localized", "Music Library.musiclibrary"], 7.7 * GB, 250);
  file(add(music, "Logic", { days: 90 }), "session-12-stems.wav", 2.2 * GB, 90);
  spread(add(user, ".Trash", { rule: "trash", days: 7 }), ["old-renders", "IMG exports", "installer.pkg"], 6.4 * GB, 30);

  // ---- long tail: many small folders, so lists and the map feel real -----
  const archiveNames = ["notes", "exports", "photos", "drafts", "receipts", "scans", "assets", "references", "old", "misc"];
  for (let i = 0; i < 90; i += 1) {
    const year = 2016 + (i % 10);
    const folder = add(dirs(documents, `Library/${year}`), `${archiveNames[i % 10]}-${String(i).padStart(2, "0")}`, { days: (2026 - year) * 365 + 20 });
    spread(folder, archiveNames.slice(0, 4 + (i % 5)), between(4, 160) * MB, (2026 - year) * 365 + 20);
  }

  // ---- settle -----------------------------------------------------------
  const SCALE = 0.72; // brings the disk to a believable three quarters full
  for (const node of nodes) node.o = Math.round(node.o * SCALE);
  for (const entry of files) entry.s = Math.round(entry.s * SCALE);
  const pathCache = new Map([[0, wholeDisk ? "/" : home]]);
  const pathOf = (id) => {
    if (!pathCache.has(id)) pathCache.set(id, `${pathOf(nodes[id].p).replace(/\/$/, "")}/${nodes[id].n}`);
    return pathCache.get(id);
  };
  const gone = (id) => removed.has(pathOf(id)) || excludedPaths.includes(pathOf(id));
  const dead = new Set();
  nodes.forEach((node, id) => { if (id && (dead.has(node.p) || gone(id))) dead.add(id); });
  // A chosen folder is the subtree with that path, or the whole home.
  let rootId = 0;
  if (root && !wholeDisk) rootId = Math.max(0, nodes.findIndex((_, id) => pathOf(id) === root));
  const keep = [];
  const remap = new Map();
  nodes.forEach((node, id) => {
    if (dead.has(id) || id < rootId || (id !== rootId && !remap.has(node.p))) return;
    remap.set(id, keep.length);
    keep.push(id);
  });
  const out = keep.map((id) => ({
    ...nodes[id],
    p: id === rootId ? -1 : remap.get(nodes[id].p),
    c: nodes[id].c.filter((child) => remap.has(child)).map((child) => remap.get(child)),
  }));
  for (const node of out) if (node.r && excludedRules.includes(node.r)) Object.assign(node, { r: null, t: null, g: null });
  for (const node of out) node.s = node.o;
  for (let id = out.length - 1; id > 0; id -= 1) {
    const parent = out[out[id].p];
    parent.s += out[id].s;
    parent.f += out[id].f;
    parent.m = Math.max(parent.m, out[id].m);
  }
  const oldId = (id) => keep[id];
  const mapFiles = files.filter((entry) => remap.has(entry.p)).map((entry) => ({ ...entry, p: remap.get(entry.p) })).sort((a, b) => b.s - a.s);
  const filePath = (entry) => `${pathOf(oldId(entry.p)).replace(/\/$/, "")}/${entry.n}`;

  const findings = [];
  out.forEach((node, id) => {
    if (!node.r) return;
    const path = pathOf(oldId(id));
    const [label, regen, tier, warning = ""] = RULES[node.r];
    findings.push({
      node_id: id, rule_id: node.r, tier, label, regen, warning, source: "static", reclaimable_size: node.s, path,
      can_clean: !wholeDisk || path.startsWith(`${home}/`),
      to_trash: node.r in DOWNLOADS, contents: DOWNLOADS[node.r]?.[0] || [], used_by: DOWNLOADS[node.r]?.[1] || "",
    });
  });
  const CHECKED = "Looks like an unmodified download. Checked fully before cleaning";
  const big = (path, label, reasons, parts = []) => {
    const id = out.findIndex((_, at) => pathOf(oldId(at)) === path);
    return id < 0 || !out[id].s ? null : { path, label, size: out[id].s, modified: out[id].m, reasons, parts: parts.filter(Boolean) };
  };
  const made = (path) => `Holds ${(out[out.findIndex((_, at) => pathOf(oldId(at)) === path)]?.s / GB || 0).toFixed(1)} GB of models, data or media with no record of where they came from`;
  const labPath = `${home}/Projects/voice-lab/experiments`;
  const bigFolders = [
    big(labPath, "in-use", ["corpus: A program has a file in it open", "7 files in this project use it, such as README.md"], [
      big(`${labPath}/run-14`, "made-here", [made(`${labPath}/run-14`), "2 files in this project use it, such as eval.py"]),
      big(`${labPath}/corpus`, "in-use", ["A program has a file in it open"]),
      big(`${labPath}/models`, "downloadable", [`models--example--voice-small: ${CHECKED}`], [
        big(`${labPath}/models/models--example--voice-small`, "downloadable", [CHECKED, DOWNLOADS["hf-model-copy"][1]]),
      ]),
      big(`${labPath}/downloads`, "maybe-downloadable", ["README.md has a link to a file called speech-set.tar.gz"]),
      big(`${labPath}/libs`, "downloadable", [CHECKED, DOWNLOADS["python-packages-copy"][1]]),
    ]),
  ].filter(Boolean);
  const reclaimable = findings.reduce((sum, finding) => sum + finding.reclaimable_size, 0);

  // ---- analysis ---------------------------------------------------------
  const CATEGORY = { mov: "Video", mp4: "Video", iso: "Archives", zip: "Archives", gz: "Archives", tar: "Archives", dmg: "Archives", wav: "Audio", key: "Documents" };
  const category = (name) => CATEGORY[name.split(".").pop().toLowerCase()] || "Other";
  const insight = (entry) => ({ path: filePath(entry), name: entry.n, reclaimable_size: entry.s, logical_size: entry.s, mtime: entry.m, category: category(entry.n) });
  const smallNames = ["IMG_", "scan-", "export-", "clip-", "mix-", "slides-"];
  const smallExt = ["jpg", "pdf", "zip", "mp4", "wav", "key"];
  const smallCategory = ["Images", "Documents", "Archives", "Video", "Audio", "Documents"];
  const small = Array.from({ length: 180 }, (_, i) => {
    const kind = i % 6;
    const year = 2016 + (i % 10);
    const size = Math.round((560 - i * 2.9) * MB * between(0.92, 1));
    const name = `${smallNames[kind]}${String(1200 + i * 7)}.${smallExt[kind]}`;
    return { path: `${home}/Documents/Library/${year}/${name}`, name, reclaimable_size: size, logical_size: size, mtime: now - Math.round(((2026 - year) * 365 + 20 + (i % 40)) * DAY), category: smallCategory[kind] };
  });
  const inventory = [...mapFiles.map(insight), ...(rootId ? [] : small)].sort((a, b) => b.reclaimable_size - a.reclaimable_size);
  const personal = mode !== "cache";
  const deep = mode === "all";

  const twin = (hash, size, paths) => ({
    hash: hash.repeat(8).slice(0, 64), logical_size: size, reclaimable_size: size * (paths.length - 1),
    files: paths.map(([path, days]) => ({ path, name: path.split("/").pop(), reclaimable_size: size, logical_size: size, mtime: now - days * DAY, category: category(path) })),
  });
  const duplicates = deep ? [
    twin("a41c09fe", Math.round(3.1 * GB), [[`${home}/Movies/Exports/trailer-final.mov`, 19], [`${home}/Movies/Exports/trailer-final-2.mov`, 18], [`${home}/Documents/Archive 2023/trailer-final.mov`, 19]]),
    twin("7be2d113", Math.round(2.9 * GB), [[`${home}/Downloads/project-archive.zip`, 97], [`${home}/Downloads/project-archive (1).zip`, 97]]),
    twin("19cc55ab", Math.round(410 * MB), [[`${home}/Documents/Clients/Northline/brand-film.mp4`, 240], [`${home}/Downloads/brand-film.mp4`, 236]]),
    twin("e0f7782d", Math.round(96 * MB), [[`${home}/Desktop/contract-scans.pdf`, 51], [`${home}/Documents/Clients/Cobalt/contract-scans.pdf`, 52], [`${home}/Downloads/contract-scans.pdf`, 51], [`${home}/Documents/Library/2024/contract-scans.pdf`, 50]]),
    twin("5d3a90c4", Math.round(38 * MB), [[`${home}/Pictures/Lightroom/preset-pack.zip`, 400], [`${home}/Downloads/preset-pack.zip`, 402]]),
  ].map((group) => ({ ...group, files: group.files.filter((entry) => !removed.has(entry.path)) }))
    .filter((group) => group.files.length > 1)
    .map((group) => ({ ...group, reclaimable_size: group.logical_size * (group.files.length - 1) })) : [];

  const media = {
    schema: 1, complete: deep, image_candidates: deep ? 1842 : 0, video_candidates: deep ? 63 : 0, audio_candidates: deep ? 118 : 0, skipped: deep ? 7 : 0,
    groups: deep ? [
      ["similar-1", "image", "perceptual hash", 962, [["Pictures/Lightroom/coast-1.jpg", 24], ["Pictures/Lightroom/coast-1-edit.jpg", 21], ["Desktop/coast-crop.jpg", 9]]],
      ["similar-2", "video", "sampled frames", 914, [["Movies/Exports/reel-2025.mp4", 1945], ["Movies/Exports/reel-2025-small.mp4", 312]]],
      ["similar-3", "audio", "sampled spectrum", 931, [["Music/Logic/session-12-mix.wav", 210], ["Music/Logic/session-12-mix-b.wav", 209]]],
    ].map(([id, kind, algorithm, similarity_millis, entries]) => ({
      id, kind, algorithm, similarity_millis,
      files: entries.map(([path, size]) => ({ path: `${home}/${path}`, allocated_bytes: size * MB, logical_bytes: size * MB, modified_at: now - 60 * DAY })),
    })) : [],
    warnings: deep ? ["7 files could not be decoded and were skipped."] : [],
  };

  const owner = (path, id, size, state, confidence) => ({
    path: `${home}/Library/${path}`, owner_identifier: id, allocated_bytes: Math.round(size * GB), state, confidence_millis: confidence, catalog_complete: true,
    explanation: state === "possible-leftover" ? "No installed app matches this name. It may still be used by a tool or an app kept somewhere else." : state === "installed-match" ? "Matches an installed app." : "The name does not say which app this belongs to.",
  });
  const ownership = personal ? [
    owner("Application Support/OldNotes", "OldNotes", 0.7, "possible-leftover", 820),
    owner("Application Support/Sketchbook Trial", "Sketchbook Trial", 0.42, "possible-leftover", 780),
    owner("Containers/com.example.photobooth-pro", "com.example.photobooth-pro", 0.31, "possible-leftover", 860),
    owner("Application Support/TransferBuddy", "TransferBuddy", 0.16, "possible-leftover", 640),
    owner("Application Support/Google/Chrome", "Google Chrome", 5.3, "installed-match", 950),
    owner("Application Support/Slack", "Slack", 3, "installed-match", 980),
    owner("Application Support/Figma", "Figma", 1.6, "installed-match", 980),
    owner("Application Support/Notion", "Notion", 1.2, "installed-match", 980),
    owner("Application Support/default.store", "default.store", 0.05, "unresolved", 300),
    owner("Application Support/CrashHelper", "CrashHelper", 0.02, "unresolved", 280),
  ] : [];

  const projectOf = new Map();
  for (const finding of findings) {
    const match = /^(.*\/Projects\/[^/]+)\//.exec(finding.path);
    if (match) projectOf.set(match[1], [...(projectOf.get(match[1]) || []), finding]);
  }
  const ecosystems = { "node-modules": ["Node.js", "package.json"], "rust-target": ["Rust", "Cargo.toml"], venv: ["Python", "pyproject.toml"] };
  const projects = [...projectOf].map(([path, list]) => {
    const bytes = list.reduce((sum, finding) => sum + finding.reclaimable_size, 0);
    const [ecosystem, manifest] = ecosystems[(list.find((finding) => ecosystems[finding.rule_id]) || {}).rule_id] || ["Other", "Makefile"];
    return {
      root: path, ecosystem, manifest, lockfile_present: !path.endsWith("scraper"), repository_present: true, artifact_paths: list.map((finding) => finding.path),
      artifact_bytes: bytes, estimated_regeneration_seconds: Math.round(20 + bytes / (18 * MB)), estimated_bandwidth_bytes: ecosystem === "Rust" ? null : Math.round(bytes * 0.3),
      rebuild_cost: bytes > 3 * GB ? "high" : bytes > GB ? "moderate" : "low", confidence_millis: 900, evidence: [manifest],
    };
  }).sort((a, b) => b.artifact_bytes - a.artifact_bytes);

  const capacity = 494 * 1000 ** 3;
  // The same disk whatever folder was scanned, minus what was "cleaned".
  const everything = nodes.reduce((sum, node, id) => sum + (dead.has(id) ? 0 : node.o), 0);
  const homeUsed = out[0].s;
  const free = Math.max(12 * GB, Math.round(capacity - everything - (wholeDisk ? 6 : 55) * GB));
  const delta = (label, change, fileDelta) => ({ label, allocated_delta: Math.round(change * GB), logical_delta: Math.round(change * GB), file_delta: fileDelta });
  const forecast = {
    schema: 1, snapshot_count: 9, span_days_millis: 41_300, growth_bytes_per_day: Math.round(0.62 * GB), confidence_millis: 740,
    days_until_low_space: 38, low_space_threshold_bytes: Math.round(capacity * 0.1),
    anomalies: [{ scope: "category", label: "Video", observed_delta_bytes: Math.round(9.6 * GB), baseline_delta_bytes: Math.round(0.8 * GB), severity: "warning", explanation: "The newest change is much larger than the usual one." }],
    explanation: "Growth uses a median pairwise slope across local snapshots. Forecasts are estimates.",
  };
  const growth = {
    from_snapshot_id: "snap-8", to_snapshot_id: "snap-9", elapsed_ms: 6.2 * 86_400_000, allocated_delta: Math.round(11.8 * GB), logical_delta: Math.round(12.1 * GB), file_delta: 18_422,
    categories: [delta("Video", 9.6, 4), delta("Code", 1.4, 16_210), delta("Images", 1.1, 388), delta("Archives", -0.6, -2)],
    directories: [delta("Movies", 9.6, 4), delta("Projects", 1.9, 17_004), delta("Library", 0.9, 1_390), delta("Downloads", -0.6, -2)],
  };

  const insights = [
    ...findings.map((finding) => ({
      schema: 1, id: `cache-${finding.node_id}`, kind: "cache-artifact", title: finding.label, explanation: `Matched by a cleanup rule. Restore: ${finding.regen}.`,
      paths: [finding.path], node_ids: [finding.node_id], estimated_reclaimable_bytes: finding.reclaimable_size, confidence_millis: 1000, risk: finding.tier,
      recoverability: "regenerate", category: "Cache", modified_at: null, evidence: [{ key: "rule-id", value: finding.rule_id }], provenance: "rule",
      permitted_actions: finding.can_clean ? ["reveal", "purge-cache"] : ["reveal"],
    })),
    ...(personal ? inventory.slice(0, 60).map((entry, i) => ({
      schema: 1, id: `large-${i}`, kind: "large-file", title: `Large ${entry.category.toLowerCase()} file`, explanation: "One of the largest files in this scan. Review it yourself.",
      paths: [entry.path], node_ids: [], estimated_reclaimable_bytes: entry.reclaimable_size, confidence_millis: 1000, risk: "high", recoverability: "none", category: entry.category,
      modified_at: entry.mtime, evidence: [], provenance: "analyzer", permitted_actions: ["reveal"],
    })) : []),
    ...duplicates.map((group) => ({
      schema: 1, id: `duplicate-${group.hash.slice(0, 8)}`, kind: "exact-duplicate", title: `${group.files.length} exact copies`, explanation: "Every byte matched across these files.",
      paths: group.files.map((entry) => entry.path), node_ids: [], estimated_reclaimable_bytes: group.reclaimable_size, confidence_millis: 1000, risk: "medium",
      recoverability: "platform-trash", category: "Duplicate", modified_at: null, evidence: [], provenance: "analyzer", permitted_actions: ["reveal", "trash-verified-duplicate", "quarantine-verified-duplicate"],
    })),
  ];

  const categoryRow = (name, count, size) => ({ category: name, files: count, reclaimable_size: Math.round(size * GB), logical_size: Math.round(size * 1.02 * GB) });
  return {
    schema: 2, scan_id: scanId, mode, root_path: wholeDisk ? "/" : pathOf(rootId), home_path: home,
    stats: {
      dirs: 184_206, files: 1_962_418, bytes: homeUsed, unreadable: 3, elapsed_ms: 21_400, reclaimable_bytes: reclaimable,
      allocated_reference_bytes: homeUsed, logical_bytes: Math.round(homeUsed * 1.04), shared_or_snapshot_bytes: Math.round(6.1 * GB), excluded: 0,
      unreadable_paths: [`${home}/Library/Application Support/AddressBook`, `${home}/Library/Suggestions`, `${home}/Library/HomeKit`], excluded_paths: [...excludedPaths],
      volume_capacity: capacity, volume_free: free,
    },
    findings,
    analysis: {
      mode, inventory_files: personal ? 1_962_418 : 0,
      categories: personal ? [
        categoryRow("Video", 1_204, 71.4), categoryRow("Images", 88_310, 49.7), categoryRow("Other", 1_204_882, 88.2), categoryRow("Archives", 2_411, 34.6),
        categoryRow("Code", 601_244, 13.8), categoryRow("Audio", 9_120, 10.1), categoryRow("Documents", 14_202, 6.9), categoryRow("Text & Data", 40_120, 5.2), categoryRow("Applications", 925, 3.3),
      ] : [],
      largest_files: personal ? inventory.slice(0, 200) : [],
      old_large_files: personal ? inventory.filter((entry) => entry.mtime < now - 90 * DAY && entry.reclaimable_size > 10 * MB).slice(0, 200) : [],
      duplicate_groups: duplicates, duplicate_reclaimable_bytes: duplicates.reduce((sum, group) => sum + group.reclaimable_size, 0),
      content_analysis_complete: deep, hash_cache_hits: deep ? 812 : 0, hash_cache_misses: deep ? 64 : 0, warnings: [],
    },
    media,
    intelligence: { schema: 1, ownership, projects, forecast },
    offload: { compiled: false, configured_providers: [], per_request_consent_required: true, authority: "connector results cannot authorize local deletion" },
    insights, big_folders: mode === "cache" ? [] : bigFolders, growth: personal ? growth : null, snapshot_saved: true, change_monitoring: true,
    map_files: mapFiles, nodes: out,
  };
}

export const demoRuleIds = () => Object.keys(RULE_INFO);
