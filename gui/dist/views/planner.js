// Planner: free up a given amount, or ask about what the scan found.
//
// Both halves read the typed evidence of the current scan through the backend.
// Nothing here can clean anything: a plan only fills the selection, and the
// cleaning sheet checks every item again.
import { formatDuration } from "../insights.js";
import { howBack, isFinal } from "../core/groups.js";
import { categoryIcon } from "../core/icons.js";
import { clauseLabel, sortedInsights, targetBytes } from "../planner.js";

const POLICIES = [
  { value: "safest", label: "Safest", hint: "Only things that rebuild on their own." },
  { value: "balanced", label: "Balanced", hint: "Also things you can download or build again, and what is in the Trash." },
  { value: "maximum", label: "Maximum", hint: "Everything that can be suggested, including items to check one by one." },
  { value: "fastest-recovery", label: "Fastest recovery", hint: "Only what is quick to bring back, so you can keep working." },
];
const EXAMPLES = ["Videos over 1 GB", "Caches over 2 GB", "Safe caches", "Files older than 1 year", "Duplicates"];
const FIRST_ROWS = 12;

// ---------------------------------------------------------------------------
// everyday words -> the backend's filter language
// ---------------------------------------------------------------------------

const STRICT = /^(size|age)\s*(>=|<=|>|<)\s*(\d+(?:\.\d+)?)\s*(b|kb|kib|mb|mib|gb|gib|tb|tib|days?)$|^(?:category is|path contains|path is|risk is|kind is|recoverability is|provenance is) \S/;
const DAYS = { day: 1, week: 7, month: 30, year: 365 };
const WORDS = [
  [/\b(?:old large files?)\b/, "kind is old large file"],
  [/\b(?:large|big|biggest|largest|huge) files?\b/, "kind is large file"],
  [/\b(?:app|application) data\b/, "kind is application data"],
  [/\bsimilar(?: (?:photos?|images?|videos?|media))?\b/, "kind is similar media"],
  [/\b(?:exact )?(?:duplicates?|copies)\b/, "kind is duplicate"],
  [/\bleftovers?\b/, "kind is leftover"],
  [/\bcaches?\b/, "kind is cache"],
  [/\bprojects?\b/, "kind is project"],
  [/\b(?:safe|low[- ]risk)\b/, "risk is low"],
  [/\b(?:reinstall|medium[- ]risk)\b/, "risk is medium"],
  [/\b(?:risky|high[- ]risk)\b/, "risk is high"],
  [/\b(?:videos?|movies?|films?)\b/, "category is video"],
  [/\b(?:photos?|images?|pictures?|screenshots?)\b/, "category is images"],
  [/\b(?:audio|music|songs?)\b/, "category is audio"],
  [/\b(?:documents?|docs|pdfs?)\b/, "category is documents"],
  [/\b(?:archives?|zips?|disk images?|dmgs?)\b/, "category is archives"],
  [/\b(?:installers?|applications?)\b/, "category is applications"],
];
const FILLER = new Set("a all and any are bigger by do everything file files find folder folders for from have i in is items large larger list me my of old older on or please show size stuff than that the them things to what which with".split(" "));

/**
 * Turn a typed question into the closed filter language of `compile_filter`.
 * Text already in that language passes through. Words it does not know become
 * "path contains", and the parsed clauses are always shown, so a wrong reading
 * is visible. Pure.
 */
export function toFilter(text) {
  const input = String(text || "").toLowerCase().replace(/[,?!]/g, " ").replace(/\s+/g, " ").trim();
  if (!input) return "";
  const parts = input.split(" and ").map((part) => part.trim());
  if (parts.every((part) => STRICT.test(part))) {
    return parts.map((part) => part.replace(/^(size|age)\s*(>=|<=|>|<)\s*(\d+(?:\.\d+)?)\s*([a-z]+)$/, "$1 $2 $3 $4")).join(" and ");
  }
  const clauses = [];
  let rest = ` ${input} `;
  const take = (pattern, build) => {
    rest = rest.replace(pattern, (...match) => { clauses.push(build(match)); return " "; });
  };
  take(/\b(?:in|inside|under|named|called) "([^"]+)"/, ([, name]) => `path contains ${name}`);
  take(/(older than|not (?:used|opened|changed|touched) (?:in|for)|over|more than|newer than|younger than|under|less than|>|<)\s*(\d+)\s*(day|week|month|year)s?(?: old)?\b/, ([, word, amount, unit]) =>
    `age ${/newer|younger|under|less|</.test(word) ? "<" : ">"} ${Number(amount) * DAYS[unit]} days`);
  take(/(?:(at least|over|above|more than|larger than|bigger than|greater than|under|below|less than|smaller than|>|<)\s*)?(\d+(?:\.\d+)?)\s*(kb|mb|gb|tb)\b/, ([, word = "", amount, unit]) =>
    `size ${/under|below|less|smaller|</.test(word) ? "<" : word === "at least" || !word ? ">=" : ">"} ${amount} ${unit}`);
  for (const [pattern, clause] of WORDS) take(pattern, () => clause);
  for (const raw of rest.split(" ")) {
    const word = raw.replace(/^["'(]+|["'):;`<>]+$/g, "").replace(/[;`<>]/g, "");
    if (word.length > 1 && !FILLER.has(word)) clauses.push(`path contains ${word}`);
  }
  return [...new Set(clauses)].slice(0, 8).join(" and ");
}

const KIND_NAMES = {
  "cache-artifact": "Caches", "large-file": "Large files", "old-large-file": "Old large files", "exact-duplicate": "Duplicates", "similar-media": "Similar media",
  "application-data": "App data", "possible-leftover": "Leftovers", "project-regeneration": "Projects", "growth-anomaly": "Unusual growth", "storage-forecast": "Forecast",
};

function clauseText(clause, human, tierName) {
  const value = clause?.value?.value;
  const op = { "greater-than": "over", "greater-than-or-equal": "at least", "less-than": "under", "less-than-or-equal": "at most" }[clause?.operator];
  if (clause.field === "size" && op) return `Size ${op} ${human(value).replace(".0 ", " ")}`;
  if (clause.field === "age-days" && op) {
    const amount = value >= 365 && value % 365 === 0 ? [value / 365, "year"] : [value, "day"];
    return `Age ${op} ${amount[0]} ${amount[1]}${amount[0] === 1 ? "" : "s"}`;
  }
  if (clause.field === "kind") return KIND_NAMES[value] || clauseLabel(clause);
  if (clause.field === "risk") return tierName(value);
  if (clause.field === "category") return `Type is ${value}`;
  if (clause.field === "path") return `Path has “${value}”`;
  return clauseLabel(clause);
}

/** Backend refusals in plain words. */
function queryProblem(message) {
  if (/stale|no longer current|no session/i.test(message)) return { text: "These results are out of date. Scan again to use them.", rescan: true };
  if (/^unsupported filter clause/i.test(message)) return { text: "That part was not understood. Try one of the examples." };
  return { text: message.charAt(0).toUpperCase() + message.slice(1) };
}

const RISK_NOTES = [
  [/^High-risk/i, "Some items are marked Review. Check them one by one, and type a phrase before they are cleaned."],
  [/^Duplicate files in system Trash/i, "Duplicates go to the Trash. That space comes back when you empty it."],
  [/cannot meet the requested target/i, null], // the headline already says so
];
const riskNote = (text) => { const known = RISK_NOTES.find(([pattern]) => pattern.test(text)); return known ? known[1] : text; };

/** Rules say how to get something back as a phrase ("rebuilt on launch") or a command ("npm install"). */
function restoreText(regen, tier) {
  const text = String(regen || "").trim();
  if (!text || isFinal(text, tier) || /^n\/a\b/i.test(text)) return text ? howBack(text, tier).text : "";
  if (/^(re-?\w+(ed|t)|rebuilt|cannot|can be|created)\b/i.test(text)) return text.charAt(0).toUpperCase() + text.slice(1);
  return `To get it back: ${text}`;
}

// ---------------------------------------------------------------------------
// view
// ---------------------------------------------------------------------------

export default {
  id: "planner",

  mount(root, ctx) {
    const { ui } = ctx;
    this.ctx = ctx;
    this.root = root;
    this.tab = "plan";
    this.amount = "20";
    this.unit = "GB";
    this.policy = "balanced";
    this.filter = "";
    this.showAll = false;
    this.question = "";
    this.run = 0;
    this.scanId = null;
    this.tabs = ui.segmented({
      label: "Planner", value: this.tab, options: [{ value: "plan", label: "Make a plan" }, { value: "ask", label: "Ask" }],
      onChange: (tab) => this.setTab(tab),
    });
    this.page = ui.h("div", { class: "page" });
    this.body = ui.h("div");
    this.foot = ui.h("p", { class: "planner-foot" });
    ui.fill(this.page, ui.pageHeader({ title: "Planner", subtitle: "Set a target and get a plan, or ask about what is on your disk.", actions: this.tabs }), this.body, this.foot);
    root.append(this.page);
    this.buildPlan();
    this.buildAsk();
    ctx.call("local_ai_status").then((status) => {
      ui.fill(this.foot, ctx.icon("lock", 14), status.enabled
        ? "Runs on this computer. A local model may help with wording, but fixed rules decide every suggestion."
        : "Runs on this computer with fixed rules. No AI model is used.");
    }).catch(console.error);
    this.render();
  },

  show(params = {}) {
    if (params.query) {
      this.question = String(params.query);
      this.askField.setValue(this.question);
      this.setTab("ask");
      this.tabs.setValue("ask");
    } else if (params.target) {
      this.amount = String(Math.max(1, Math.ceil(params.target / 2 ** 30)));
      this.unit = "GB";
      this.amountField.value = this.amount;
      this.unitSelect.setValue("GB");
      this.setTab("plan");
      this.tabs.setValue("plan");
    }
  },

  update(change) {
    if (change === "scan" || change === "stale") this.render();
    else if (change === "progress" && this.working) this.syncProgress();
    else if (change === "selection") this.answers?.refresh();
  },

  hide() {},

  setTab(tab) {
    this.tab = tab;
    this.scanId = null; // ask the backend again for the half now on screen
    this.render();
  },

  render() {
    const { ctx, body, foot } = this;
    const { ui, scan, store } = ctx;
    const s = store.state;
    this.working = null;
    foot.hidden = !s.payload;
    this.tabs.hidden = !s.payload;
    if (s.payload) {
      const part = this.tab === "plan" ? this.planPart : this.askPart;
      if (part.parentNode !== body || body.childNodes.length > 1) ui.fill(body, part);
      if (this.scanId !== s.payload.scan_id) {
        if (this.evidence !== s.payload.scan_id) this.forget();
        this.evidence = s.payload.scan_id;
        this.scanId = s.payload.scan_id;
        this.showAll = false;
        if (this.tab === "plan") this.plan();
        else this.ask();
      }
      return;
    }
    this.scanId = null;
    if (s.scanning) {
      this.working = ui.progressState({ title: "Scanning", action: ui.button({ label: "Stop", onClick: () => scan.cancel() }) });
      ui.fill(body, this.working);
      this.syncProgress();
    } else if (s.scanError) {
      ui.fill(body, ui.errorState({ title: "The scan did not finish", message: s.scanError, action: ui.button({ label: "Try again", variant: "primary", onClick: () => scan.start() }) }));
    } else {
      ui.fill(body, ui.emptyState({
        icon: "planner", title: "Scan first, then plan", message: "A plan is made from what a scan finds. Nothing is cleaned until you review it.",
        action: ui.button({ label: "Scan", variant: "primary", size: "lg", onClick: () => scan.start() }),
      }));
    }
  },

  /** Answers point at node ids, which mean something else after a new scan. */
  forget() {
    const { ui } = this.ctx;
    this.run += 1;
    this.answers?.destroy();
    this.answers = null;
    for (const part of [this.outcome, this.steps, this.askResult]) ui.fill(part);
  },

  syncProgress() {
    const { progress } = this.ctx.store.state;
    if (progress) this.working?.set({ title: progress.label, message: `${this.ctx.format.count(progress.files)} files` });
  },

  // ---- plan ---------------------------------------------------------------

  buildPlan() {
    const { ui } = this.ctx;
    const { h } = ui;
    const later = (fn) => { clearTimeout(this.timer); this.timer = setTimeout(fn, 180); };
    this.amountField = ui.textField({ type: "number", value: this.amount, label: "Amount of space", onInput: (value) => { this.amount = value; later(() => this.plan()); } });
    this.amountField.classList.add("plan-amount");
    this.amountField.min = "0.1";
    this.amountField.step = "any";
    this.unitSelect = ui.select({ options: ["MB", "GB", "TB"].map((value) => ({ value, label: value })), value: this.unit, label: "Unit", onChange: (value) => { this.unit = value; this.plan(); } });
    this.hint = h("p", { class: "plan-hint" });
    this.policyControl = ui.segmented({ label: "How careful to be", options: POLICIES, value: this.policy, onChange: (value) => this.setPolicy(value) });
    const field = ui.searchField({ placeholder: "Only include, for example caches over 1 GB", label: "Only include", onInput: (value) => { this.filter = value; later(() => this.plan()); } });
    // Cmd-F belongs to the question box; this one narrows a plan.
    field.input.removeAttribute("data-search");
    const row = h("div", { class: "plan-filter" }, field);
    row.hidden = true;
    const add = ui.button({ label: "Add a filter", icon: "filter", variant: "plain", size: "sm", onClick: () => { row.hidden = false; add.hidden = true; field.input.focus(); } });
    this.outcome = h("div", { class: "plan-result", "aria-live": "polite" });
    this.steps = h("div");
    this.planPart = h("div", null,
      ui.card({ class: "plan-card" },
        h("div", { class: "plan-sentence" }, "I need", this.amountField, this.unitSelect, "more space"),
        h("div", { class: "plan-options" }, this.policyControl, this.hint, add), row, this.outcome),
      this.steps);
    this.setHint();
  },

  setHint() { this.hint.textContent = POLICIES.find((policy) => policy.value === this.policy).hint; },
  setPolicy(value) {
    this.policy = value;
    this.policyControl.setValue(value);
    this.setHint();
    this.plan();
  },

  async plan() {
    const { ui, call, store } = this.ctx;
    clearTimeout(this.timer);
    if (!store.state.payload || this.tab !== "plan") return;
    const run = (this.run += 1);
    const target = targetBytes(this.amount, this.unit);
    const { scan_id } = store.state.payload;
    if (!target) {
      ui.fill(this.outcome, ui.h("p", { class: "plan-notes" }, "Type how much space you need."));
      ui.fill(this.steps);
      return;
    }
    try {
      const plan = await call("cleanup_plan", { input: { scan_id, target_bytes: Math.round(target), policy: this.policy, query: toFilter(this.filter) || null } });
      if (run === this.run) this.drawPlan(plan, scan_id);
    } catch (error) {
      if (run !== this.run) return;
      ui.fill(this.outcome, this.problem(error));
      ui.fill(this.steps);
    }
  },

  problem(error) {
    const { ui, scan } = this.ctx;
    const { text, rescan } = queryProblem(String(error?.message || error));
    return ui.notice({ tone: rescan ? "info" : "warning", text, action: rescan && ui.button({ label: "Scan again", size: "sm", onClick: () => scan.rescan() }) });
  },

  drawPlan(plan, scanId) {
    const { ctx } = this;
    const { ui, human, icon, format } = ctx;
    const { h } = ui;
    const actions = plan.actions || [];
    const planned = plan.estimated_reclaimable_bytes || 0;
    const immediate = plan.immediate_reclaimable_bytes || 0;
    const at = POLICIES.findIndex((policy) => policy.value === this.policy);
    const wider = this.policy === "fastest-recovery" ? POLICIES[1] : POLICIES[at + 1];
    const cacheIds = actions.filter((action) => action.kind === "purge-cache").flatMap((action) => action.node_ids || []);

    if (!actions.length) {
      ui.fill(this.steps);
      ui.fill(this.outcome, h("div", { class: "plan-outcome is-short" },
        h("div", null, h("h2", null, "Nothing fits these choices"), h("p", null, this.filter ? "Try a wider filter." : "Try a wider choice, or look at large and old files yourself.")),
        h("div", { class: "plan-outcome-actions" }, !this.filter && this.policy !== "maximum"
          ? ui.button({ label: `Try ${wider.label}`, onClick: () => this.setPolicy(wider.value) })
          : ui.button({ label: "Large files", onClick: () => ctx.navigate("large") }))));
      return;
    }

    const facts = [format.plural(actions.length, "item"), `about ${formatDuration(plan.estimated_time_seconds)} to clean`];
    if (plan.estimated_bandwidth_bytes) facts.push(`up to ${human(plan.estimated_bandwidth_bytes)} to download again later`);
    const notes = (plan.risks || []).map(riskNote).filter(Boolean);
    if (immediate < planned) notes.unshift(`${human(immediate)} comes back right away. The rest follows when you empty the Trash.`);

    ui.fill(this.outcome,
      h("div", { class: ["plan-outcome", plan.target_met ? "is-met" : "is-short"] },
        h("div", null,
          h("h2", null, icon(plan.target_met ? "check-circle" : "info", 20), plan.target_met ? `This plan frees ${human(planned)}` : `${human(planned)} of ${human(plan.target_bytes)} is possible`),
          h("p", null, facts.join(", "))),
        h("div", { class: "plan-outcome-actions" },
          !plan.target_met && this.policy !== "maximum" && ui.button({ label: `Try ${wider.label}`, onClick: () => this.setPolicy(wider.value) }),
          cacheIds.length > 0 && ui.button({ label: "Review selection", variant: "primary", onClick: () => this.review(cacheIds, scanId) }))),
      h("div", { class: "plan-meter" }, ui.capacityBar({
        height: 8, total: Math.max(planned, plan.target_bytes), label: `${human(planned)} planned, ${human(plan.target_bytes)} needed`,
        segments: ["low", "medium", "high"].map((tier) => {
          const bytes = actions.filter((action) => action.risk === tier).reduce((sum, action) => sum + action.estimated_reclaimable_bytes, 0);
          return { value: bytes, tone: tier, label: `${this.tierName(tier, actions)}: ${human(bytes)}` };
        }),
      })),
      notes.length > 0 && h("ul", { class: "plan-notes" }, notes.map((note) => h("li", null, note))));

    const shown = this.showAll ? actions : actions.slice(0, FIRST_ROWS);
    ui.fill(this.steps,
      ui.sectionHeader("The plan, in order"),
      ui.list(shown.map((action, i) => this.step(action, i))),
      shown.length < actions.length && h("div", { class: "plan-more" }, ui.button({ label: `Show all ${format.count(actions.length)}`, variant: "plain", onClick: () => { this.showAll = true; this.drawPlan(plan, scanId); } })));
  },

  /** Name of a tier for these plan actions, or for the whole scan. */
  tierName(tier, actions = null) {
    const { groups, store } = this.ctx;
    const { findings, findingByNode } = store.state;
    const found = actions ? actions.filter((action) => action.kind === "purge-cache").map((action) => findingByNode.get(action.node_ids?.[0])) : findings;
    return groups.tierInfo(tier, found.filter((finding) => finding?.tier === tier).map((finding) => finding.regen)).label;
  },

  step(action, index) {
    const { ctx } = this;
    const { ui, human, groups, store, format } = ctx;
    const path = action.paths?.[0] || "";
    const number = ui.h("span", { class: "plan-step" }, String(index + 1));
    if (action.kind !== "purge-cache") {
      return ui.listRow({
        leading: number, title: `Copy of ${format.baseName(path)}`, subtitle: ui.pathText(path), size: human(action.estimated_reclaimable_bytes),
        trailing: [ui.button({ label: "Open Duplicates", size: "sm", onClick: () => ctx.navigate("duplicates", { path }) })],
        onContext: (event) => ctx.contextMenu(event, { path, isFolder: false }),
      });
    }
    const finding = store.state.findingByNode.get(action.node_ids?.[0]);
    const title = finding ? groups.findingName(finding) : format.baseName(path);
    const type = finding ? groups.ruleTitle(finding.rule_id, finding.label) : "";
    const back = finding ? restoreText(finding.regen, finding.tier) : action.explanation;
    return ui.listRow({
      leading: number, title, tip: path, subtitle: type && type !== title ? [type, back].filter(Boolean).join(". ") : back,
      meta: ui.tierBadge(action.risk, finding?.regen), size: human(action.estimated_reclaimable_bytes),
      onContext: (event) => ctx.contextMenu(event, { path, ruleId: finding?.rule_id, label: finding?.label }),
    });
  },

  /** Hand the cache part of the plan to the cleanup view that holds most of it. */
  review(ids, scanId) {
    const { selection, navigate, ui, store, groups, format } = this.ctx;
    if (store.state.payload?.scan_id !== scanId) return;
    selection.replace(ids);
    if (!selection.size) {
      ui.toast("None of these can be cleaned right now.", { tone: "error" });
      return;
    }
    const bytes = { apps: 0, developer: 0, system: 0 };
    for (const id of selection.ids()) bytes[groups.groupOf(store.state.findingByNode.get(id)?.rule_id)] += this.ctx.tree.sizeOf(id);
    const used = Object.keys(bytes).filter((key) => bytes[key] > 0).sort((a, b) => bytes[b] - bytes[a]);
    navigate(used[0] || "system");
    if (used.length > 1) ui.toast(`${format.plural(selection.size, "item")} selected across ${used.length === 2 ? used.map((id) => groups.GROUPS[id].title).join(" and ") : `${used.length} sections`}`);
  },

  // ---- ask ----------------------------------------------------------------

  buildAsk() {
    const { ui } = this.ctx;
    const { h } = ui;
    this.askField = ui.searchField({
      placeholder: "Videos over 1 GB", label: "Ask about this scan",
      onInput: (value) => { this.question = value; clearTimeout(this.askTimer); this.askTimer = setTimeout(() => this.ask(), 220); },
    });
    this.askResult = h("div", { "aria-live": "polite" });
    this.askPart = h("div", null,
      h("div", { class: "ask-box" }, this.askField,
        h("div", { class: "ask-chips" }, EXAMPLES.map((text) => ui.button({ label: text, size: "sm", onClick: () => { this.question = text; this.askField.setValue(text); this.ask(); } })))),
      this.askResult);
  },

  async ask() {
    const { ctx } = this;
    const { ui, call, store, human, format } = ctx;
    clearTimeout(this.askTimer);
    if (!store.state.payload || this.tab !== "ask") return;
    const run = (this.run += 1);
    const query = toFilter(this.question);
    if (!query) {
      this.answers?.destroy();
      this.answers = null;
      ui.fill(this.askResult, this.question.trim()
        ? ui.emptyState({ icon: "search", compact: true, title: "Say a little more", message: "Name a kind of file, a size, an age or part of a path." })
        : ui.emptyState({ icon: "search", compact: true, title: "Ask in everyday words", message: "Combine a kind of file, a size, an age and part of a path. For example: photos over 20 MB in Downloads." }));
      return;
    }
    try {
      const result = await call("insight_query", { input: { scan_id: store.state.payload.scan_id, query } });
      if (run !== this.run) return;
      const rows = sortedInsights(result.matches);
      const clauses = result.ast?.clauses || [];
      const total = rows.reduce((sum, row) => sum + (row.estimated_reclaimable_bytes || 0), 0);
      const parsed = ui.h("div", { class: "ask-parsed" },
        ui.h("span", { class: "ask-count" }, rows.length ? `${format.plural(rows.length, "result")}${total ? `, ${human(total)}` : ""}` : "No results"),
        clauses.map((clause) => ui.chip(clauseText(clause, human, (tier) => this.tierName(tier)))));
      this.answers?.destroy();
      this.answers = null;
      if (!rows.length) {
        const fields = clauses.map((clause) => clause.field);
        const datedCache = fields.includes("age-days") && clauses.some((clause) => clause.value?.value === "cache-artifact");
        const wantsCopies = clauses.some((clause) => clause.value?.value === "exact-duplicate") && !store.state.payload.analysis?.content_analysis_complete;
        ui.fill(this.askResult, parsed, ui.emptyState({
          icon: "search", compact: true, title: wantsCopies ? "Duplicates have not been checked" : "Nothing matches",
          message: datedCache ? "Caches are listed without a date, so an age never matches them. Try a size instead."
            : wantsCopies ? "Finding exact copies means reading files, so it is a separate scan."
              : store.state.scanMode === "cache" ? "This scan only looked at known caches. Scan everything to ask about files." : "Try fewer words or a smaller size.",
          action: wantsCopies ? ui.button({ label: "Open Duplicates", onClick: () => ctx.navigate("duplicates") })
            : store.state.scanMode === "cache" ? ui.button({ label: "Scan everything", onClick: () => ctx.scan.start({ mode: "whole" }) }) : null,
        }));
        return;
      }
      this.answers = ui.virtualList({
        items: rows, rowHeight: 54, key: (row) => row.id, label: "Results", render: (row) => this.answer(row),
        onToggle: (row) => { if (this.nodeOf(row) !== null) ctx.selection.toggle(this.nodeOf(row)); },
      });
      ui.fill(this.askResult, parsed, ui.h("div", { class: "list" }, this.answers.el));
    } catch (error) {
      if (run !== this.run) return;
      this.answers?.destroy();
      this.answers = null;
      ui.fill(this.askResult, ui.h("div", { class: "plan-error" }, this.problem(error)));
    }
  },

  nodeOf(row) {
    return row.kind === "cache-artifact" && (row.permitted_actions || []).includes("purge-cache") && row.node_ids?.length ? row.node_ids[0] : null;
  },

  answer(row) {
    const { ctx } = this;
    const { ui, human, icon, groups, store, format, selection } = ctx;
    const { h } = ui;
    const path = row.paths?.[0] || "";
    const node = this.nodeOf(row);
    const finding = store.state.findingByNode.get(row.node_ids?.[0]);
    const isCache = row.kind === "cache-artifact";
    const isFile = ["large-file", "old-large-file"].includes(row.kind);
    const blocked = node !== null && !selection.canSelect(node);
    const lead = node !== null
      ? ui.checkbox({ label: `Select ${finding ? groups.findingName(finding) : row.title}`, checked: selection.has(node), disabled: blocked, tip: blocked ? selection.blockedReason(node) : null, onChange: () => selection.toggle(node) })
      : icon({ "exact-duplicate": "duplicates", "similar-media": "image", "possible-leftover": "leftovers", "application-data": "app", "project-regeneration": "code", "growth-anomaly": "trend", "storage-forecast": "trend" }[row.kind] || (isCache ? "folder" : categoryIcon(row.category)), 18);
    const title = isFile || !path ? (path ? format.baseName(path) : row.title) : finding ? groups.findingName(finding) : row.title;
    const type = finding ? groups.ruleTitle(finding.rule_id, finding.label) : "";
    const others = (row.paths?.length || 0) - 1;
    return ui.listRow({
      leading: h("span", { class: "ask-lead" }, lead),
      title: type && type !== title ? `${title}, ${type}` : title,
      subtitle: path ? ui.pathText(path) : row.explanation,
      tip: row.explanation,
      meta: isCache ? ui.tierBadge(row.risk, finding?.regen) : others > 0 ? `and ${format.plural(others, "more place")}` : isFile && row.modified_at ? `Changed ${format.age(row.modified_at)}${format.age(row.modified_at) === "today" ? "" : " ago"}` : null,
      size: row.estimated_reclaimable_bytes ? human(row.estimated_reclaimable_bytes) : "",
      trailing: path ? ui.button({ icon: "reveal", variant: "plain", size: "sm", tip: `Show in ${ctx.fileManager()}`, onClick: () => ctx.reveal(path) }) : null,
      selected: node !== null && selection.has(node),
      onContext: path ? (event) => ctx.contextMenu(event, { path, ruleId: finding?.rule_id, label: finding?.label, isFolder: isCache }) : null,
    });
  },
};
