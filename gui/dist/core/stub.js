// Browser stand-in for the Rust backend, for designing and testing the UI
// without the desktop app. core/ipc.js loads it only on a local http server and
// never inside Tauri. Nothing here touches a disk.
//
// Query flags: ?snapshot (use snapshot.json from gui/dev.sh) ?mode=cache|whole|all
// ?root=/ ?empty (no scan yet) ?slow (watchable scan) ?scanning (never finishes)
// ?error (scan fails) ?stale (files changed notice) ?update ?support ?onboarding
// ?view=<id> and ?theme=dark|light are read by app.js and theme-boot.js.
import { buildDemoPayload, demoRuleIds } from "./demo.js";

const flags = new URLSearchParams(location.search);
export const flag = (name) => flags.has(name);
const VERSION = "3.1.0-dev";
const DAY = 86_400_000;
const GB = 1024 ** 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const copy = (value) => JSON.parse(JSON.stringify(value));

const handlers = new Map();
export function on(event, fn) {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event).add(fn);
  return () => handlers.get(event).delete(fn);
}
export function emit(event, payload) {
  for (const fn of handlers.get(event) || []) fn(payload);
}

const theme = /^(light|dark|system)$/.test(flags.get("theme") || "") ? flags.get("theme") : null;
let savedTheme = "system";
try { savedTheme = localStorage.getItem("cachereaper.theme") || "system"; } catch (_) { /* ignore */ }

const config = {
  seen_onboarding: !flag("onboarding"),
  access: {},
  auto_update: true,
  theme: theme || savedTheme,
  support_prompt_at: null,
  support_prompt_disabled: false,
  global_excluded_paths: ["/Users/you/Projects/client-vault"],
  global_excluded_rules: [],
  reference_roots: ["/Users/you/Documents/Archive 2023"],
  quarantine_retention_days: 30,
  profiles: [
    { id: "profile-work", name: "Work projects", root: "/Users/you/Projects", excluded_paths: [], excluded_rules: ["dist-dir"] },
    { id: "profile-downloads", name: "Downloads", root: "/Users/you/Downloads", excluded_paths: [], excluded_rules: [] },
  ],
  last_profile_id: null,
};
const profile = (id) => {
  const found = config.profiles.find((value) => value.id === id);
  if (!found) throw new Error("That profile no longer exists");
  return found;
};
const without = (list, value) => { const at = list.indexOf(value); if (at >= 0) list.splice(at, 1); };
const include = (list, value) => { if (!list.includes(value)) list.push(value); };

const gates = [
  { id: "desktop", label: "Desktop", path: "/Users/you/Desktop", state: "granted" },
  { id: "documents", label: "Documents", path: "/Users/you/Documents", state: "unknown" },
  { id: "downloads", label: "Downloads", path: "/Users/you/Downloads", state: "denied" },
];
const settle = (id, state) => {
  const gate = gates.find((value) => value.id === id);
  if (!gate) throw new Error(`no such folder: ${id}`);
  gate.state = state;
  return { ...gate };
};

const now = Date.now();
const sha = "a41c09fe".repeat(8);
const quarantine = [
  { id: "q-1027", at: now - 3 * DAY, state: "quarantined", original_path: "/Users/you/Downloads/brand-film-copy.mp4", quarantined_at: now - 3 * DAY, logical_size: 430 * 1024 ** 2, peer_paths: ["/Users/you/Documents/Clients/Northline/brand-film.mp4"] },
  { id: "q-0988", at: now - 44 * DAY, state: "quarantined", original_path: "/Users/you/Desktop/keynote-assets (2).zip", quarantined_at: now - 44 * DAY, logical_size: Math.round(1.1 * GB), peer_paths: ["/Users/you/Downloads/keynote-assets.zip"] },
  { id: "q-0911", at: now - 60 * DAY, state: "quarantined", original_path: "/Users/you/Movies/clip-old.mov", quarantined_at: null, logical_size: 220 * 1024 ** 2, peer_paths: [], reason: "Recorded by an older version" },
  { id: "q-0870", at: now - 71 * DAY, state: "restored", original_path: "/Users/you/Documents/budget.numbers", quarantined_at: now - 75 * DAY, logical_size: 4 * 1024 ** 2, peer_paths: ["/Users/you/Desktop/budget.numbers"] },
].map((record) => ({ schema: 1, kind: "quarantine", quarantined_path: `/Users/you/.cachereaper/quarantine/${record.id}`, scan_root: "/Users/you", sha256: sha, reason: "", parse_warning: null, ...record }));

let actions = [
  {
    id: "r-31", at: now - 2 * DAY, action: "cache-purge", state: "complete", root: "/Users/you", estimated_bytes: Math.round(18.4 * GB), actual_free_space_change: Math.round(17.9 * GB),
    recoverable: false, recovery: "Cleanup receipts are audit records, not undo data", warning: null,
    items: [["/Users/you/Library/Developer/Xcode/DerivedData", 11.2], ["/Users/you/.npm/_cacache", 4.1], ["/Users/you/Library/Caches/com.spotify.client", 3.1]].map(([path, size]) => ({ path, state: "removed", detail: "", logical_size: Math.round(size * GB) })),
  },
  {
    id: "q-1027", at: now - 3 * DAY, action: "quarantine", state: "quarantined", root: "/Users/you", estimated_bytes: 430 * 1024 ** 2, actual_free_space_change: null, recoverable: true, recovery: "Restore from Quarantine", warning: null,
    items: [{ path: "/Users/you/Downloads/brand-film-copy.mp4", state: "quarantined", detail: "", logical_size: 430 * 1024 ** 2 }],
  },
  {
    id: "t-09", at: now - 9 * DAY, action: "trash", state: "trashed", root: "/Users/you", estimated_bytes: Math.round(2.9 * GB), actual_free_space_change: null, recoverable: true, recovery: "Restore from the system Trash", warning: null,
    items: [{ path: "/Users/you/Downloads/project-archive (2).zip", state: "trashed", detail: "", logical_size: Math.round(2.9 * GB) }],
  },
  {
    id: "r-24", at: now - 26 * DAY, action: "cache-purge", state: "complete", root: "/Users/you/Projects", estimated_bytes: Math.round(6.2 * GB), actual_free_space_change: Math.round(5.8 * GB), recoverable: false, recovery: "Cleanup receipts are audit records, not undo data", warning: "1 item was skipped",
    items: [
      { path: "/Users/you/Projects/pixel-forge/target", state: "removed", detail: "", logical_size: Math.round(5.7 * GB) },
      { path: "/Users/you/Projects/scraper/.venv", state: "skipped", detail: "changed since the scan", logical_size: Math.round(0.5 * GB) },
    ],
  },
];
const snapshots = Array.from({ length: 9 }, (_, i) => {
  const used = Math.round((246 + i * 3.1 + (i === 8 ? 6 : 0)) * GB);
  return {
    schema: 1, snapshot_id: `snap-${i + 1}`, mode: i % 4 === 3 ? "all" : "whole", root: "/Users/you", root_identity: "demo", finished_at: now - (8 - i) * 5.2 * DAY,
    files: 1_880_000 + i * 9_300, directories: 178_000 + i * 760, allocated_bytes: used, logical_bytes: Math.round(used * 1.04), reclaimable_bytes: Math.round((92 + i * 2) * GB), categories: [], directory_summaries: [],
  };
}).reverse();

const removed = new Set();
let current = null;
let cancelled = null;
let firstScan = true;
let nextSupportAt = flag("support") ? 0 : Math.floor(now / 1000) + 86_400;

async function scan({ request }) {
  const { scan_id: scanId, mode } = request;
  cancelled = null;
  // The first automatic load is instant, so every view opens straight on data.
  const quick = firstScan && !flag("slow") && !flag("scanning") && !flag("error");
  firstScan = false;
  if (!quick) {
    const steps = flag("scanning") ? Infinity : flag("slow") ? 120 : 16;
    for (let i = 1; i <= steps; i += 1) {
      await wait(flag("scanning") ? 250 : 90);
      if (cancelled === scanId) throw new Error("scan cancelled");
      const part = Number.isFinite(steps) ? i / steps : 1 - 1 / (1 + i / 60);
      const phase = part > 0.92 && Number.isFinite(steps) ? (mode === "all" ? "hashing" : "summarizing") : "walking";
      emit("scan-progress", { scan_id: scanId, phase, files: Math.round(1_962_418 * part), reclaimable_bytes: Math.round(138 * GB * part), elapsed_ms: i * 90 });
    }
    if (flag("error")) throw new Error("permission denied: /Users/you");
  }
  if (flag("snapshot")) {
    const response = await fetch("snapshot.json");
    if (!response.ok) throw new Error("No snapshot.json here. Run gui/dev.sh to make one.");
    current = await response.json();
    current.scan_id = scanId;
  } else {
    const chosen = config.profiles.find((value) => value.id === request.profile_id);
    current = buildDemoPayload({
      root: chosen ? chosen.root : request.root, mode, scanId, removed,
      excludedPaths: [...config.global_excluded_paths, ...(chosen?.excluded_paths || [])], excludedRules: [...config.global_excluded_rules, ...(chosen?.excluded_rules || [])],
    });
  }
  if (flag("stale")) setTimeout(() => emit("scan-root-changed", { root: current.root_path, reason: "modified" }), 400);
  return current;
}

// The same closed language as compile_filter in core/src/insights.rs; the planner
// turns everyday words into it before they get here.
const KINDS = {
  cache: "cache-artifact", "cache artifact": "cache-artifact", "large file": "large-file", "old large file": "old-large-file", duplicate: "exact-duplicate", "exact duplicate": "exact-duplicate",
  "similar media": "similar-media", "application data": "application-data", "app data": "application-data", leftover: "possible-leftover", "possible leftover": "possible-leftover",
  project: "project-regeneration", "project regeneration": "project-regeneration", anomaly: "growth-anomaly", "growth anomaly": "growth-anomaly", forecast: "storage-forecast", "storage forecast": "storage-forecast",
};
const OPERATORS = { ">": "greater-than", ">=": "greater-than-or-equal", "<": "less-than", "<=": "less-than-or-equal" };
const UNITS = { b: 1, kb: 1024, kib: 1024, mb: 1024 ** 2, mib: 1024 ** 2, gb: GB, gib: GB, tb: 1024 * GB, tib: 1024 * GB };

function parseClause(text) {
  const size = /^size (>=|<=|>|<) ([\d.]+)\s*([kmgt]?i?b)$/.exec(text);
  if (size) return { field: "size", operator: OPERATORS[size[1]], value: { type: "bytes", value: Math.round(Number(size[2]) * UNITS[size[3]]) } };
  const age = /^age (>=|<=|>|<) (\d+)\s*days?$/.exec(text);
  if (age) return { field: "age-days", operator: OPERATORS[age[1]], value: { type: "days", value: Number(age[2]) } };
  const [, field, value] = /^(category is|path contains|path is|risk is|kind is|recoverability is|provenance is) (.+)$/.exec(text) || [];
  if (field === "category is") return { field: "category", operator: "equal", value: { type: "text", value } };
  if (field?.startsWith("path")) return { field: "path", operator: "contains", value: { type: "text", value } };
  if (field === "risk is" && /^(low|medium|high)$/.test(value)) return { field: "risk", operator: "equal", value: { type: "risk", value } };
  if (field === "kind is" && KINDS[value]) return { field: "kind", operator: "equal", value: { type: "kind", value: KINDS[value] } };
  if (field === "recoverability is") return { field: "recoverability", operator: "equal", value: { type: "recoverability", value: value === "trash" ? "platform-trash" : value.replace(" ", "-") } };
  if (field === "provenance is") return { field: "provenance", operator: "equal", value: { type: "provenance", value: value.replace(" ", "-") } };
  throw new Error(`unsupported filter clause: ${text}`);
}
function parseQuery(text) {
  const query = String(text || "").trim().toLowerCase();
  if (!query) throw new Error("enter a filter");
  return { schema: 1, clauses: query.split(" and ").map((part) => parseClause(part.trim())) };
}
function matches(insight, { field, operator, value: { value } }) {
  const compare = (number) => ({ "greater-than": number > value, "greater-than-or-equal": number >= value, "less-than": number < value, "less-than-or-equal": number <= value }[operator]);
  if (field === "size") return compare(insight.estimated_reclaimable_bytes);
  if (field === "age-days") return insight.modified_at !== null && compare((Date.now() / 1000 - insight.modified_at) / 86400);
  if (field === "category") return String(insight.category || "").toLowerCase() === value;
  if (field === "path") return insight.paths.some((path) => path.toLowerCase().includes(value));
  return insight[field] === value;
}
function evidence(scanId) {
  if (!current || current.scan_id !== scanId) throw new Error("insight evidence is stale; scan again");
  return current.insights || [];
}

function plan({ input }) {
  const ast = input.query ? parseQuery(input.query) : { clauses: [] };
  const allowed = { safest: ["low"], balanced: ["low", "medium"], "fastest-recovery": ["low"], maximum: ["low", "medium", "high"] }[input.policy] || ["low"];
  const rank = { low: 0, medium: 1, high: 2 };
  const picks = evidence(input.scan_id)
    .filter((insight) => insight.permitted_actions.includes("purge-cache") || insight.permitted_actions.includes("trash-verified-duplicate"))
    .filter((insight) => allowed.includes(insight.risk) && ast.clauses.every((clause) => matches(insight, clause)))
    .sort((a, b) => rank[a.risk] - rank[b.risk] || b.estimated_reclaimable_bytes - a.estimated_reclaimable_bytes);
  const chosen = [];
  let total = 0;
  for (const insight of picks) {
    if (total >= input.target_bytes) break;
    chosen.push(insight);
    total += insight.estimated_reclaimable_bytes;
  }
  const cache = (insight) => insight.kind === "cache-artifact";
  const immediate = chosen.filter(cache).reduce((sum, insight) => sum + insight.estimated_reclaimable_bytes, 0);
  return {
    schema: 1, snapshot_id: input.scan_id, target_bytes: input.target_bytes, policy: input.policy,
    actions: chosen.map((insight) => ({
      id: `action-${insight.id}`, insight_id: insight.id, kind: cache(insight) ? "purge-cache" : "trash-verified-duplicate", paths: insight.paths, node_ids: insight.node_ids,
      estimated_reclaimable_bytes: insight.estimated_reclaimable_bytes, reclaim_timing: cache(insight) ? "immediate" : "after-trash-emptied", risk: insight.risk,
      recoverability: insight.recoverability, estimated_rebuild_cost: insight.risk === "low" ? "low" : "moderate", explanation: insight.explanation,
    })),
    estimated_reclaimable_bytes: total, immediate_reclaimable_bytes: immediate, estimated_time_seconds: 12 + chosen.length * 3, estimated_bandwidth_bytes: Math.round(immediate * 0.25),
    estimated_rebuild_cost: allowed.includes("medium") ? "moderate" : "low", target_met: total >= input.target_bytes,
    risks: chosen.length ? ["Some tools will download packages again the next time you use them."] : [], excluded_alternatives: [],
  };
}

function removeDuplicate(input, action) {
  const group = current?.analysis?.duplicate_groups.find((value) => value.hash === input.hash);
  if (!group || current.scan_id !== input.scan_id) throw new Error("deep-scan evidence is no longer current; scan again");
  removed.add(input.path);
  const id = `${action[0]}-${Date.now()}`;
  const record = {
    schema: 1, kind: action, id, at: Date.now(), state: action === "trash" ? "trashed" : "quarantined", original_path: input.path, scan_root: current.root_path, sha256: input.hash,
    logical_size: group.logical_size, peer_paths: group.files.map((file) => file.path).filter((path) => path !== input.path), reason: "", parse_warning: null,
    ...(action === "trash" ? { trashed_path: "/Users/you/.Trash/" } : { quarantined_path: "/Users/you/.cachereaper/quarantine/", quarantined_at: Date.now() }),
  };
  if (action === "quarantine") quarantine.unshift(record);
  actions.unshift({
    id, at: record.at, action, state: record.state, root: record.scan_root, estimated_bytes: record.logical_size, actual_free_space_change: null, recoverable: true,
    recovery: action === "trash" ? "Restore from the system Trash" : "Restore from Quarantine", warning: null, items: [{ path: input.path, state: record.state, detail: "", logical_size: record.logical_size }],
  });
  return record;
}

const contentsOf = (path) => current?.findings.find((finding) => finding.path === path)?.contents || [];

export const commands = {
  // scanning
  scan_request: scan,
  cancel_scan: async ({ scanId }) => { cancelled = scanId; return true; },
  pick_folder: async () => "/Users/you/Projects",
  window_chrome: async () => ({ platform: document.documentElement.getAttribute("data-platform"), glass: "none" }),
  reveal: async ({ path }) => { console.info(`[demo] reveal ${path}`); },
  app_version: async () => VERSION,

  // cleaning: nothing real is removed; the next demo scan simply leaves it out
  delete_targets: async ({ targets, dryRun }) => {
    await wait(dryRun ? 60 : 1100);
    const skipped = targets.length > 4 ? [`${targets[targets.length - 1].path}: changed since the scan`] : [];
    const done = skipped.length ? targets.slice(0, -1) : targets;
    const isDownload = (target) => /^(hf-model|python-packages)-copy$/.test(target.rule_id);
    const sum = (list) => list.reduce((total, target) => total + target.size, 0);
    const trashed = sum(done.filter(isDownload));
    const freed = sum(done) - trashed;
    if (dryRun) return { freed, trashed, removed: done.length, skipped, receipt_id: null, audit_error: null };
    for (const target of done) removed.add(target.path);
    const id = `r-${Date.now()}`;
    actions.unshift({
      id, at: Date.now(), action: "cache-purge", state: "complete", root: current?.root_path || "", estimated_bytes: freed + trashed, actual_free_space_change: Math.round(freed * 0.97), recoverable: trashed > 0,
      recovery: trashed ? "Put back what is still in the Trash. The rest was deleted" : "Cleanup receipts are audit records, not undo data", warning: skipped.length ? "1 item was skipped" : null,
      items: targets.map((target) => ({ path: target.path, state: done.includes(target) ? "removed" : "skipped", detail: done.includes(target) ? "" : "changed since the scan", logical_size: target.size, ...(done.includes(target) && isDownload(target) ? { trashed_to: `/Users/you/.Trash/${target.path.split("/").pop()}`, contents: contentsOf(target.path) } : {}) })),
    });
    return { freed, trashed, removed: done.length, skipped, receipt_id: id, audit_error: null };
  },
  quarantine_duplicate: async ({ input }) => { await wait(500); return removeDuplicate(input, "quarantine"); },
  trash_duplicate: async ({ input }) => { await wait(500); return { action: "trash", record: removeDuplicate(input, "trash") }; },

  // evidence
  insight_query: async ({ input }) => {
    const ast = parseQuery(input.query);
    return { ast, matches: evidence(input.scan_id).filter((insight) => ast.clauses.every((clause) => matches(insight, clause))).slice(0, 100) };
  },
  cleanup_plan: async (args) => plan(args),
  local_ai_status: async () => ({ enabled: false, privacy: "local-only", authority: "presentation-only" }),
  offload_status: async () => ({ compiled: false, configured_providers: [], per_request_consent_required: true, authority: "connector results cannot authorize local deletion" }),

  // access
  access_status: async () => copy(gates),
  full_disk_status: async () => "denied",
  request_access: async ({ id }) => settle(id, "granted"),
  revoke_access: async ({ id }) => settle(id, "unknown"),
  open_privacy_settings: async () => {},
  set_seen_onboarding: async ({ seen = true }) => { config.seen_onboarding = seen; },

  // settings
  config_get: async () => copy(config),
  set_theme: async ({ theme: value }) => {
    if (!["system", "light", "dark"].includes(value)) throw new Error(`unknown theme: ${value}`);
    config.theme = value;
    return copy(config);
  },
  set_auto_update: async ({ on: value }) => { config.auto_update = value; },
  quarantine_retention_set: async ({ days }) => { config.quarantine_retention_days = days; return copy(config); },
  profile_list: async () => copy(config.profiles),
  profile_create: async ({ name, root }) => {
    const created = { id: `profile-${Date.now()}`, name, root, excluded_paths: [], excluded_rules: [] };
    config.profiles.push(created);
    return copy(created);
  },
  profile_update: async ({ id, name, root }) => copy(Object.assign(profile(id), { name, root })),
  profile_delete: async ({ id }) => { const before = config.profiles.length; config.profiles = config.profiles.filter((value) => value.id !== id); return config.profiles.length < before; },
  rule_ids: async () => demoRuleIds(),
  exclusion_add_path: async ({ path, profileId }) => { include(profileId ? profile(profileId).excluded_paths : config.global_excluded_paths, path); return copy(config); },
  exclusion_remove_path: async ({ path, profileId }) => { without(profileId ? profile(profileId).excluded_paths : config.global_excluded_paths, path); return copy(config); },
  exclusion_add_rule: async ({ ruleId, profileId }) => { include(profileId ? profile(profileId).excluded_rules : config.global_excluded_rules, ruleId); return copy(config); },
  exclusion_remove_rule: async ({ ruleId, profileId }) => { without(profileId ? profile(profileId).excluded_rules : config.global_excluded_rules, ruleId); return copy(config); },
  reference_add: async ({ path }) => { include(config.reference_roots, path); return copy(config); },
  reference_remove: async ({ path }) => { without(config.reference_roots, path); return copy(config); },

  // history
  history_list: async () => actions.filter((entry) => entry.action === "cache-purge").map((entry) => ({
    receipt_id: entry.id, started_at: entry.at, root: entry.root, estimated_bytes: entry.estimated_bytes, free_before: null,
    items: entry.items.map((item) => ({ schema: 1, kind: "item", path: item.path, rule: "", tier: "low", label: "", regen: "", estimated_bytes: item.logical_size, status: item.state, reason: item.detail, trashed_to: item.trashed_to, contents: item.contents })),
    summary: { schema: 1, kind: "summary", finished_at: entry.at + 4000, removed_count: entry.items.length, skipped_count: 0, estimated_removed_bytes: entry.estimated_bytes, free_after: null, signed_free_space_change: entry.actual_free_space_change, complete: true },
    complete: true, legacy: false, parse_warning: null,
  })),
  history_detail: async ({ receiptId }) => (await commands.history_list()).find((entry) => entry.receipt_id === receiptId) || null,
  history_delete: async ({ receiptId }) => { const before = actions.length; actions = actions.filter((entry) => entry.id !== receiptId); return actions.length < before; },
  history_clear: async () => { const before = actions.length; actions = actions.filter((entry) => entry.action !== "cache-purge"); return before - actions.length; },
  action_history_list: async () => copy(actions),
  snapshot_history: async () => copy(snapshots),
  quarantine_history: async () => copy(quarantine),
  quarantine_restore: async ({ id }) => {
    await wait(400);
    const record = quarantine.find((value) => value.id === id);
    if (!record) throw new Error("That file is no longer in quarantine");
    record.state = "restored";
    removed.delete(record.original_path);
    return copy(record);
  },
  quarantine_expire: async ({ id, confirmation }) => {
    if (confirmation !== `expire ${id}`) throw new Error("confirmation did not match");
    await wait(400);
    const record = quarantine.find((value) => value.id === id);
    record.state = "expired";
    return copy(record);
  },

  // updates and support
  update_check: async () => (flag("update") ? { version: "9.9.9", current: VERSION, notes: "A pretend release, for working on this card." } : null),
  update_install: async () => {
    for (let i = 1; i <= 20; i += 1) { await wait(80); emit("update-progress", { downloaded: i * 640_000, total: 12_800_000 }); }
    throw new Error("installing an update needs the desktop app");
  },
  support_prompt_status: async () => ({
    show: !config.support_prompt_disabled && Math.floor(Date.now() / 1000) >= nextSupportAt, next_at: config.support_prompt_disabled ? null : nextSupportAt,
  }),
  support_prompt_later: async () => { nextSupportAt = Math.floor(Date.now() / 1000) + 86_400; return { show: false, next_at: nextSupportAt }; },
  support_prompt_never: async () => { config.support_prompt_disabled = true; },
  open_support_page: async ({ destination }) => { console.info(`[demo] support page ${destination}`); },
};
