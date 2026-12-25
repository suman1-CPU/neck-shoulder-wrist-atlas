// timing.js: how much work each picture may be, and what to do about it on slower machines.
import { clamp } from './util.js';

// Steps from best to lightest. Everything stays switched on at every step: only the working size, the shadow size and the
// length of the triangle lists go down. A finished or saved picture sees the same number of lamps on all of them, see _count in index.js.
//   move/still: most pixels worked on, in millions, while moving and for the finished picture. The finished picture grows with
//               the step but does not shrink with it, only when a picture at rest takes too long.
//   allow:      how many working pixels a lighter triangle list may stray while moving, 0 for full lists only
//   versions:   1 = lists that stray 0.12 mm at most, 2 = also those that stray 0.35 mm (never discs, roots, nerves or cord)
//   most:       triangles aimed for while moving
//   rich:       0 leaves out surface detail that cannot be made out while the model turns
export const LADDER = [
  { name: 'full', move: 8.4, still: 8.4, shadow: 2048, stillShadow: 3072, lights: 2, detail: {}, rich: 1 },
  { name: 'high', move: 3.6, still: 8.4, shadow: 2048, stillShadow: 2048, lights: 2, detail: { allow: 0.5, versions: 1, most: 1.5e6 }, rich: 1 },
  { name: 'medium', move: 2.1, still: 5.0, shadow: 1536, stillShadow: 2048, lights: 2, detail: { allow: 0.7, versions: 1, most: 9e5 }, rich: 1 },
  { name: 'modest', move: 1.2, still: 3.0, shadow: 1024, stillShadow: 1536, lights: 2, detail: { allow: 0.9, versions: 1, most: 6e5 }, rich: 0 },
  { name: 'light', move: 0.7, still: 2.1, shadow: 1024, stillShadow: 1024, lights: 1, detail: { allow: 1.1, versions: 1, most: 5e5 }, rich: 0 },
  { name: 'lightest', move: 0.4, still: 2.1, shadow: 768, stillShadow: 1024, lights: 1, detail: { allow: 1.3, versions: 2, most: 3e5 }, rich: 0 }
];

// The most memory the picture buffers may take, in MB. Built-in graphics share the computer's own memory, and a phone closes a
// page that takes too much. Only chips known to be strong get more. The name is all a browser tells us.
export function memoryFor(name, phone, software) {
  if (software) return 160; if (phone) return 200;
  if (/Apple M\d+ (Pro|Max|Ultra)|RTX|GTX 1[06]\d\d|Radeon (RX|Pro) \d{4}|Arc.*[AB]\d{3}/i.test(name)) return 750;
  return /Apple/i.test(name) ? 450 : 250;
}
// What the buffers take: a fixed share, the shadow map, and so many bytes for every pixel of the finished picture.
const FIXED = 78, PER_PIXEL = 88;
export const pixelsFor = (mb, shadow) => Math.max(4e5, (mb - FIXED - shadow * shadow * 10 / 1048576) * 1048576 / PER_PIXEL);

const middle = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
// How long a picture of another size would take: a third of the work does not depend on the number of pixels.
const guess = (ms, from, to) => ms * (0.33 + 0.67 * to / from);

// Picks the step from the time pictures really take on the graphics chip. It starts modestly. Going up needs proof that the
// next step fits with room to spare; going down happens within a few pictures, and that step is then left alone for a minute.
export class Governor {
  constructor() { this.level = 3; this.mode = 'auto'; this.took = []; this.gaps = []; this.ceiling = 0; this.until = 0; this.trial = 0; }
  set(mode, start) { this.mode = mode; this.took.length = 0; this.ceiling = this.trial = 0; this.level = mode === 'high' ? 0 : mode === 'low' ? 4 : start; }
  rest() { this.took.length = this.gaps.length = 0; }
  size(level, pixels) { return Math.min(LADDER[level].move, pixels); }
  _down(to) { this.ceiling = this.level + 1; this.until = performance.now() + 60000; this.level = to; this.trial = 0; this.rest(); return true; }

  // One picture while moving: ms on the chip, pixels on screen in millions, ms since the picture before. True when the step has changed.
  moving(ms, pixels, gap = 0) {
    const t = this.took, g = this.gaps; if (gap > 0 && gap < 250) { g.push(gap); if (g.length > 12) g.shift(); } t.push(ms); if (t.length > 24) t.shift(); if (this.mode !== 'auto' || t.length < 6) return false; const size = k => this.size(k, pixels), last = LADDER.length - 1; if (performance.now() > this.until) this.ceiling = 0; const quick = middle(t.slice(-6)); if (this.trial) this.trial--;
    if (this.trial && quick > 18) return this._down(this.level + 1); // the step up does not hold
    if (quick > 30 && this.level < last) { let k = this.level + 1; while (k < last && guess(quick, size(this.level), size(k)) > 24) k++; return this._down(k); }
    if (g.length === 12 && middle(g) > 30 && quick > 13 && this.level < last) return this._down(this.level + 1); // the clock on the wall counts too: fewer than 30 pictures a second reach the screen, and the chip is busy
    // chips slow themselves down when they have little to do, so the guess is on the high side: one step at a time, on trial
    if (t.length === 24 && this.level > this.ceiling && guess(middle(t), size(this.level), size(this.level - 1)) < 15) { this.level--; this.trial = 60; t.length = 0; return true; }
    return false;
  }
  // One full picture drawn at rest took so long: the step may go straight to the best one that surely fits.
  resting(ms, done, pixels) { if (this.mode !== 'auto') return false; if (performance.now() > this.until) this.ceiling = 0; let k = this.ceiling; while (k < this.level && guess(ms, done, this.size(k, pixels)) > 13) k++; if (k >= this.level) return false; this.level = k; this.trial = 60; this.took.length = 0; return true; }
  get now() { return LADDER[clamp(this.level, 0, LADDER.length - 1)]; }
}
