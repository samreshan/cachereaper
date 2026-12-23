// The full logo and the reaper inside the app. Every pet in the app comes from
// here, so ui.fill() and closing overlays can stop the ones they take away.
import { createReaper, watchPointer } from "./reaper.js";

const living = new Set();

/** A pet that stops by itself when ui.js removes what holds it. Options as createReaper(). */
export function pet(options) {
  const made = createReaper(options);
  const { destroy } = made;
  made.destroy = () => { living.delete(made); destroy(); };
  living.add(made);
  return made;
}

/** Stop every pet inside `root`. For content that is about to leave the page. */
export function releasePets(root) {
  for (const each of Array.from(living)) if (root.contains(each.el)) each.destroy();
}

/** Asleep, and awake while the pointer or the keyboard is on `wake`. */
export function restingPet({ size = 64, wake = null } = {}) {
  const made = pet({ size, mood: "sleep" });
  if (wake) {
    const rouse = () => made.setMood("idle");
    const doze = () => made.setMood("sleep");
    wake.addEventListener("pointerenter", rouse);
    wake.addEventListener("pointerleave", doze);
    wake.addEventListener("focusin", rouse);
    wake.addEventListener("focusout", doze);
  }
  return made;
}

function lettering(name, src) {
  const img = document.createElement("img");
  img.className = `logo-art ${name}`;
  img.setAttribute("src", src);
  img.setAttribute("alt", "");
  img.setAttribute("draggable", "false");
  return img;
}

/**
 * The original lockup. The lettering is the artwork itself; css/brand.css cuts
 * the drawn reaper out of it and the live one stands in the same place. Both
 * themes are loaded and CSS shows one, so switching never flashes.
 * @param {{size?: number, label?: string|null, watch?: number}} o
 *   size is the reaper's width; the lockup is 900 / 195 times as wide. Multiples
 *   of 32 keep his pixels even. watch: how near the pointer has to be, in px.
 * Returns { el, pet }.
 */
export function logo({ size = 32, label = null, watch = 240 } = {}) {
  const el = document.createElement("span");
  el.className = "logo";
  if (label) { el.setAttribute("role", "img"); el.setAttribute("aria-label", label); }
  else el.setAttribute("aria-hidden", "true");
  el.style.setProperty("--logo-pet", `${size}px`);
  const reaper = pet({ size });
  el.append(lettering("logo-light", "assets/logo.png"), lettering("logo-dark", "assets/logo-dark.png"), reaper.el);
  watchPointer(reaper, { radius: watch });
  return { el, pet: reaper };
}
