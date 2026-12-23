// Component kit. Everything here builds DOM with textContent, never innerHTML:
// file names are hostile input.
import { releasePets, restingPet } from "./brand.js";
import { icon } from "./icons.js";
import { tildify } from "./format.js";
import { tierInfo } from "./groups.js";
import { store } from "./store.js";

let serial = 0;
const uid = (prefix) => `${prefix}-${(serial += 1)}`;
const overlays = () => document.getElementById("overlays");
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------------------
// elements
// ---------------------------------------------------------------------------

/**
 * h("div", { class: "row", onclick: fn, dataset: { id: 3 } }, "text", node, [more])
 * Props: class, dataset{}, style{} (custom properties allowed), on<event>, any
 * attribute, or the properties value/checked/disabled/indeterminate.
 * null and false children and props are skipped. Strings become text nodes.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  const isProps = props && typeof props === "object" && !(props instanceof Node) && !Array.isArray(props);
  if (!isProps && props !== undefined && props !== null) children.unshift(props);
  for (const [key, value] of Object.entries(isProps ? props : {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "innerHTML" || key === "outerHTML" || key === "srcdoc") throw new Error(`h(): ${key} is not allowed`);
    if (key === "class") el.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "style" && typeof value === "object") {
      for (const [name, v] of Object.entries(value)) {
        if (name.startsWith("--")) el.style.setProperty(name, v);
        else el.style[name] = v;
      }
    } else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (["value", "checked", "disabled", "indeterminate", "hidden"].includes(key)) el[key] = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

/** Replace everything inside `el`. Pets in it are stopped. */
export function fill(el, ...children) {
  releasePets(el);
  el.textContent = "";
  append(el, children);
  return el;
}

// ---------------------------------------------------------------------------
// controls
// ---------------------------------------------------------------------------

/**
 * @param {{label?: string, icon?: string, trailingIcon?: string, variant?: "secondary"|"primary"|"brand"|"plain"|"danger",
 *   size?: "sm"|"md"|"lg", onClick?: Function, disabled?: boolean, tip?: string, ariaLabel?: string, class?: string}} o
 * "brand" is red: the one main button of a section. Never in a sheet that
 * deletes, where red has to mean danger.
 * Methods on the element: setLabel(text), setBusy(bool, label?)
 */
export function button({
  label = "", icon: name, trailingIcon, variant = "secondary", size = "md", onClick, disabled = false, tip, ariaLabel, class: extra = "",
} = {}) {
  const text = label ? h("span", { class: "btn-label" }, label) : null;
  const el = h("button", {
    type: "button",
    class: ["btn", `btn-${variant}`, `btn-${size}`, !label && "btn-icon", extra],
    disabled,
    "aria-label": ariaLabel || (!label ? tip : null),
    dataset: tip ? { tip } : {},
    onclick: onClick,
  }, name && icon(name, size === "lg" ? 20 : size === "sm" ? 14 : 16), text, trailingIcon && icon(trailingIcon, 12));
  el.setLabel = (value) => { if (text) text.textContent = value; };
  let idle = label;
  el.setBusy = (on, busyLabel) => {
    if (on && !el.classList.contains("is-busy")) idle = text ? text.textContent : "";
    el.classList.toggle("is-busy", on);
    el.disabled = on;
    el.setAttribute("aria-busy", String(on));
    el.setLabel(on ? busyLabel || idle : idle);
  };
  return el;
}

/**
 * Capsule segmented control.
 * @param {{options: {value: string, label?: string, icon?: string, tip?: string}[], value: string, onChange: (value: string) => void, label: string, size?: "sm"|"md"}} o
 * Methods: setValue(value) (silent), getValue()
 */
export function segmented({ options, value, onChange, label, size = "md" }) {
  let current = value;
  const thumb = h("span", { class: "seg-thumb", "aria-hidden": "true" });
  const buttons = options.map((option) => h("button", {
    type: "button", role: "radio", class: "seg-item", dataset: { value: option.value, ...(option.tip ? { tip: option.tip } : {}) },
    "aria-label": option.label ? null : option.tip || option.value,
    onclick: () => pick(option.value),
  }, option.icon && icon(option.icon, 16), option.label && h("span", null, option.label)));
  const el = h("div", { class: ["segmented", `segmented-${size}`], role: "radiogroup", "aria-label": label }, thumb, buttons);

  function place(animate = true) {
    const at = options.findIndex((option) => option.value === current);
    buttons.forEach((node, i) => {
      node.setAttribute("aria-checked", String(i === at));
      node.tabIndex = i === at || (at < 0 && i === 0) ? 0 : -1;
    });
    const target = buttons[at];
    thumb.style.opacity = target ? "1" : "0";
    if (!target || !target.offsetWidth) return;
    thumb.style.transition = animate ? "" : "none";
    thumb.style.width = `${target.offsetWidth}px`;
    thumb.style.transform = `translateX(${target.offsetLeft}px)`;
    if (!animate) { void thumb.offsetWidth; thumb.style.transition = ""; }
  }
  function pick(next) {
    if (next === current) return;
    current = next;
    place();
    onChange?.(next);
  }
  el.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const at = Math.max(0, options.findIndex((option) => option.value === current));
    const next = (at + step + options.length) % options.length;
    pick(options[next].value);
    buttons[next].focus();
  });
  el.setValue = (next) => { current = next; place(el.isConnected); };
  el.getValue = () => current;
  if (window.ResizeObserver) new ResizeObserver(() => place(false)).observe(el);
  place(false);
  return el;
}

/**
 * Search box. Marked data-search, so Cmd-F focuses the one in the visible view.
 * Esc clears it, then leaves it. Methods: setValue(text). Property: input.
 */
export function searchField({ placeholder = "Search", value = "", onInput, label, width }) {
  const input = h("input", {
    type: "text", class: "search-input", placeholder, value, "aria-label": label || placeholder, spellcheck: "false",
    autocomplete: "off", autocapitalize: "off", "data-search": "",
  });
  const clear = h("button", { type: "button", class: "search-clear", "aria-label": "Clear search", tabindex: "-1" }, icon("close", 10));
  const el = h("div", { class: "search", role: "search", style: width ? { width: `${width}px` } : {} }, icon("search", 15), input, clear);
  const sync = () => el.classList.toggle("has-value", Boolean(input.value));
  const emit = () => { sync(); onInput?.(input.value); };
  input.addEventListener("input", emit);
  clear.addEventListener("click", () => { input.value = ""; emit(); input.focus(); });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (input.value) { input.value = ""; emit(); } else input.blur();
  });
  el.input = input;
  el.setValue = (text) => { input.value = text; sync(); };
  sync();
  return el;
}

/** Checkbox. Methods: set({checked, indeterminate, disabled}). Property: input. */
export function checkbox({ checked = false, indeterminate = false, disabled = false, label, text, tip, onChange } = {}) {
  const input = h("input", { type: "checkbox", class: "check-input", checked, disabled, "aria-label": text ? null : label });
  input.indeterminate = indeterminate;
  const el = h("label", { class: "check", dataset: tip ? { tip } : {} }, input, h("span", { class: "check-box", "aria-hidden": "true" }, icon("check", 12), icon("minus", 12)), text && h("span", { class: "check-text" }, text));
  el.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("change", () => onChange?.(input.checked));
  el.input = input;
  el.set = (next) => {
    for (const key of ["checked", "indeterminate", "disabled"]) if (next[key] !== undefined) input[key] = next[key];
  };
  return el;
}

/** Checkbox state from selection.stateOf(): "all" | "some" | "none". */
export const checkState = (state) => ({ checked: state === "all", indeterminate: state === "some" });

/** On/off switch. onChange may return a promise; a rejection flips it back. Method: set(bool). */
export function toggle({ checked = false, disabled = false, label, onChange } = {}) {
  const el = h("button", { type: "button", role: "switch", class: "switch", disabled, "aria-label": label, "aria-checked": String(checked) }, h("span", { class: "switch-knob" }));
  let on = checked;
  el.set = (value) => { on = value; el.setAttribute("aria-checked", String(on)); };
  el.addEventListener("click", async () => {
    const next = !on;
    el.set(next);
    try {
      await onChange?.(next);
    } catch (error) {
      el.set(!next);
      console.error(error);
      toast("Could not save that setting.", { tone: "error" });
    }
  });
  return el;
}

/** Pop-up button that opens a menu of choices. Method: setValue(value). */
export function select({ options, value, onChange, label, size = "md" }) {
  let current = value;
  const text = h("span", { class: "btn-label" });
  const el = h("button", { type: "button", class: ["btn", "btn-secondary", `btn-${size}`, "select"], "aria-haspopup": "menu", "aria-label": label }, text, icon("chevrons", 12));
  const sync = () => {
    const name = options.find((option) => option.value === current)?.label || "";
    text.textContent = name;
    if (label) el.setAttribute("aria-label", `${label}: ${name}`);
  };
  el.addEventListener("click", () => menu(el, options.map((option) => ({
    label: option.label, detail: option.detail, checked: option.value === current,
    onSelect: () => { if (option.value !== current) { current = option.value; sync(); onChange?.(current); } },
  })), { label }));
  el.setValue = (next) => { current = next; sync(); };
  sync();
  return el;
}

/** Text or number input with the shared style. */
export function textField({ value = "", placeholder = "", label, type = "text", onInput, onEnter, width } = {}) {
  const el = h("input", { class: "field", type, value, placeholder, "aria-label": label || placeholder, spellcheck: "false", autocomplete: "off", style: width ? { width: `${width}px` } : {} });
  if (onInput) el.addEventListener("input", () => onInput(el.value));
  if (onEnter) el.addEventListener("keydown", (event) => { if (event.key === "Enter") onEnter(el.value); });
  return el;
}

// ---------------------------------------------------------------------------
// content
// ---------------------------------------------------------------------------

/** Risk badge: dot + word. Colour is never the only signal. `regen` is how the item comes back, or a list. */
export function tierBadge(tier, regen) {
  const info = tierInfo(tier, regen);
  return h("span", { class: ["tier", `tier-${info.id}`], dataset: { tip: info.hint } }, h("i", { "aria-hidden": "true" }), info.label);
}

/** Neutral capsule label. */
export const chip = (text, name) => h("span", { class: "chip" }, name && icon(name, 12), text);

/** Page title block. actions: nodes on the right. */
export function pageHeader({ title, subtitle, actions } = {}) {
  const sub = h("p", { class: "page-subtitle" }, subtitle || "");
  sub.hidden = !subtitle;
  const el = h("header", { class: "page-header" }, h("div", { class: "page-heading" }, h("h1", { class: "page-title" }, title), sub), actions && h("div", { class: "page-actions" }, actions));
  el.setSubtitle = (text) => { sub.textContent = text || ""; sub.hidden = !text; };
  return el;
}

/** Heading above a block of content. */
export const sectionHeader = (title, trailing, note) => h("div", { class: "section-header" },
  h("div", null, h("h2", null, title), note && h("p", null, note)), trailing && h("div", { class: "section-trailing" }, trailing));

/** Plain surface. With onClick it becomes a button-like card. */
export function card({ class: extra = "", onClick, label, padded = true } = {}, ...children) {
  const el = h(onClick ? "button" : "div", {
    class: ["card", padded && "card-padded", onClick && "card-action", extra], type: onClick ? "button" : null, "aria-label": label, onclick: onClick,
  });
  append(el, children);
  return el;
}

/**
 * One line in a list. `leading` and `trailing` take nodes; `size` is the bold
 * right-aligned figure. onClick makes the whole row clickable.
 */
export function listRow({ leading, title, subtitle, trailing, size, meta, onClick, onContext, selected = false, tip, class: extra = "" } = {}) {
  return h("div", { class: ["row", onClick && "row-action", selected && "is-selected", extra], onclick: onClick, oncontextmenu: onContext },
    leading && h("div", { class: "row-leading" }, leading),
    h("div", { class: "row-text" },
      h("div", { class: "row-title", dataset: tip ? { tip } : {} }, title),
      subtitle && h("div", { class: "row-subtitle" }, subtitle)),
    meta && h("div", { class: "row-meta" }, meta),
    size !== undefined && size !== null && h("div", { class: "row-size" }, size),
    trailing && h("div", { class: "row-trailing" }, trailing));
}

/**
 * A path that shortens in the middle, so the last part stays readable, with the
 * home folder shown as ~. The tooltip has the full path.
 */
export function pathText(path) {
  const shown = tildify(path, store.state.homePath);
  const trimmed = shown.replace(/[\\/]+$/, "");
  const at = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return h("span", { class: "path", dataset: { tip: path } },
    at > 0 && h("span", { class: "path-dir" }, shown.slice(0, at)), h("span", { class: "path-base" }, at > 0 ? shown.slice(at) : shown));
}

/** Rounded container for rows. */
export const list = (...rows) => {
  const el = h("div", { class: "list" });
  append(el, rows);
  return el;
};

/**
 * Column headings with sorting.
 * @param {{columns: {id: string, label: string, width?: string, align?: "end", sortable?: boolean}[], sort: string, direction: "asc"|"desc", onSort: (id, direction) => void}} o
 * Uses the CSS grid variable --columns; put the same value on your rows. Needs
 * a role="table" around it and a virtualList with role "rowgroup".
 */
export function tableHeader({ columns, sort, direction = "desc", onSort }) {
  let state = { sort, direction };
  const el = h("div", { class: "table-header", role: "row", style: { "--columns": columns.map((column) => column.width || "minmax(0, 1fr)").join(" ") } });
  const draw = () => fill(el, columns.map((column) => {
    const on = state.sort === column.id;
    const cls = ["th", column.align === "end" && "th-end", on && "is-sorted"];
    const aria = on ? (state.direction === "asc" ? "ascending" : "descending") : null;
    // A column without a label is decoration, unless it says what it holds.
    if (!column.sortable) return h("div", { class: cls, role: "columnheader", "aria-label": column.ariaLabel, "aria-hidden": column.label || column.ariaLabel ? null : "true" }, column.label);
    return h("div", { class: cls, role: "columnheader", "aria-sort": aria }, h("button", {
      type: "button",
      onclick: () => {
        state = { sort: column.id, direction: on && state.direction === "desc" ? "asc" : on ? "desc" : column.first || "desc" };
        draw();
        el.querySelectorAll(".th")[columns.indexOf(column)].querySelector("button").focus();
        onSort?.(state.sort, state.direction);
      },
    }, column.label, on && icon(state.direction === "asc" ? "chevron-up" : "chevron-down", 10)));
  }));
  el.setSort = (id, dir) => { state = { sort: id, direction: dir }; draw(); };
  draw();
  return el;
}

/**
 * Centered message for a view with nothing to show. action: node or nodes.
 * pet: the reaper sleeps here instead of the icon, and the action wakes him.
 */
export function emptyState({ icon: name = "scan", title, message, action, compact = false, pet = false } = {}) {
  const actions = action && h("div", { class: "state-actions" }, action);
  return h("div", { class: ["state", compact && "state-compact"] },
    pet ? h("div", { class: "state-pet" }, restingPet({ wake: actions || null }).el) : h("div", { class: "state-icon" }, icon(name, compact ? 22 : 30)),
    h("h2", null, title), message && h("p", null, message), actions);
}

export function errorState({ title = "Something went wrong", message, action, compact = false } = {}) {
  const el = emptyState({ icon: "warning", title, message, action, compact });
  el.classList.add("state-error");
  el.setAttribute("role", "alert");
  return el;
}

/** Thin progress bar. value 0..1, or null for a moving bar. Method: set(value). */
export function progressBar(value = null, label = "Progress") {
  const bar = h("i");
  const el = h("div", { class: "progress", role: "progressbar", "aria-label": label, "aria-valuemin": "0", "aria-valuemax": "100" }, bar);
  el.set = (next) => {
    const known = next !== null && next !== undefined;
    el.classList.toggle("is-indeterminate", !known);
    bar.style.transform = known ? `scaleX(${Math.max(0, Math.min(1, next))})` : "";
    if (known) el.setAttribute("aria-valuenow", String(Math.round(next * 100)));
    else el.removeAttribute("aria-valuenow");
  };
  el.set(value);
  return el;
}

/** Centered "working" state. Method: set({title, message, value}). */
export function progressState({ title = "Scanning", message = "", value = null, action } = {}) {
  const heading = h("h2", null, title);
  const text = h("p", { class: "tabular" }, message);
  const bar = progressBar(value, title);
  const el = h("div", { class: "state state-progress" }, heading, text, bar, action && h("div", { class: "state-actions" }, action));
  el.set = (next) => {
    if (next.title !== undefined) heading.textContent = next.title;
    if (next.message !== undefined) text.textContent = next.message;
    if (next.value !== undefined) bar.set(next.value);
  };
  return el;
}

export const spinner = (size = 16) => h("span", { class: "spinner", role: "status", "aria-label": "Working", style: { width: `${size}px`, height: `${size}px` } });

/** Inline message strip. tone: "info" | "warning" | "error". */
export function notice({ tone = "info", text, action } = {}) {
  return h("div", { class: ["notice", `notice-${tone}`], role: tone === "error" ? "alert" : "note" },
    icon(tone === "info" ? "info" : "warning", 16), h("div", { class: "notice-text" }, text), action);
}

/** Expandable block. Method: setOpen(bool). */
export function disclosure({ summary, content, open = false, onToggle } = {}) {
  const id = uid("disclosure");
  const body = h("div", { class: "disclosure-body", id }, content);
  const head = h("button", { type: "button", class: "disclosure-head", "aria-controls": id }, icon("chevron-right", 12), h("span", { class: "disclosure-summary" }, summary));
  const el = h("div", { class: "disclosure" }, head, body);
  let isOpen = open;
  el.setOpen = (value) => {
    isOpen = value;
    el.classList.toggle("is-open", isOpen);
    head.setAttribute("aria-expanded", String(isOpen));
    body.hidden = !isOpen;
  };
  head.addEventListener("click", () => { el.setOpen(!isOpen); onToggle?.(isOpen); });
  el.setOpen(open);
  return el;
}

/**
 * Bar split into parts, for capacity.
 * @param {{segments: {value: number, label: string, tone: string}[], total: number, height?: number, label?: string}} o
 * tone: "used" | "used-soft" | "low" | "medium" | "high". What is left over is free space.
 */
export function capacityBar({ segments, total, height = 14, label = "Disk usage" }) {
  const el = h("div", { class: "capacity", role: "img", "aria-label": label, style: { height: `${height}px` } });
  for (const segment of segments) {
    if (!(segment.value > 0) || !(total > 0)) continue;
    el.append(h("span", { class: ["capacity-part", `capacity-${segment.tone}`], style: { flexBasis: `${Math.min(100, (segment.value / total) * 100)}%` }, dataset: { tip: segment.label } }));
  }
  return el;
}

/** Legend swatch that matches capacityBar tones. */
export const legend = (tone, label, value) => h("span", { class: "legend" }, h("i", { class: `capacity-${tone}`, "aria-hidden": "true" }), label, value && h("b", null, value));

// ---------------------------------------------------------------------------
// overlays: one stack, Esc closes the top
// ---------------------------------------------------------------------------

const stack = [];

/** Close the topmost sheet, menu or popover. Returns false when none is open. */
export function closeTop() {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.dismiss();
  return true;
}
export const hasOverlay = () => stack.length > 0;
export const hasModal = () => stack.some((entry) => entry.modal);

// Fades start hidden. A window that is not drawing never advances them, so a
// timer drops the transition and leaves the finished state.
function settle(el, on) {
  clearTimeout(el.settleTimer);
  el.classList.remove("is-settled");
  if (on) el.settleTimer = setTimeout(() => el.classList.add("is-settled"), 500);
}
// Tells the page to paint over the native glass behind the sidebar.
const markModal = () => document.documentElement.toggleAttribute("data-modal", hasModal());

const FOCUSABLE = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])";

function open(el, { modal = false, dismiss, restoreFocus = true, trap = modal }) {
  const before = document.activeElement;
  const entry = { el, modal, dismiss, closed: false };
  stack.push(entry);
  overlays().append(el);
  void el.offsetWidth; // start the transition from the closed state
  el.classList.add("is-open");
  settle(el, true);
  markModal();
  // On the document, not the sheet: redrawing a sheet can drop the focus to the page behind it.
  const keep = (event) => {
    if (event.key !== "Tab" || stack[stack.length - 1] !== entry) return;
    const nodes = [...el.querySelectorAll(FOCUSABLE)].filter((node) => node.offsetParent !== null);
    if (!nodes.length) { event.preventDefault(); return; }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const at = document.activeElement;
    if (event.shiftKey ? at === first || at === el || !el.contains(at) : at === last || !el.contains(at)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  };
  if (trap) document.addEventListener("keydown", keep, true);
  return function close() {
    if (entry.closed) return;
    entry.closed = true;
    stack.splice(stack.indexOf(entry), 1);
    settle(el, false);
    markModal();
    el.classList.remove("is-open");
    el.classList.add("is-closing");
    el.style.pointerEvents = "none";
    document.removeEventListener("keydown", keep, true);
    if (restoreFocus && (el.contains(document.activeElement) || document.activeElement === document.body)) {
      if (before && before.isConnected) before.focus({ preventScroll: true });
      // What opened it can be gone or hidden by now. The section is the next best place.
      if (document.activeElement !== before || before === document.body) document.querySelector(".view:not([hidden])")?.focus({ preventScroll: true });
    }
    setTimeout(() => { releasePets(el); el.remove(); }, reduced() ? 120 : 240);
  };
}

/**
 * Modal sheet over a dimmed window.
 * @param {{title?: string, subtitle?: string, content?: Node|Node[], actions?: Node|Node[], width?: number,
 *   dismissible?: boolean, onClose?: Function, class?: string, label?: string}} o
 * @returns {{el: HTMLElement, body: HTMLElement, footer: HTMLElement, close: Function, closed: Promise<void>, setDismissible(bool)}}
 */
export function sheet({ title, subtitle, content, actions, width = 520, dismissible = true, onClose, class: extra = "", label } = {}) {
  const id = uid("sheet");
  let canDismiss = dismissible;
  const body = h("div", { class: "sheet-body" }, content);
  const footer = h("footer", { class: "sheet-footer" }, actions);
  footer.hidden = !actions;
  const panel = h("section", {
    class: ["sheet", "glass-thick", extra], role: "dialog", "aria-modal": "true", tabindex: "-1",
    "aria-labelledby": title ? id : null, "aria-label": title ? null : label, style: { maxWidth: `${width}px` },
  }, title && h("header", { class: "sheet-header" }, h("h2", { id }, title), subtitle && h("p", null, subtitle)), body, footer);
  const scrim = h("div", { class: "scrim" }, panel);
  let done;
  const closed = new Promise((resolve) => { done = resolve; });
  const remove = open(scrim, { modal: true, dismiss: () => { if (canDismiss) close(); } });
  let finished = false;
  function close() {
    if (finished) return;
    finished = true;
    remove();
    onClose?.();
    done();
  }
  let pressedOutside = false;
  scrim.addEventListener("pointerdown", (event) => { pressedOutside = event.target === scrim; });
  scrim.addEventListener("click", (event) => { if (pressedOutside && event.target === scrim && canDismiss) close(); });
  const auto = panel.querySelector("[autofocus]");
  (auto || panel).focus({ preventScroll: true });
  return { el: panel, body, footer, close, closed, setDismissible: (value) => { canDismiss = value; } };
}

function place(el, anchor, { align = "start", gap = 6 } = {}) {
  const pad = 8;
  const isPoint = typeof anchor.x === "number" && !(anchor instanceof Element);
  const rect = isPoint ? { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 } : anchor.getBoundingClientRect();
  const space = isPoint ? 0 : gap;
  const w = el.offsetWidth;
  const height = el.offsetHeight;
  let left = align === "end" ? rect.right - w : align === "center" ? rect.left + rect.width / 2 - w / 2 : rect.left;
  left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
  const below = window.innerHeight - rect.bottom - space - pad;
  const above = rect.top - space - pad;
  const up = height > below && above > below;
  let top = up ? rect.top - space - height : rect.bottom + space;
  top = Math.max(pad, Math.min(top, window.innerHeight - height - pad));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
  const originX = Math.max(0, Math.min(w, rect.left + rect.width / 2 - left));
  el.style.transformOrigin = `${originX}px ${up ? "100%" : "0"}`;
}

function floating(el, anchor, options, onClosed) {
  let remove = () => {};
  const outside = (event) => {
    if (el.contains(event.target)) return;
    // Pressing the button that opened it closes it, and must not reopen it.
    if (anchor instanceof Element && anchor.contains(event.target)) {
      const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
      anchor.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => anchor.removeEventListener("click", swallow, { capture: true }), 600);
    }
    close();
  };
  function close() {
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("blur", close);
    window.removeEventListener("resize", close);
    if (anchor instanceof Element) anchor.removeAttribute("aria-expanded");
    remove();
    onClosed?.();
  }
  el.style.left = "0px";
  el.style.top = "0px";
  remove = open(el, { dismiss: close });
  // Measured with its scale transform off, so the box is the real one.
  place(el, anchor, options);
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  if (anchor instanceof Element) anchor.setAttribute("aria-expanded", "true");
  return close;
}

/** Glass panel hung from an element or {x, y}. Returns { el, close }. */
export function popover(anchor, content, { align = "center", width, label, onClose } = {}) {
  const el = h("div", { class: "popover glass", role: "dialog", "aria-label": label, tabindex: "-1", style: width ? { width: `${width}px` } : {} }, content);
  const close = floating(el, anchor, { align }, onClose);
  el.focus({ preventScroll: true });
  return { el, close };
}

/**
 * Menu hung from an element or {x, y}.
 * items: { label, icon?, detail?, shortcut?, checked?, disabled?, danger?, onSelect } | { separator: true } | { heading: "Text" }
 * Returns { el, close }.
 */
export function menu(anchor, items, { align = "start", label = "Menu", minWidth } = {}) {
  const hasChecks = items.some((item) => item.checked !== undefined);
  const el = h("div", { class: "menu glass", role: "menu", "aria-label": label, tabindex: "-1", style: minWidth ? { minWidth: `${minWidth}px` } : {} });
  let close = () => {};
  for (const item of items) {
    if (item.separator) { el.append(h("div", { class: "menu-separator", role: "separator" })); continue; }
    if (item.heading) { el.append(h("div", { class: "menu-heading" }, item.heading)); continue; }
    el.append(h("button", {
      type: "button", class: ["menu-item", item.danger && "is-danger"], role: item.checked === undefined ? "menuitem" : "menuitemradio",
      "aria-checked": item.checked === undefined ? null : String(Boolean(item.checked)), disabled: item.disabled, tabindex: "-1",
      onclick: () => { close(); item.onSelect?.(); },
      onpointermove: (event) => { if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true }); },
      onpointerleave: () => el.focus({ preventScroll: true }),
    },
    hasChecks && h("span", { class: "menu-check" }, item.checked && icon("check", 12)),
    item.icon && icon(item.icon, 16),
    h("span", { class: "menu-text" }, h("span", { class: "menu-label" }, item.label), item.detail && h("span", { class: "menu-detail" }, item.detail)),
    item.shortcut && h("kbd", null, item.shortcut)));
  }
  el.addEventListener("keydown", (event) => {
    const rows = [...el.querySelectorAll(".menu-item:not([disabled])")];
    const at = rows.indexOf(document.activeElement);
    const go = { ArrowDown: at + 1, ArrowUp: at < 0 ? rows.length - 1 : at - 1, Home: 0, End: rows.length - 1 }[event.key];
    if (go !== undefined && rows.length) { event.preventDefault(); event.stopPropagation(); rows[(go + rows.length) % rows.length].focus(); }
    else if (event.key === "Tab") { event.preventDefault(); close(); }
    else if (event.key.length === 1 && /\S/.test(event.key) && !event.metaKey && !event.ctrlKey) {
      event.stopPropagation();
      const hit = rows.slice(at + 1).concat(rows).find((row) => row.querySelector(".menu-label").textContent.toLowerCase().startsWith(event.key.toLowerCase()));
      hit?.focus();
    }
  });
  close = floating(el, anchor, { align });
  el.focus({ preventScroll: true });
  return { el, close };
}

/**
 * Short message at the bottom. tone: "info" | "success" | "error". action: { label, onSelect }.
 * Errors stay longer. Returns a close function.
 */
export function toast(message, { tone = "info", action, duration } = {}) {
  const host = document.getElementById("toasts");
  if (!host) return () => {};
  const el = h("div", { class: ["toast", "glass", `toast-${tone}`], role: tone === "error" ? "alert" : "status" },
    tone !== "info" && icon(tone === "error" ? "warning" : "check-circle", 16), h("span", null, message),
    action && h("button", { type: "button", class: "toast-action", onclick: () => { close(); action.onSelect(); } }, action.label));
  let timer = 0;
  function close() {
    clearTimeout(timer);
    settle(el, false);
    el.classList.remove("is-open");
    setTimeout(() => el.remove(), 240);
  }
  while (host.children.length > 2) host.firstElementChild.remove();
  host.append(el);
  void el.offsetWidth;
  el.classList.add("is-open");
  settle(el, true);
  const wait = duration || (tone === "error" || action ? 7000 : 3600);
  const arm = () => { timer = setTimeout(close, wait); };
  el.addEventListener("pointerenter", () => clearTimeout(timer));
  el.addEventListener("pointerleave", arm);
  arm();
  return close;
}

/**
 * Ask before doing something. Resolves true or false.
 * With `phrase` the confirm button stays off until exactly that text is typed.
 * @param {{title, message?, detail?: string, content?: Node, confirmLabel?, cancelLabel?, danger?: boolean, phrase?: string}} o
 */
export function confirmDialog({ title, message, detail, content, confirmLabel = "Continue", cancelLabel = "Cancel", danger = false, phrase } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    const ok = button({ label: confirmLabel, variant: danger ? "danger" : "primary", disabled: Boolean(phrase), onClick: () => { answer = true; box.close(); } });
    const cancel = button({ label: cancelLabel, onClick: () => box.close() });
    const input = phrase && textField({
      label: `Type ${phrase} to confirm`,
      onInput: (value) => { ok.disabled = value !== phrase; },
      onEnter: (value) => { if (value === phrase) ok.click(); },
    });
    const box = sheet({
      title, width: 420, class: "dialog",
      content: [
        message && h("p", { class: "dialog-message" }, message),
        detail && h("p", { class: "dialog-detail" }, detail),
        content,
        phrase && h("div", { class: "dialog-phrase" }, h("p", null, "To confirm, type ", h("strong", null, phrase)), input),
      ],
      actions: [cancel, ok],
      onClose: () => resolve(answer),
    });
    // A dangerous dialog starts on the safe button.
    (input || (danger ? cancel : ok)).focus();
  });
}

/** Ask for one line of text. Resolves to the trimmed text, or null when cancelled. */
export function promptDialog({ title, message, value = "", placeholder = "", confirmLabel = "Save" } = {}) {
  return new Promise((resolve) => {
    let answer = null;
    const submit = () => { if (input.value.trim()) { answer = input.value.trim(); box.close(); } };
    const ok = button({ label: confirmLabel, variant: "primary", disabled: !value.trim(), onClick: submit });
    const input = textField({ value, placeholder, label: title, onInput: (text) => { ok.disabled = !text.trim(); }, onEnter: submit });
    const box = sheet({
      title, width: 420, class: "dialog",
      content: [message && h("p", { class: "dialog-message" }, message), input],
      actions: [button({ label: "Cancel", onClick: () => box.close() }), ok],
      onClose: () => resolve(answer),
    });
    input.focus();
    input.select();
  });
}

/** One-button message. */
export function alertDialog({ title, message, detail, content, confirmLabel = "Done" } = {}) {
  return new Promise((resolve) => {
    const ok = button({ label: confirmLabel, variant: "primary", onClick: () => box.close() });
    const box = sheet({
      title, width: 420, class: "dialog",
      content: [message && h("p", { class: "dialog-message" }, message), detail && h("p", { class: "dialog-detail" }, detail), content],
      actions: ok, onClose: resolve,
    });
    ok.focus();
  });
}

// ---------------------------------------------------------------------------
// tooltips: put data-tip="text" on anything, or call tooltip(el, text)
// ---------------------------------------------------------------------------

export function tooltip(el, text) {
  if (text) el.dataset.tip = text;
  else delete el.dataset.tip;
  return el;
}

let tipEl = null;
let tipTimer = 0;
let tipTarget = null;
let tipHiddenAt = 0;

function hideTip() {
  clearTimeout(tipTimer);
  if (tipEl && tipEl.classList.contains("is-open")) {
    tipEl.classList.remove("is-open");
    tipHiddenAt = performance.now();
  }
  tipTarget = null;
}

function showTip(target) {
  if (!target.isConnected || !target.dataset.tip) return;
  tipEl.textContent = target.dataset.tip;
  place(tipEl, target, { align: "center", gap: 8 });
  tipEl.classList.add("is-open");
}

export function initTooltips() {
  tipEl = h("div", { class: "tooltip", role: "tooltip" });
  document.body.append(tipEl);
  const enter = (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-tip]") : null;
    if (target === tipTarget) return;
    hideTip();
    if (!target) return;
    tipTarget = target;
    // Moving along a toolbar shows the next one at once.
    tipTimer = setTimeout(() => showTip(target), performance.now() - tipHiddenAt < 300 ? 60 : 650);
  };
  document.addEventListener("pointerover", enter);
  document.addEventListener("focusin", (event) => {
    let visible = false;
    try { visible = event.target.matches(":focus-visible"); } catch (_) { /* older WebKit */ }
    if (visible) enter(event);
  });
  for (const type of ["pointerdown", "keydown", "wheel", "focusout"]) document.addEventListener(type, hideTip, { capture: true, passive: true });
  window.addEventListener("blur", hideTip);
}

// ---------------------------------------------------------------------------
// floating action bar
// ---------------------------------------------------------------------------

/**
 * Glass bar near the bottom of the window. Put it in a view root, or let the
 * shell do it: the selection bar already uses this.
 * Methods: setOpen(bool), set({ title, detail, actions })
 */
export function floatingBar({ title = "", detail = "", actions, label = "Actions" } = {}) {
  const heading = h("strong", { class: "tabular" }, title);
  const note = h("span", null, detail);
  const buttons = h("div", { class: "floating-actions" }, actions);
  const el = h("div", { class: "floating-bar glass", role: "region", "aria-label": label }, h("div", { class: "floating-text" }, heading, note), buttons);
  el.set = (next) => {
    if (next.title !== undefined) heading.textContent = next.title;
    if (next.detail !== undefined) note.textContent = next.detail;
    if (next.actions !== undefined) fill(buttons, next.actions);
  };
  el.setOpen = (on) => {
    if (on !== el.classList.contains("is-open")) settle(el, on);
    el.classList.toggle("is-open", on);
    el.setAttribute("aria-hidden", String(!on));
    for (const node of el.querySelectorAll("button")) node.tabIndex = on ? 0 : -1;
  };
  el.setOpen(false);
  return el;
}

// ---------------------------------------------------------------------------
// virtual list
// ---------------------------------------------------------------------------

const UNDER_TOOLBAR = 60; // the toolbar floats over the top of a scrolling view

/**
 * Only the rows on screen exist. Scrolls with the nearest scrolling ancestor
 * (normally the view root), so it can sit below other content.
 *
 * @param {object} o
 * @param {any[]} o.items
 * @param {number|((item, index) => number)} o.rowHeight  px; may differ per item
 * @param {(item, index) => HTMLElement} o.render
 * @param {(item, index) => string|number} [o.key]        stable identity
 * @param {(el, item, index) => void} [o.patch]           cheap update for refresh(); without it rows are rebuilt
 * @param {(item, index) => void} [o.onActivate]          Enter on a focused row
 * @param {(item, index) => void} [o.onToggle]            Space on a focused row
 * @param {string} [o.label]
 * @param {(item) => boolean} [o.focusable]               false for section headings
 * @param {"list"|"rowgroup"|"tree"} [o.role]  "rowgroup" goes in a table, below one header
 *   row. In a "tree" the view sets each row's level, position and state.
 * @returns {{el, setItems(items), refresh(), scrollToIndex(i), destroy()}}
 */
export function virtualList({ items = [], rowHeight = 44, render, key = (_, i) => i, patch, onActivate, onToggle, label, focusable = () => true, overscan = 8, role = "list" }) {
  const el = h("div", { class: "vlist", role, "aria-label": label });
  const rowRole = { list: "listitem", rowgroup: "row", tree: "treeitem" }[role];
  let data = items;
  let offsets = [0];
  let rows = new Map(); // key -> { node, item, index, controls }
  let scroller = null;
  let frame = 0;
  let active = -1;
  let observer = null;

  const measure = () => {
    const get = typeof rowHeight === "function" ? rowHeight : () => rowHeight;
    offsets = new Array(data.length + 1);
    offsets[0] = 0;
    for (let i = 0; i < data.length; i += 1) offsets[i + 1] = offsets[i] + get(data[i], i);
    el.style.height = `${offsets[data.length]}px`;
  };
  const indexAt = (y) => {
    let low = 0;
    let high = data.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (offsets[mid + 1] <= y) low = mid + 1;
      else high = mid;
    }
    return Math.min(low, Math.max(0, data.length - 1));
  };
  const findScroller = () => {
    let node = el.parentElement;
    while (node && node !== document.body) {
      const { overflowY } = getComputedStyle(node);
      if (overflowY === "auto" || overflowY === "scroll") return node;
      node = node.parentElement;
    }
    return document.scrollingElement;
  };
  function attach() {
    if (scroller || !el.isConnected) return Boolean(scroller);
    scroller = findScroller();
    scroller.addEventListener("scroll", schedule, { passive: true });
    if (window.ResizeObserver) {
      observer = new ResizeObserver(schedule);
      observer.observe(scroller);
      if (el.parentElement !== scroller) observer.observe(el.parentElement);
    }
    return true;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; layout(false); });
  }
  function position(node, index) {
    node.style.transform = `translateY(${offsets[index]}px)`;
    node.style.height = `${offsets[index + 1] - offsets[index]}px`;
    node.dataset.index = String(index);
    if (role === "rowgroup") node.setAttribute("aria-rowindex", String(index + 2));
    else if (role === "list") {
      node.setAttribute("aria-setsize", String(data.length));
      node.setAttribute("aria-posinset", String(index + 1));
    }
  }
  /** One row takes the Tab key, with its own controls. The arrow keys reach the others. */
  function syncTabStops() {
    const drawn = [...rows.values()];
    let stop = drawn.find((entry) => entry.index === active);
    if (!stop && scroller) {
      // The last used row has scrolled away: take the first one on screen.
      const top = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top;
      const able = drawn.filter((entry) => focusable(entry.item));
      stop = able.find((entry) => offsets[entry.index] >= (top > 0 ? top + UNDER_TOOLBAR : 0)) || able[0];
    }
    for (const entry of drawn) {
      entry.node.tabIndex = entry === stop ? 0 : -1;
      for (const control of entry.controls) control.tabIndex = entry === stop ? 0 : -1;
    }
  }
  function make(item, index) {
    const node = render(item, index);
    node.classList.add("vrow");
    if (!node.hasAttribute("role")) node.setAttribute("role", rowRole);
    return node;
  }
  const controlsOf = (node) => [...node.querySelectorAll("button, input")].filter((control) => control.getAttribute("tabindex") !== "-1");
  function layout(force) {
    if (!attach() || !scroller.clientHeight || !el.offsetParent) return;
    const top = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const from = data.length ? Math.max(0, indexAt(Math.max(0, top)) - overscan) : 0;
    const to = data.length ? Math.min(data.length - 1, indexAt(Math.max(0, top + scroller.clientHeight)) + overscan) : -1;
    const next = new Map();
    const focused = rows.size && el.contains(document.activeElement) ? document.activeElement.closest(".vrow") : null;
    let refocus = null;
    const wanted = new Set();
    for (let i = from; i <= to; i += 1) wanted.add(key(data[i], i));
    for (const [id, entry] of rows) if (!wanted.has(id)) { entry.node.remove(); rows.delete(id); }
    let previous = null; // DOM order follows list order, for Tab and screen readers
    for (let i = from; i <= to; i += 1) {
      const id = key(data[i], i);
      let entry = rows.get(id);
      if (entry) {
        if (force || entry.item !== data[i]) {
          if (patch) patch(entry.node, data[i], i);
          else {
            const fresh = make(data[i], i);
            if (focused === entry.node) refocus = { fresh, path: controlIndex(entry.node) };
            entry.node.replaceWith(fresh);
            entry.node = fresh;
            entry.controls = controlsOf(fresh);
          }
          entry.item = data[i];
        }
      } else {
        const node = make(data[i], i);
        entry = { node, item: data[i], controls: controlsOf(node) };
      }
      if (entry.node.parentNode !== el || entry.node.previousSibling !== previous) {
        el.insertBefore(entry.node, previous ? previous.nextSibling : el.firstChild);
      }
      previous = entry.node;
      entry.index = i;
      position(entry.node, i);
      next.set(id, entry);
    }
    rows = next;
    syncTabStops();
    if (refocus) {
      const target = refocus.path < 0 ? refocus.fresh : refocus.fresh.querySelectorAll("button, input")[refocus.path] || refocus.fresh;
      target.focus({ preventScroll: true });
    }
  }
  const controlIndex = (node) => [...node.querySelectorAll("button, input")].indexOf(document.activeElement);

  function scrollToIndex(index) {
    if (!attach() || !data[index]) return;
    const base = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const top = base + offsets[index] - UNDER_TOOLBAR;
    const bottom = base + offsets[index + 1] + 16;
    if (scroller.scrollTop > top) scroller.scrollTop = top;
    else if (scroller.scrollTop + scroller.clientHeight < bottom) scroller.scrollTop = bottom - scroller.clientHeight;
    layout(false);
  }
  el.addEventListener("focusin", (event) => {
    const row = event.target.closest(".vrow");
    if (!row || active === Number(row.dataset.index)) return;
    active = Number(row.dataset.index);
    syncTabStops();
  });
  el.addEventListener("keydown", (event) => {
    const row = event.target.closest(".vrow");
    if (!row) return;
    const index = Number(row.dataset.index);
    const onRow = event.target === row;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      let next = index + step;
      while (data[next] && !focusable(data[next])) next += step;
      event.preventDefault();
      event.stopPropagation();
      if (!data[next]) return;
      active = next;
      scrollToIndex(next);
      el.querySelector(`.vrow[data-index="${next}"]`)?.focus({ preventScroll: true });
    } else if (onRow && event.key === "Enter" && onActivate) { event.preventDefault(); onActivate(data[index], index); }
    else if (onRow && event.key === " " && onToggle) { event.preventDefault(); onToggle(data[index], index); }
  });

  measure();
  requestAnimationFrame(() => layout(false));
  setTimeout(() => layout(false), 100); // a window that is not drawing gets no frame
  return {
    el,
    setItems(next) { data = next; if (active >= data.length) active = -1; measure(); layout(true); },
    /** Redraw visible rows, for example after the selection changed. */
    refresh() { layout(true); },
    scrollToIndex,
    destroy() {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      scroller?.removeEventListener("scroll", schedule);
      el.remove();
      rows.clear();
    },
  };
}

export const ui = {
  h, fill, button, segmented, searchField, checkbox, checkState, toggle, select, textField, tierBadge, chip, pageHeader, sectionHeader,
  card, listRow, pathText, list, tableHeader, emptyState, errorState, progressBar, progressState, spinner, notice, disclosure,
  capacityBar, legend, sheet, popover, menu, toast, confirmDialog, promptDialog, alertDialog, tooltip, floatingBar, virtualList,
  closeTop, hasOverlay, hasModal,
};
