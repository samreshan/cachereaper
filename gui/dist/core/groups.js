// Which section a finding belongs to, and what to call it. Pure: tested against
// gui/rules.generated.json by gui/tests/groups.test.mjs, so a new rule without
// an entry here fails the build instead of landing in the wrong place.

export const GROUPS = Object.freeze({
  apps: { id: "apps", title: "App Caches", icon: "apps", blurb: "Temporary files your apps rebuild on their own." },
  developer: { id: "developer", title: "Developer Junk", icon: "developer", blurb: "Build output, packages and tool caches you can recreate." },
  system: { id: "system", title: "System Junk", icon: "system", blurb: "Trash, temporary files, logs and shared caches." },
});
export const GROUP_IDS = Object.freeze(Object.keys(GROUPS));

const A = "apps";
const D = "developer";
const S = "system";

/** rule id -> [group, readable title] */
export const RULE_INFO = Object.freeze({
  // Apps
  "app-cache": [A, "App web cache"],
  "app-code-cache": [A, "App code cache"],
  "app-gpu-cache": [A, "App graphics cache"],
  "app-cachestorage": [A, "App offline cache"],
  "container-cache": [A, "Sandboxed app cache"],
  "macos-user-cache": [A, "App cache"],
  "google-updater-crx": [A, "Google update downloads"],
  "adobe-orphaned": [A, "Old Adobe support files"],
  "claude-cache-noindex": [A, "Claude Desktop web cache"],
  "claude-vm-bundles": [A, "Claude Desktop VM images"],
  "app-cache-win": [A, "App web cache"],
  "app-code-cache-win": [A, "App code cache"],
  "app-gpu-cache-win": [A, "App graphics cache"],
  "app-cachestorage-win": [A, "App offline cache"],
  "local-app-cache-win": [A, "App cache"],
  "local-app-code-cache-win": [A, "App code cache"],
  "local-app-gpu-cache-win": [A, "App graphics cache"],

  // Developer: packages and tools
  "npm-npx": [D, "npx downloads"],
  "npm-cache": [D, "npm cache"],
  "npm-logs": [D, "npm logs"],
  "yarn-cache": [D, "Yarn cache"],
  "yarn-cache2": [D, "Yarn global cache"],
  "pnpm-store": [D, "pnpm store"],
  "bun-cache": [D, "Bun cache"],
  "pip-cache": [D, "pip cache"],
  "pip-cache2": [D, "pip cache"],
  "uv-cache": [D, "uv cache"],
  "poetry-cache": [D, "Poetry cache"],
  "cargo-registry": [D, "Cargo crates"],
  "cargo-git": [D, "Cargo git checkouts"],
  "go-build": [D, "Go build cache"],
  "go-modcache": [D, "Go modules"],
  "gradle-cache": [D, "Gradle cache"],
  "gradle-daemon": [D, "Gradle logs"],
  "maven-repo": [D, "Maven repository"],
  "composer-cache": [D, "Composer cache"],
  "composer-cache2": [D, "Composer cache"],
  "cocoapods-cache": [D, "CocoaPods cache"],
  "node-gyp": [D, "node-gyp headers"],
  puppeteer: [D, "Puppeteer browsers"],
  playwright: [D, "Playwright browsers"],
  "playwright-go": [D, "Playwright browsers for Go"],
  prisma: [D, "Prisma engines"],
  hardhat: [D, "Hardhat compilers"],
  "homebrew-cache": [D, "Homebrew downloads"],
  "swiftpm-cache": [D, "Swift packages cache"],
  "deno-cache": [D, "Deno cache"],
  "flutter-tool": [D, "Dart tool state"],
  "pub-cache": [D, "Dart and Flutter packages"],
  "nuget-packages": [D, "NuGet packages"],
  "rustup-toolchains": [D, "Rust toolchains"],
  "android-ndk": [D, "Android NDK versions"],
  "docker-modules": [D, "Docker Desktop modules"],
  "codex-runtimes": [D, "Codex runtimes"],
  "codex-packages": [D, "Codex packages"],
  "codex-logs": [D, "Old Codex logs"],
  "codex-worktree": [D, "Finished Codex worktrees"],
  "claude-code-tmp": [D, "Claude Code scratch files"],
  "brag-work": [D, "Brag video working files"],
  "antigravity-backup": [D, "Old Antigravity backup"],
  "vscode-vsix": [D, "VS Code extension installers"],
  "vscode-cacheddata": [D, "VS Code compiled cache"],
  "vscode-obsolete-ext": [D, "Old editor extensions"],
  "xcode-deriveddata": [D, "Xcode derived data"],
  "xcode-logs": [D, "Xcode device logs"],
  "xcode-archives": [D, "Xcode archives"],
  "simulator-caches": [D, "Simulator caches"],
  "simulator-devices": [D, "Simulator devices"],
  "simulator-dyld": [D, "Simulator system caches"],
  "npm-cache-win": [D, "npm cache"],
  "yarn-cache-win": [D, "Yarn cache"],
  "yarn-berry-win": [D, "Yarn global cache"],
  "pnpm-store-win": [D, "pnpm store"],
  "pip-cache-win": [D, "pip cache"],
  "uv-cache-win": [D, "uv cache"],
  "poetry-cache-win": [D, "Poetry cache"],
  "virtualenv-win": [D, "virtualenv downloads"],
  "go-build-win": [D, "Go build cache"],
  "composer-cache-win": [D, "Composer cache"],
  "nuget-http-win": [D, "NuGet download cache"],
  "nuget-plugins-win": [D, "NuGet plugin cache"],
  "node-gyp-win": [D, "node-gyp headers"],
  "playwright-win": [D, "Playwright browsers"],
  "deno-win": [D, "Deno cache"],
  "electron-win": [D, "Electron downloads"],
  "electron-builder-win": [D, "electron-builder downloads"],
  "pub-cache-win": [D, "Dart and Flutter packages"],
  "vscode-vsix-win": [D, "VS Code extension installers"],
  "vscode-cacheddata-win": [D, "VS Code compiled cache"],
  "vs-packages-win": [D, "Visual Studio packages"],
  "jetbrains-caches-win": [D, "JetBrains indexes"],
  "unity-cache-win": [D, "Unity cache"],

  // Developer: inside projects
  "angular-cache": [D, "Angular cache"],
  astro: [D, "Astro build output"],
  "dart-tool": [D, "Dart tool cache"],
  "expo-cache": [D, "Expo cache"],
  "project-gradle": [D, "Project Gradle cache"],
  "mypy-cache": [D, "mypy cache"],
  "next-build": [D, "Next.js build output"],
  nox: [D, "nox environments"],
  "nuxt-build": [D, "Nuxt build output"],
  "parcel-cache": [D, "Parcel cache"],
  "pytest-cache": [D, "pytest cache"],
  "ruff-cache": [D, "Ruff cache"],
  sveltekit: [D, "SvelteKit build output"],
  terraform: [D, "Terraform providers"],
  tox: [D, "tox environments"],
  "turbo-cache": [D, "Turborepo cache"],
  venv: [D, "Python virtual environments"],
  "vite-cache": [D, "Vite cache"],
  "project-deriveddata": [D, "Project derived data"],
  cocoapods: [D, "CocoaPods dependencies"],
  pycache: [D, "Python bytecode"],
  "elixir-build": [D, "Elixir build output"],
  "elixir-deps": [D, "Elixir dependencies"],
  "build-dir": [D, "Build folders"],
  "dist-dir": [D, "Dist folders"],
  "out-dir": [D, "Out folders"],
  "elm-stuff": [D, "Elm build output"],
  "hf-model-copy": [D, "Hugging Face downloads in projects"],
  "python-packages-copy": [D, "Python packages in projects"],
  "worktree-node-modules": [D, "Node packages in agent worktrees"],
  "node-modules": [D, "Node packages"],
  "dotnet-obj": [D, ".NET build output"],
  "rust-target": [D, "Rust build output"],
  "maven-target": [D, "Maven build output"],
  "composer-vendor": [D, "Composer dependencies"],

  // System
  trash: [S, "Trash"],
  "system-cache": [S, "Shared system caches"],
  "tmp-folders": [S, "Temporary folders"],
  "xdg-cache": [S, "Command line tool caches"],
  "windows-temp": [S, "Temporary files"],
  "crash-dumps-win": [S, "Crash dumps"],
  "wer-archive-win": [S, "Archived error reports"],
  "wer-queue-win": [S, "Queued error reports"],
  "inetcache-win": [S, "Internet downloads cache"],
  "explorer-thumbs-win": [S, "Thumbnail cache"],
});

const known = (id) => Object.prototype.hasOwnProperty.call(RULE_INFO, id);

/** Section for a rule. Unknown rules go to System, where nothing is preselected by name. */
export function groupOf(ruleId) {
  return known(ruleId) ? RULE_INFO[ruleId][0] : S;
}

/** Readable title. Unknown rules use the backend label, then the id in words. */
export function ruleTitle(ruleId, label = "") {
  if (known(ruleId)) return RULE_INFO[ruleId][1];
  const text = String(label || "").trim() || String(ruleId || "").replace(/[-_]+/g, " ").trim() || "Other";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const TIERS = Object.freeze({
  low: { id: "low", label: "Safe", hint: "Rebuilt automatically when needed." },
  medium: { id: "medium", label: "Reinstall", hint: "You can get it back, but it takes a download or a build." },
  high: { id: "high", label: "Review", hint: "Check each one. Some of this may not come back." },
});

const NO_WAY_BACK = /^(cannot|can't|can not)\b/i;
const NOT_NEEDED = /^n\/a\b[\s:-]*(.*)$/i;
const sentence = (text) => { const value = String(text || "").trim(); return value ? value.charAt(0).toUpperCase() + value.slice(1) : ""; };

/** True when the rule itself says the content does not come back. */
export const isFinal = (regen, tier) => {
  const text = String(regen || "").trim();
  return NO_WAY_BACK.test(text) || (tier !== "low" && NOT_NEEDED.test(text));
};

/**
 * One line on how to get something back, as { lead, text }. Rules write a
 * command, a phrase, "cannot be ..." or "n/a", sometimes with a reason after it.
 */
export function howBack(regen, tier) {
  const text = String(regen || "").trim();
  if (!text) return { lead: "", text: "No steps are recorded for getting this back" };
  const none = NOT_NEEDED.exec(text);
  if (none) return { lead: "", text: sentence(none[1]) || (tier === "low" ? "Nothing needs it back" : "Cannot be brought back") };
  if (NO_WAY_BACK.test(text)) return { lead: "", text: sentence(text) };
  return { lead: "To get it back: ", text };
}

/**
 * Label and hint for a tier, given the `regen` text of what it describes: one
 * item, or a list. Medium normally means "you can reinstall it", which is not
 * true of the Trash and a few others, so those say so. The tier stays the same.
 */
export function tierInfo(tier, regens = []) {
  const info = TIERS[tier] || TIERS.high;
  if (info.id !== "medium") return info;
  const list = [].concat(regens);
  const final = list.filter((regen) => isFinal(regen, "medium")).length;
  if (!final) return info;
  if (final === list.length) return { ...info, label: "Can't undo", hint: "This does not come back after cleaning." };
  return { ...info, hint: "Some of this comes back with a download or a build. The rest, like the Trash, is gone for good." };
}

const APP_NAMES = {
  "com.google.chrome": "Google Chrome", google: "Google", "com.spotify.client": "Spotify",
  "com.apple.safari": "Safari", "com.microsoft.vscode": "Visual Studio Code", code: "Visual Studio Code",
  "com.tinyspeck.slackmacgap": "Slack", "com.hnc.discord": "Discord", discord: "Discord",
  "com.figma.desktop": "Figma", "com.apple.music": "Music", "com.apple.photos": "Photos",
  "ru.keepcoder.telegram": "Telegram", "net.whatsapp.whatsapp": "WhatsApp", "com.apple.dt.xcode": "Xcode",
};

function prettyApp(raw) {
  const id = String(raw || "").replace(/\.(ShipIt|savedState)$/i, "");
  const mapped = APP_NAMES[id.toLowerCase()];
  if (mapped) return mapped;
  if (/^[a-z][\w-]*(\.[\w-]+){2,}$/i.test(id)) {
    const parts = id.split(".");
    const last = parts[parts.length - 1];
    const word = /^(app|client|desktop|mac|macos|helper|electron)$/i.test(last) ? parts[parts.length - 2] : last;
    return word.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
  }
  return id;
}

/** App a cache path belongs to, or "" when the path does not say. */
export function appNameFromPath(path) {
  const parts = String(path || "").split(/[\\/]/).filter(Boolean);
  for (const marker of ["Containers", "Group Containers", "Application Support", "Caches", "Roaming", "Local", "LocalLow"]) {
    const at = parts.lastIndexOf(marker);
    if (at < 0 || !parts[at + 1]) continue;
    // Vendor folders hold the app one level down.
    if (/^(google|microsoft|bravesoftware|mozilla|adobe|jetbrains)$/i.test(parts[at + 1]) && parts[at + 2]
      && !/cache/i.test(parts[at + 2])) {
      const app = parts[at + 2];
      return app.toLowerCase().startsWith(parts[at + 1].toLowerCase()) ? app : `${parts[at + 1]} ${app}`;
    }
    return prettyApp(parts[at + 1]);
  }
  return "";
}

const PROJECT_DIRS = new Set([
  "node_modules", "target", ".next", ".nuxt", ".venv", "venv", "env", "build", "dist", "out", ".turbo", ".gradle", ".dart_tool",
  ".expo", ".angular", ".astro", ".parcel-cache", ".vite", ".svelte-kit", ".terraform", ".tox", ".nox", "Pods", "vendor",
  "DerivedData", "__pycache__", ".mypy_cache", ".pytest_cache", ".ruff_cache", "_build", "deps", "elm-stuff", "obj",
]);

/** What a single finding is about: app name, project name, or folder name. */
export function findingName(finding) {
  const path = String(finding?.path || "");
  const parts = path.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1] || path;
  if (groupOf(finding?.rule_id) === A) return appNameFromPath(path) || last;
  if (finding?.to_trash) return finding.rule_id === "hf-model-copy" ? finding.contents?.[0] || last : parts.slice(-2).join("/");
  if (PROJECT_DIRS.has(last) && parts.length > 1) return parts[parts.length - 2];
  return ruleTitle(finding?.rule_id, finding?.label);
}

/**
 * Totals per section and tier.
 * @returns {{[group]: {id, bytes, count, safeBytes, reviewOnlyBytes, tiers:{low,medium,high}, findings: object[]}, total, safe}}
 *   Findings with can_clean === false are listed but only counted in reviewOnlyBytes.
 */
export function summarizeGroups(findings = []) {
  const blank = (id) => ({
    id, bytes: 0, count: 0, safeBytes: 0, reviewOnlyBytes: 0, tiers: { low: 0, medium: 0, high: 0 }, findings: [],
  });
  const out = { apps: blank(A), developer: blank(D), system: blank(S), total: 0, safe: 0 };
  for (const finding of findings) {
    if (finding.excluded) continue;
    const group = out[groupOf(finding.rule_id)];
    const size = Number(finding.reclaimable_size) || 0;
    group.findings.push(finding);
    group.count += 1;
    if (finding.can_clean === false) {
      group.reviewOnlyBytes += size;
      continue;
    }
    group.bytes += size;
    out.total += size;
    if (group.tiers[finding.tier] !== undefined) group.tiers[finding.tier] += size;
    if (finding.tier === "low") {
      group.safeBytes += size;
      out.safe += size;
    }
  }
  return out;
}

/** Findings of one section, gathered by rule, biggest first. */
export function groupByRule(findings = []) {
  const map = new Map();
  for (const finding of findings) {
    let entry = map.get(finding.rule_id);
    if (!entry) {
      entry = {
        ruleId: finding.rule_id, title: ruleTitle(finding.rule_id, finding.label), label: finding.label || "",
        tier: finding.tier, regen: finding.regen || "", warning: finding.warning || "", bytes: 0, findings: [],
      };
      map.set(finding.rule_id, entry);
    }
    entry.bytes += Number(finding.reclaimable_size) || 0;
    entry.findings.push(finding);
  }
  const rows = [...map.values()];
  for (const row of rows) row.findings.sort((a, b) => b.reclaimable_size - a.reclaimable_size || a.node_id - b.node_id);
  return rows.sort((a, b) => b.bytes - a.bytes || a.ruleId.localeCompare(b.ruleId));
}
