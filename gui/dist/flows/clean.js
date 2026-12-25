// Review, test run, clean, receipt. One sheet that changes content in place.
//
// Rules kept from 2.1: high risk and unclassified items need a typed phrase,
// the phrase and the targets are worked out again at the moment of the click,
// `delete_targets` gets exactly { targets }, every skipped item is shown with
// its reason, and the same place is scanned again afterwards.
import { pet } from "../core/brand.js";
import { howBack } from "../core/groups.js";
import { errorText } from "../core/ipc.js";

const TIER_ORDER = ["high", "medium", "low"];
const PATHS_PER_PAGE = 100;
const REAP_MS = 1400; // a little longer than one reap

const sentence = (text) => { const value = String(text || "").trim(); return value ? value.charAt(0).toUpperCase() + value.slice(1) : ""; };

/**
 * Paths that are certainly gone: what the receipt says was removed, or without one
 * every target that was not skipped, if that adds up. Otherwise none.
 */
export function removedPaths(targets, result, receipt) {
  const listed = new Set((receipt?.items || []).filter((item) => item.status === "removed").map((item) => item.path));
  const certain = targets.map((target) => target.path).filter((path) => listed.has(path));
  if (certain.length || result.audit_error) return new Set(certain);
  const skipped = new Set((result.skipped || []).map((line) => splitSkipped(line, targets).path));
  const rest = targets.map((target) => target.path).filter((path) => !skipped.has(path));
  return new Set(rest.length === result.removed ? rest : []);
}

/** Backend lines read "path: why". Paths can contain ": ", so match known ones. */
export function splitSkipped(line, targets) {
  const text = String(line);
  let best = null;
  for (const target of targets) {
    if (text.startsWith(`${target.path}: `) && (!best || target.path.length > best.length)) best = target.path;
  }
  return best ? { path: best, reason: text.slice(best.length + 2) } : { path: "", reason: text };
}

const painted = () => new Promise((resolve) => {
  setTimeout(resolve, 120); // a hidden window never gets a frame
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
});
const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

let isOpen = false;

/**
 * Review the current selection and clean it.
 * Resolves when the sheet closes: true when something was removed. The rescan
 * starts by itself as soon as cleaning ends.
 */
export async function openClean(ctx) {
  const { store, selection, ui } = ctx;
  if (isOpen) return false;
  const busy = ctx.scan.busyReason();
  if (busy) {
    ui.toast(busy);
    return false;
  }
  if (!selection.stats().count) return false;
  isOpen = true;
  try {
    return await run(ctx);
  } finally {
    isOpen = false;
  }
}

function run(ctx) {
  const { store, selection, ui, icon, call, human, format, tree, groups, scan } = ctx;
  const { h, fill } = ui;
  const { plural } = format;
  const evidence = store.state.payload; // the scan these node ids belong to
  const expanded = new Set();
  let stage = "review";
  let cleaned = false;
  let trial = null; // last test run
  let typed = "";
  let problem = null; // { tone, text }
  let gone = []; // node ids that were removed

  const pinned = h("div", { class: "clean-pinned" });
  const box = ui.sheet({ title: " ", subtitle: " ", width: 600, class: "clean-sheet", content: [], actions: [] });
  box.el.insertBefore(pinned, box.footer);
  const heading = box.el.querySelector(".sheet-header h2");
  const note = box.el.querySelector(".sheet-header p");
  const head = (title, text) => { heading.textContent = title; note.textContent = text || ""; note.hidden = !text; };

  // A new scan makes every node id here meaningless, so the review cannot stay.
  const unsubscribe = store.subscribe((change) => {
    if (stage === "review" && change === "scan" && (store.state.scanning || store.state.payload !== evidence)) box.close();
  });

  // ---- review -------------------------------------------------------------

  function collect() {
    const sections = new Map([["none", new Map()], ...TIER_ORDER.map((tier) => [tier, new Map()])]);
    for (const id of selection.ids()) {
      const node = store.state.nodes[id];
      const finding = store.state.findingByNode.get(id);
      const ruleId = tree.ruleOf(id);
      const section = sections.get(!ruleId ? "none" : TIER_ORDER.includes(node.t) ? node.t : "high");
      const key = ruleId || `node-${id}`;
      let rule = section.get(key);
      if (!rule) {
        rule = {
          key, ruleId, tier: node.t, bytes: 0, items: [],
          title: ruleId ? groups.ruleTitle(ruleId, finding?.label) : tree.nameOf(id), path: tree.pathOf(id),
          regen: finding?.regen || node.g || "", warning: finding?.warning || "",
        };
        section.set(key, rule);
      }
      const bytes = tree.sizeOf(id);
      rule.bytes += bytes;
      rule.items.push({ id, bytes, path: tree.pathOf(id), finding });
    }
    return [...sections].map(([id, rules]) => {
      const rows = [...rules.values()].sort((a, b) => b.bytes - a.bytes);
      for (const row of rows) row.items.sort((a, b) => b.bytes - a.bytes);
      return { id, rows, bytes: rows.reduce((sum, row) => sum + row.bytes, 0), count: rows.reduce((sum, row) => sum + row.items.length, 0) };
    }).filter((section) => section.rows.length);
  }

  function keep(ids) {
    selection.setMany(ids, false);
    if (!selection.stats().count) { box.close(); return; }
    trial = null;
    renderReview();
    if (!box.el.contains(document.activeElement)) box.el.focus({ preventScroll: true });
  }

  /** Bytes that will go to the Trash, which are not free until it is emptied. */
  const toTrash = () => selection.ids().reduce((sum, id) => sum + (store.state.findingByNode.get(id)?.to_trash ? tree.sizeOf(id) : 0), 0);
  const TRASH_NOTE = "The space is free once you empty the Trash.";
  function whatHappens(bytes) {
    const trash = toTrash();
    if (!trash) return "Deleted for good, not moved to the Trash.";
    if (trash >= bytes) return `Moved to the Trash. ${TRASH_NOTE}`;
    return `${human(trash)} moves to the Trash, the rest is deleted for good.`;
  }

  const NAMES = 6;
  /** A download is only known by what is in it, so that is always in view. */
  function downloadRows(items) {
    return items.map(({ id, path, finding }) => {
      const contents = finding.contents || [];
      const more = contents.length - NAMES;
      return h("div", { class: "clean-download", oncontextmenu: (event) => ctx.contextMenu(event, { path }) },
        h("div", { class: "clean-download-head" }, ui.pathText(path), items.length > 1 && keepButton(format.baseName(path), [id])),
        contents.length > 0 && h("p", { dataset: { tip: more > 0 ? contents.join(", ") : "" } }, `Holds ${contents.slice(0, NAMES).join(", ")}${more > 0 ? ` and ${format.count(more)} more` : ""}.`),
        finding.used_by && h("p", { class: "clean-download-used" }, `${finding.used_by}.${/^\d/.test(finding.used_by) ? ` ${/^1 /.test(finding.used_by) ? "It stops" : "They stop"} working until you download this again.` : ""}`));
    });
  }

  const exact = (bytes) => `${format.count(bytes)} bytes`;
  const keepButton = (label, ids) => ui.button({ icon: "minus-circle", variant: "plain", size: "sm", tip: "Keep this", ariaLabel: `Keep ${label}`, class: "clean-keep", onClick: () => keep(ids) });

  function pathRows(items) {
    const host = h("div", { class: "clean-paths" });
    let shown = 0;
    const more = ui.button({ label: "Show more", variant: "plain", size: "sm", onClick: () => page() });
    function page() {
      const next = items.slice(shown, shown + PATHS_PER_PAGE);
      shown += next.length;
      more.remove();
      host.append(...next.map((item) => h("div", { class: "clean-path", oncontextmenu: (event) => ctx.contextMenu(event, { path: item.path }) },
        ui.pathText(item.path), h("span", { class: "clean-bytes tabular" }, exact(item.bytes)), keepButton(format.baseName(item.path), [item.id]))));
      if (shown < items.length) { more.setLabel(`Show more (${format.count(items.length - shown)} left)`); host.append(more); }
    }
    page();
    return host;
  }

  function ruleRow(rule) {
    const holder = h("div", { class: "clean-rule" });
    const back = howBack(rule.regen, rule.tier);
    const download = Boolean(rule.items[0].finding?.to_trash);
    const open = !download && expanded.has(rule.key);
    const toggle = h(download ? "div" : "button", {
      type: download ? null : "button", class: "clean-rule-head", "aria-expanded": download ? null : String(open),
      onclick: download ? null : () => {
        const on = !expanded.has(rule.key);
        if (on) expanded.add(rule.key); else expanded.delete(rule.key);
        toggle.setAttribute("aria-expanded", String(on));
        if (on) holder.append(pathRows(rule.items));
        else holder.querySelector(".clean-paths")?.remove();
      },
    },
    download ? icon("trash", 12) : icon("chevron-right", 12),
    h("span", { class: "clean-rule-text" },
      h("span", { class: "clean-rule-title" }, rule.ruleId ? rule.title : ui.pathText(rule.path), rule.items.length > 1 && h("span", { class: "clean-rule-count" }, plural(rule.items.length, "item"))),
      h("span", { class: "clean-rule-back" }, rule.ruleId ? [back.lead, back.text] : "No known way to get it back")),
    h("span", { class: "clean-rule-size tabular", dataset: { tip: exact(rule.bytes) } }, human(rule.bytes)));
    holder.append(h("div", { class: "clean-rule-line" }, toggle, keepButton(rule.title, rule.items.map((item) => item.id))));
    if (rule.warning) holder.append(h("p", { class: ["clean-warning", `clean-warning-${rule.tier}`] }, icon("warning", 14), h("span", null, sentence(rule.warning))));
    if (download) holder.append(...downloadRows(rule.items));
    if (open) holder.append(pathRows(rule.items));
    return holder;
  }

  function sectionBlock(section) {
    const regens = section.rows.map((rule) => rule.regen);
    const info = section.id === "none" ? null : groups.tierInfo(section.id, regens);
    return h("section", { class: "clean-section" },
      h("div", { class: "clean-section-head" },
        info ? ui.tierBadge(section.id, regens) : ui.chip("Not recognized", "warning"),
        h("span", { class: "clean-section-hint" }, info ? info.hint : ""),
        h("span", { class: "clean-section-size tabular" }, human(section.bytes))),
      !info && ui.notice({
        tone: "warning",
        text: `${plural(section.count, "item")} did not match any rule. CacheReaper cannot tell you how to get ${section.count === 1 ? "it" : "them"} back, and ${section.count === 1 ? "it may not be a cache" : "they may not be caches"} at all.`,
      }),
      h("div", { class: "clean-rules" }, section.rows.map(ruleRow)));
  }

  const skippedList = (rows) => h("div", { class: "clean-skipped" }, rows.map((row) => h("div", { class: "clean-skipped-row" },
    row.path && ui.pathText(row.path), h("span", null, sentence(row.reason) || "No reason given"))));

  let confirmButton = null;
  let trialButton = null;

  function renderReview() {
    const { bytes, count, high, unclassified } = selection.stats();
    const phrase = selection.requiredPhrase();
    const scroll = box.body.scrollTop;
    head(`Clean ${human(bytes)}?`, `${plural(count, "item")}, ${exact(bytes)}. ${whatHappens(bytes)}`);

    fill(box.body,
      trial?.skipped.length > 0 && h("section", { class: "clean-section" },
        h("div", { class: "clean-section-head" }, h("strong", null, "Would be skipped")), skippedList(trial.skipped)),
      collect().map(sectionBlock));
    box.body.scrollTop = scroll;

    confirmButton = ui.button({ label: `Clean ${human(bytes)}`, variant: phrase ? "danger" : "primary", disabled: Boolean(phrase) && typed !== phrase, onClick: clean });
    trialButton = ui.button({ label: "Test without deleting", variant: "plain", class: "clean-trial", tip: "Checks every item the way cleaning does, and removes nothing.", onClick: test });

    const reasons = [high && `${plural(high, "high-risk item")} (marked Review) that may not come back`, unclassified && `${plural(unclassified, "item")} not matched by any rule`].filter(Boolean).join(", ");
    const input = phrase && ui.textField({
      value: typed, label: `Type ${phrase} to confirm`,
      onInput: (value) => { typed = value; confirmButton.disabled = value !== phrase; },
      onEnter: () => { if (!confirmButton.disabled) clean(); },
    });
    fill(pinned,
      problem && ui.notice(problem),
      trial && ui.notice({
        tone: trial.skipped.length ? "warning" : "info",
        text: `Test done. ${plural(trial.removed, "item")}, ${human(trial.freed)}, can be cleaned${trial.skipped.length ? ` and ${format.count(trial.skipped.length)} would be skipped` : ""}. Nothing was deleted.`,
      }),
      phrase && h("div", { class: "clean-phrase" }, h("p", null, `This includes ${reasons}. To confirm, type `, h("strong", null, phrase)), input));
    pinned.hidden = !pinned.childNodes.length;
    fill(box.footer, trialButton, ui.button({ label: "Cancel", onClick: () => box.close() }), confirmButton);
    box.footer.hidden = false;
    return input;
  }

  /** Being busy is not a failure: it is said plainly and nothing is logged. */
  function explain(error, lead) {
    const refused = scan.refusal(error);
    if (!refused) console.error(error);
    problem = refused ? { tone: "info", text: `${refused} Nothing was deleted.` } : { tone: "error", text: `${lead}: ${errorText(error)}` };
  }

  const current = () => !store.state.scanning && store.state.payload === evidence;

  async function test() {
    if (stage !== "review" || !current()) return;
    const targets = selection.targets();
    problem = null;
    stage = "testing";
    box.setDismissible(false);
    for (const node of box.el.querySelectorAll("button, input")) node.disabled = true;
    trialButton.setBusy(true, "Testing");
    try {
      const result = await call("delete_targets", { targets, dryRun: true });
      trial = { freed: result.freed + (result.trashed || 0), removed: result.removed, skipped: (result.skipped || []).map((line) => splitSkipped(line, targets)) };
    } catch (error) {
      explain(error, "Could not run the test");
    }
    stage = "review";
    box.setDismissible(true);
    const input = renderReview();
    if (trial?.skipped.length) box.body.scrollTop = 0;
    (input || box.el).focus({ preventScroll: true });
  }

  // ---- clean --------------------------------------------------------------

  async function clean() {
    if (stage !== "review" || !current()) return;
    // Decided again from the live selection, not from what the sheet drew.
    const phrase = selection.requiredPhrase();
    if (phrase && typed !== phrase) return;
    const targets = selection.targets();
    const ids = selection.ids(); // in the same order
    if (!targets.length) return;
    const { bytes, count } = selection.stats();

    const checking = toTrash() > 0; // before the selection is cleared
    stage = "cleaning";
    problem = null;
    box.setDismissible(false);
    head(`Cleaning ${human(bytes)}`, "");
    pinned.hidden = true;
    box.footer.hidden = true;
    fill(box.body, h("div", { class: "clean-working clean-fade", role: "status" },
      ui.progressBar(null, "Cleaning"), h("p", null, `Checking and removing ${plural(count, "item")}. ${checking ? "Every downloaded file is checked first. " : ""}This can take a few minutes for big folders.`)));
    box.el.focus({ preventScroll: true });
    await painted();

    let result;
    try {
      result = await scan.changeFiles(() => call("delete_targets", { targets }));
    } catch (error) {
      stage = "review";
      typed = "";
      explain(error, "Could not clean");
      box.setDismissible(true);
      renderReview();
      return;
    }
    cleaned = result.removed > 0;
    if (cleaned) {
      // True even if the scan below is stopped: these are gone, and the totals still count them.
      selection.clear();
      store.set({ stale: true, cleaned: true }, "stale");
    }
    const receipt = result.receipt_id
      ? await within(call("history_detail", { receiptId: result.receipt_id }).catch((error) => { console.error(error); return null; }), 4000)
      : null;
    const paths = removedPaths(targets, result, receipt);
    gone = ids.filter((_, i) => paths.has(targets[i].path));
    stage = "receipt";
    box.setDismissible(true);
    renderReceipt(result, receipt, targets);
    scan.rescan(); // reports its own failures
  }

  // ---- receipt ------------------------------------------------------------

  function renderReceipt(result, receipt, targets) {
    const lines = (result.skipped || []).map((line) => splitSkipped(line, targets));
    // The receipt also names items that were already gone, which the result leaves out.
    const seen = new Set(lines.map((row) => row.path).filter(Boolean));
    for (const item of receipt?.items || []) {
      if (item.status === "skipped" && !seen.has(item.path)) lines.push({ path: item.path, reason: item.reason });
    }
    const trashed = result.trashed || 0;
    const total = result.freed + trashed;
    const items = lines.filter((row) => row.path).length;
    const change = receipt?.summary?.signed_free_space_change;
    const measured = change !== null && change !== undefined;
    const freeAfter = receipt?.summary?.free_after;
    const fact = (label, value, hint) => h("div", { class: "clean-fact" }, h("dt", null, label, hint && h("small", null, hint)), h("dd", { class: "tabular" }, value));

    // The full stop to the work: he reaps once, then hops. Only for a clean that
    // ended well, and the dialog keeps a plain name.
    const well = cleaned && !result.audit_error;
    if (well) {
      const reaper = pet({ size: 48 });
      box.el.querySelector(".sheet-header").append(h("div", { class: "clean-pet" }, reaper.el));
      reaper.reap();
      setTimeout(() => reaper.setMood("happy", { once: true }), REAP_MS);
    }
    box.el.removeAttribute("aria-labelledby");
    box.el.setAttribute("aria-label", cleaned ? `${human(total)} cleaned` : "Nothing was cleaned");
    head(well ? `${human(total)} laid to rest` : cleaned ? `${human(total)} cleaned` : "Nothing was cleaned",
      cleaned ? (lines.length ? `${items ? plural(items, "item") : "Something"} ${items > 1 ? "were" : "was"} left alone.` : "Everything you chose was removed.") : "Your files are as they were.");
    fill(box.body, h("div", { class: "clean-fade" },
      result.audit_error && ui.notice({ tone: "error", text: `The receipt is not complete, so cleaning stopped: ${result.audit_error}` }),
      (cleaned || items > 0) && h("dl", { class: "clean-facts" },
        fact("Removed", plural(result.removed, "item")),
        items > 0 && fact("Skipped", plural(items, "item")),
        cleaned && result.freed > 0 && fact("Estimated size", human(result.freed), "From the scan"),
        trashed > 0 && fact("In the Trash", human(trashed), "Free once you empty it"),
        cleaned && fact("Free space change", measured ? format.signed(change) : "Not measured", "Measured on the disk"),
        cleaned && freeAfter !== null && freeAfter !== undefined && fact("Free now", human(freeAfter))),
      cleaned && measured && Math.abs(change - result.freed) > Math.max(result.freed * 0.1, 50 * 1024 ** 2)
        && h("p", { class: "clean-explain" }, "The two can differ. Snapshots and shared files hold on to space for a while, and other apps write to the disk too."),
      lines.length > 0 && h("section", { class: "clean-section" }, h("div", { class: "clean-section-head" }, h("strong", null, items ? "Left alone" : "What happened")), skippedList(lines))));
    box.body.scrollTop = 0;
    pinned.hidden = true;
    const done = ui.button({ label: "Done", variant: "primary", onClick: () => box.close() });
    fill(box.footer,
      result.receipt_id && ui.button({ label: "View in History", onClick: () => { box.close(); ctx.navigate("history", { receiptId: result.receipt_id }); } }), done);
    box.footer.hidden = false;
    done.focus({ preventScroll: true });
  }

  const input = renderReview();
  if (input) input.focus({ preventScroll: true });
  return box.closed.then(() => {
    unsubscribe();
    // Told now, not when it happened: the map marks these blocks when it is seen again.
    if (gone.length && store.state.payload === evidence) store.set({ gone: new Set([...store.state.gone, ...gone]) }, "gone");
    return cleaned;
  });
}
