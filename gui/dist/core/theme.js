import { call } from "./ipc.js";
import { store } from "./store.js";

const KEY = "cachereaper.theme";
const CHOICES = ["system", "light", "dark"];
const media = window.matchMedia("(prefers-color-scheme: dark)");
let choice = "system";
let fadeTimer = 0;

/** The single answer to "is the app dark right now". The map canvas uses it too. */
export function isDark() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function resolve(value) {
  return value === "dark" || (value === "system" && media.matches);
}

function apply(value, animate) {
  choice = CHOICES.includes(value) ? value : "system";
  const root = document.documentElement;
  const dark = resolve(choice);
  if (dark !== isDark() && animate) {
    root.classList.add("theme-fade");
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove("theme-fade"), 320);
  }
  root.setAttribute("data-theme", dark ? "dark" : "light");
  try { localStorage.setItem(KEY, choice); } catch (_) { /* the saved config still has it */ }
  store.set({ theme: choice, dark }, "theme");
}

/** Called once at boot with the saved config. */
export function initTheme(config) {
  apply(config?.theme || "system", false);
  const follow = () => { if (choice === "system") apply("system", true); };
  if (media.addEventListener) media.addEventListener("change", follow);
  else media.addListener(follow);
}

/** Change and save the theme: "system" | "light" | "dark". */
export async function setTheme(value) {
  const before = choice;
  apply(value, true);
  try {
    const config = await call("set_theme", { theme: choice });
    if (config && typeof config === "object") store.set({ config }, "config");
  } catch (error) {
    apply(before, true);
    throw error;
  }
}

/** Resolved value of a CSS custom property, for canvas drawing. */
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export const theme = { isDark, set: setTheme, get: () => choice, cssVar };
