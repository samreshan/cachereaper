// Shared right-click menu for anything with a path.
import { changeConfig } from "./config.js";
import { baseName } from "./format.js";
import { call, errorText } from "./ipc.js";
import { ruleTitle } from "./groups.js";
import { rescan } from "./scan.js";
import { store } from "./store.js";
import { referenceRootFor } from "../profiles.js";
import { confirmDialog, menu, toast } from "./ui.js";

export const FILE_MANAGER = () => (store.state.platform === "windows" ? "File Explorer" : store.state.platform === "macos" ? "Finder" : "Files");

/** Show a path in Finder. The backend refuses paths outside what was scanned. */
export async function reveal(path) {
  try {
    await call("reveal", { path });
  } catch (error) {
    toast(`Could not show this in ${FILE_MANAGER()}: ${errorText(error)}`, { tone: "error" });
  }
}

export async function copyText(text, done = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
    return true;
  } catch (_) {
    toast("Could not copy.", { tone: "error" });
    return false;
  }
}

async function changeAndRescan(options, command, args) {
  if (!(await confirmDialog(options))) return;
  try {
    await changeConfig(command, args);
  } catch (error) {
    toast(`Could not save that: ${errorText(error)}`, { tone: "error" });
    return;
  }
  if (store.state.payload) rescan();
}

export const excludePath = (path, profileId = null) => changeAndRescan({
  title: `Exclude “${baseName(path)}”?`,
  message: `${profileId ? "This profile" : "CacheReaper"} will skip this folder from now on. You can undo this in Settings.`,
  detail: path,
  confirmLabel: "Exclude and rescan",
}, "exclusion_add_path", { path, profileId });

export const excludeRule = (ruleId, profileId = null, label = "") => changeAndRescan({
  title: `Stop suggesting ${ruleTitle(ruleId, label)}?`,
  message: `${profileId ? "This profile" : "CacheReaper"} will no longer list these. You can undo this in Settings.`,
  confirmLabel: "Stop suggesting",
}, "exclusion_add_rule", { ruleId, profileId });

export const addReference = (path) => changeAndRescan({
  title: `Protect “${baseName(path)}”?`,
  message: "Files here stay visible when comparing duplicates, but CacheReaper will never remove or move them.",
  detail: path,
  confirmLabel: "Protect and rescan",
}, "reference_add", { path });

export const removeReference = (path) => changeAndRescan({
  title: "Remove protection?",
  message: "CacheReaper will be able to suggest cleaning inside this folder again.",
  detail: path,
  confirmLabel: "Remove protection",
}, "reference_remove", { path });

/**
 * Menu items for a path, to use alone or mixed with a view's own items.
 * @param {{path: string, ruleId?: string|null, label?: string, isFolder?: boolean}} target
 */
export function pathMenuItems({ path, ruleId = null, label = "", isFolder = true }) {
  const profileId = store.state.scope.profileId;
  const roots = store.state.config?.reference_roots || [];
  const reference = referenceRootFor(path, roots);
  const exact = roots.includes(path);
  const items = [
    { label: `Show in ${FILE_MANAGER()}`, icon: "reveal", onSelect: () => reveal(path) },
    { label: "Copy path", icon: "copy", onSelect: () => copyText(path, "Path copied") },
  ];
  if (isFolder) {
    items.push({ separator: true }, { label: "Exclude this folder", icon: "eye-off", onSelect: () => excludePath(path) });
    if (profileId) items.push({ label: "Exclude from this profile", onSelect: () => excludePath(path, profileId) });
  }
  if (ruleId) {
    items.push({ separator: !isFolder }, { label: "Stop suggesting this type", icon: "minus-circle", onSelect: () => excludeRule(ruleId, null, label) });
    if (profileId) items.push({ label: "Stop suggesting this type in this profile", onSelect: () => excludeRule(ruleId, profileId, label) });
  }
  if (isFolder && exact) items.push({ separator: true }, { label: "Remove protection", icon: "lock", onSelect: () => removeReference(path) });
  else if (isFolder && !reference) items.push({ separator: true }, { label: "Protect as reference folder", icon: "lock", onSelect: () => addReference(path) });
  return items.filter((item) => item.label || item.separator);
}

/** Open the menu at the pointer (contextmenu event) or under an element. */
export function contextMenu(eventOrElement, target, extra = []) {
  if (eventOrElement.preventDefault) eventOrElement.preventDefault();
  const items = [...extra, ...(extra.length ? [{ separator: true }] : []), ...pathMenuItems(target)];
  const isEvent = typeof eventOrElement.clientX === "number";
  // The keyboard's menu key reports 0,0; hang the menu off the row instead.
  const anchor = isEvent && (eventOrElement.clientX || eventOrElement.clientY)
    ? { x: eventOrElement.clientX, y: eventOrElement.clientY }
    : eventOrElement.currentTarget || eventOrElement.target || eventOrElement;
  return menu(anchor, items, { label: "Item actions", align: anchor instanceof Element ? "end" : "start" });
}
