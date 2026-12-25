// pane.js: one of the three slices on the screen. It knows where a finger or the mouse is on the body, and what moving it does.
import { write } from './ink.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Pane {
  /** `panel` is the shared state: point (cm in the box), region, scanner, window, and what to call when something moves. */
  constructor(panel, plane) {
    this.panel = panel; this.plane = plane; this.zoom = 1; this.pan = [0, 0]; this.fingers = new Map(); this.wheel = 0;
    const node = this.node = document.createElement('figure'), canvas = this.canvas = document.createElement('canvas'), bar = this.bar = document.createElement('input'); node.className = 'mri-pane'; canvas.setAttribute('role', 'img');
    Object.assign(bar, { type: 'range', min: 0, max: 1, step: 1 }); node.append(canvas, bar); this.ctx = canvas.getContext('2d', { alpha: false });
    const on = (type, fn, options) => canvas.addEventListener(type, fn, options);
    on('wheel', (e) => this.scroll(e), { passive: false }); on('contextmenu', (e) => e.preventDefault()); on('dblclick', () => panel.reset());
    on('pointerdown', (e) => this.down(e)); on('pointermove', (e) => this.drag(e)); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) on(t, (e) => this.up(e));
    bar.addEventListener('input', () => panel.step(plane, +bar.value / 10 - this.deep())); bar.addEventListener('keydown', (e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) e.stopPropagation(); });
  }
  get shape() { return this.panel.region.planes[this.plane]; }
  /** How far along its own direction the slice lies, in cm from the first slice. */
  deep() { return dot(this.shape.n, this.panel.point) - this.shape.from; }

  size(dpr) { const r = this.node.getBoundingClientRect(), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); this.s = dpr; this.edge = this.bar.offsetWidth + 2; if (!w || !h || (this.canvas.width === w && this.canvas.height === h)) return false; this.canvas.width = w; this.canvas.height = h; return true; }
  /** Canvas points per cm, and the share of the picture that fits in. */
  fit(w = this.canvas.width, h = this.canvas.height, zoom = this.zoom) { const p = this.shape, k = Math.min(w / p.w, h / p.h) * p.fill * zoom; return { k, scale: [w / (k * p.w), h / (k * p.h)] }; }
  /** From a place on the canvas to a place in the slice, as shares of the picture from its middle; and back. */
  share(x, y) { const { width: w, height: h } = this.canvas, { scale } = this.fit(); return [(x / w - 0.5) * scale[0] + this.pan[0], (0.5 - y / h) * scale[1] + this.pan[1]]; }
  /** Where a point of the body shows, in canvas points. */
  place(point, w = this.canvas.width, h = this.canvas.height, zoom = this.zoom, pan = this.pan) { const p = this.shape, { scale } = this.fit(w, h, zoom), d = point.map((v, i) => v - p.mid[i]); return [((dot(d, p.u) / p.w - pan[0]) / scale[0] + 0.5) * w, (0.5 - (dot(d, p.v) / p.h - pan[1]) / scale[1]) * h]; }

  keep() { // no wider than the picture, and never so far aside that the crossing is out of sight
    const { scale } = this.fit(), p = this.shape, d = this.panel.point.map((v, i) => v - p.mid[i]), c = [dot(d, p.u) / p.w, dot(d, p.v) / p.h];
    for (const a of [0, 1]) { const room = Math.max(0, 0.5 - scale[a] / 2); if (!this.fingers.size) this.pan[a] = clamp(this.pan[a], c[a] - scale[a] * 0.44, c[a] + scale[a] * 0.44); this.pan[a] = clamp(this.pan[a], -room, room); }
  }
  zoomTo(zoom, x, y) { const at = this.share(x, y); this.zoom = clamp(zoom, 1, 8); const now = this.share(x, y); this.pan = this.pan.map((v, a) => v + at[a] - now[a]); this.panel.change('show'); }

  scroll(e) {
    e.preventDefault(); if (!this.panel.region) return; const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 200 : 1), [x, y] = this.at(e);
    if (e.ctrlKey || e.metaKey) return this.zoomTo(this.zoom * Math.exp(-clamp(px, -60, 60) * 0.009), x, y);
    this.wheel += px; const step = 26, n = Math.trunc(this.wheel / step); if (!n) return; this.wheel -= n * step; this.panel.step(this.plane, clamp(n, -6, 6) * 0.1);
  }
  at(e) { const r = this.canvas.getBoundingClientRect(); return [(e.clientX - r.left) * this.canvas.width / r.width, (e.clientY - r.top) * this.canvas.height / r.height]; }
  down(e) {
    if (!this.panel.region) return; e.preventDefault(); this.canvas.setPointerCapture?.(e.pointerId); this.fingers.set(e.pointerId, this.at(e)); const { window: win } = this.panel;
    if (this.fingers.size === 2) { const [a, b] = [...this.fingers.values()]; this.mode = 'two'; this.start = { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], far: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: this.zoom, win: [...win] }; return; }
    this.mode = e.button === 2 || e.ctrlKey ? 'contrast' : e.button === 1 || (e.shiftKey && this.zoom > 1) ? 'pan' : 'point'; this.start = { mid: this.at(e), pan: [...this.pan], win: [...win] }; if (this.mode === 'point') this.aim(e);
  }
  drag(e) {
    if (!this.fingers.has(e.pointerId)) return; this.fingers.set(e.pointerId, this.at(e)); const { start } = this, [x, y] = this.at(e);
    if (this.mode === 'point') return this.aim(e);
    if (this.mode === 'pan') { const { scale } = this.fit(); this.pan = [start.pan[0] - (x - start.mid[0]) / this.canvas.width * scale[0], start.pan[1] + (y - start.mid[1]) / this.canvas.height * scale[1]]; return this.panel.change('show'); }
    if (this.mode === 'contrast') return this.contrast((x - start.mid[0]) / this.s, (y - start.mid[1]) / this.s);
    if (this.fingers.size < 2) return; const [a, b] = [...this.fingers.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ratio = Math.hypot(a[0] - b[0], a[1] - b[1]) / start.far, moved = [(mid[0] - start.mid[0]) / this.s, (mid[1] - start.mid[1]) / this.s];
    if (this.mode === 'two') { if (Math.abs(Math.log(ratio)) > 0.12) this.mode = 'pinch'; else if (Math.hypot(...moved) > 14) this.mode = 'both'; else return; }
    if (this.mode === 'pinch') { this.zoomTo(start.zoom * ratio, ...mid); const { scale } = this.fit(); this.pan = [this.pan[0] - (mid[0] - (this.last?.[0] ?? mid[0])) / this.canvas.width * scale[0], this.pan[1] + (mid[1] - (this.last?.[1] ?? mid[1])) / this.canvas.height * scale[1]]; this.last = mid; } else this.contrast(...moved);
  }
  up(e) { if (!this.fingers.delete(e.pointerId)) return; this.last = null; if (this.fingers.size) this.mode = 'rest'; else { this.mode = null; this.panel.change('show'); } }
  /** Sideways changes the contrast, up and down the brightness, as on a reading station. */
  contrast(dx, dy) { const [b, w] = this.start.win, wide = clamp((w - b) * Math.exp(dx * 0.006), 0.08, 3), level = clamp((w + b) / 2 + dy * 0.0025, -0.2, 1.4); this.panel.window = [level - wide / 2, level + wide / 2]; this.panel.change('show'); }
  aim(e) { const p = this.shape, [a, b] = this.share(...this.at(e)), here = this.panel.point, deep = dot(here.map((v, i) => v - p.mid[i]), p.n); this.panel.go(p.mid.map((v, i) => v + p.u[i] * a * p.w + p.v[i] * b * p.h + p.n[i] * deep)); }

  /** Draws the slice and its writing into any canvas. */
  paint(ctx, x, y, w, h, s, { zoom = this.zoom, pan = this.pan, cross = true, edge = 8 } = {}) {
    const { panel, shape: p } = this, { region, scanner } = panel, { k } = this.fit(w, h, zoom); scanner.draw(this.plane, ctx, x, y, w, h, { zoom: zoom * p.fill, pan, black: panel.window[0], white: panel.window[1] });
    const lines = Object.entries(region.planes).filter(([name]) => name !== this.plane).map(([, q]) => { const d = [p.n[1] * q.n[2] - p.n[2] * q.n[1], p.n[2] * q.n[0] - p.n[0] * q.n[2], p.n[0] * q.n[1] - p.n[1] * q.n[0]], a = dot(d, p.u), b = -dot(d, p.v), l = Math.hypot(a, b) || 1; return [a / l, b / l]; });
    write(ctx, { x, y, w, h, s, scale: k, plane: this.plane, u: p.page.u, v: p.page.v, kind: panel.kind, amount: panel.amount(), level: panel.level(this.plane), edge, cross: cross ? { at: this.place(panel.point, w, h, zoom, pan), lines } : null });
  }
  draw() { this.keep(); this.paint(this.ctx, 0, 0, this.canvas.width, this.canvas.height, this.s, { edge: this.edge }); const p = this.shape, deep = Math.round(this.deep() * 10); this.bar.max = Math.round((p.to - p.from) * 10); if (+this.bar.value !== deep) this.bar.value = deep; const say = this.panel.level(this.plane) || `${deep} mm`; if (this.said !== say) { this.said = say; this.bar.setAttribute('aria-valuetext', say); } }
}
