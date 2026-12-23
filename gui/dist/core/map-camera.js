// The maths of zooming. Pure.
//
// A zoom joins two pictures: the outer map, and the inner map that fills the
// rectangle `r` of the outer one. `p` runs from 0 (outer) to 1 (inner).

/** What part of the outer picture is on screen at `p`. Zooms at an even rate towards one fixed point. */
export function viewport(p, r, width, height) {
  const axis = (start, size, full) => {
    const seen = full * (size / full) ** p;
    const fixed = full - size < 0.01 ? 0 : start / (full - size);
    return [fixed * (full - seen), seen];
  };
  const [x, w] = axis(r.x, Math.max(1, r.w), width);
  const [y, h] = axis(r.y, Math.max(1, r.h), height);
  return { x, y, w, h };
}

/** Where a rectangle of the outer picture lands on screen. */
export function project(rect, view, width, height) {
  const sx = width / view.w;
  const sy = height / view.h;
  return { x: (rect.x - view.x) * sx, y: (rect.y - view.y) * sy, w: rect.w * sx, h: rect.h * sy };
}

/** How solid the inner picture is at `p`. Early and quick, so two sets of names never linger together. */
export function reveal(p) {
  const t = Math.max(0, Math.min(1, (p - 0.04) / 0.34));
  return t * t * (3 - 2 * t);
}

export const mixRect = (a, b, p) => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, w: a.w + (b.w - a.w) * p, h: a.h + (b.h - a.h) * p });

/** Critically damped spring. Retarget it at any time: position and speed carry over. */
export class Spring {
  constructor(value, target, response = 0.36) {
    this.value = value;
    this.target = target;
    this.velocity = 0;
    this.omega = (2 * Math.PI) / response;
  }
  /** Advance by `dt` seconds. Returns true once settled. */
  step(dt) {
    const a = this.value - this.target;
    const b = this.velocity + this.omega * a;
    const decay = Math.exp(-this.omega * dt);
    this.value = this.target + (a + b * dt) * decay;
    this.velocity = (b - this.omega * (a + b * dt)) * decay;
    if (Math.abs(this.value - this.target) > 0.0008 || Math.abs(this.velocity) > 0.02) return false;
    this.value = this.target;
    this.velocity = 0;
    return true;
  }
}
