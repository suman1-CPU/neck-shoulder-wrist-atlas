// lighter.js: has one or two lighter triangle lists made for every part, in the background, the largest parts first. A slow
// machine draws those while the model turns, and the full lists as soon as it stands still.
const wait = globalThis.requestIdleCallback ?? (f => setTimeout(f, 60));
// How far the lighter versions may stray, in cm, asked a little tighter than meant: 99 of 100 points then stay within 0.12 and
// 0.35 mm, in the normal and in the affected shape. The second is for the weakest machines, and is never even made for the
// tissues a doctor reads most closely.
const ERRORS = [0.0105, 0.034], CLOSE = new Set(['disc', 'nerve', 'cord', 'dura']);

export class Lighter {
  // free(): whether the graphics chip may be handed something now. idle(): whether nothing is moving.
  constructor({ free, idle }) { this.free = free; this.idle = idle; this.todo = []; this.jobs = new Map(); this.out = []; this.key = 0; this.worker = null; this.here = false; this.timer = 0; this.made = 0; }

  want(p) { this.todo.push(p); this._later(400); }
  get busy() { return !!(this.todo.length || this.jobs.size || this.out.length); }
  _later(ms) { if (!this.timer && !this.dead) this.timer = setTimeout(() => { this.timer = 0; this._step(); }, ms); }

  _step() {
    if (this.dead) return; if (!this.free()) return this._later(300); this._hand();
    this.todo = this.todo.filter(p => !p.gone && !p.levels); if (this.todo.length) { this.todo.sort((a, b) => b.iCount - a.iCount); if (this.here) return this._own(); this._start(); while (this.worker && this.jobs.size < 2 && this.todo.length) this._send(this.todo.shift()); }
    if (this.jobs.size) this._later(500); else if (this.worker) { this.worker.terminate(); this.worker = null; } // its memory goes back when there is nothing left to do
  }

  _start() {
    if (this.worker) return;
    const fail = () => { this.here = true; this.worker?.terminate(); this.worker = null; this.todo.push(...this.jobs.values()); this.jobs.clear(); this._later(100); }; // no worker allowed here: do it in the page, bit by bit
    try { this.worker = new Worker(new URL('./levels.worker.js', import.meta.url), { type: 'module' }); } catch { return fail(); } this.worker.onerror = fail;
    this.worker.onmessage = ({ data }) => { const p = this.jobs.get(data.key); this.jobs.delete(data.key); if (p) this.out.push([p, data.levels]); if (this.todo.length && this.free()) this._send(this.todo.shift()); if (!this.jobs.size) { clearTimeout(this.timer); this.timer = 0; this._step(); } };
  }
  _job(p) { const n = p.vCount, plain = a => (a && a.array instanceof Float32Array && !a.isInterleavedBufferAttribute && a.itemSize === 3 ? a.array.slice(0, n * 3) : null), at = p.geometry.attributes; return { P: p.P.slice(0, n * 3), F: p.F.slice(), N: plain(at.normal), B: plain(at.aFibre), D: p.D ? p.D.slice(0, n * 3) : null, n, errors: CLOSE.has(p.tissue) ? ERRORS.slice(0, 1) : ERRORS }; }
  _send(p) { if (p.gone) return; const j = this._job(p), key = ++this.key; this.jobs.set(key, p); this.worker.postMessage({ key, ...j }, [j.P, j.F, j.N, j.D, j.B].filter(Boolean).map(a => a.buffer)); }

  async _own() { const { makeLevels, ready } = await import('./levels.js'); await ready; const one = () => { if (this.dead) return; if (this.idle() && this.todo.length) { const p = this.todo.shift(); if (!p.gone) this.out.push([p, makeLevels(this._job(p))]); } if (this.todo.length) return wait(one); this._later(10); }; wait(one); }

  // Hands finished lists to the graphics chip, one tissue at a time in one piece.
  _hand() { if (!this.out.length) return; const by = new Map(); for (const [p, L] of this.out) { if (p.gone || !p.batch) continue; this.made++; if (!L.length) { p.levels = []; continue; } (by.get(p.batch) ?? by.set(p.batch, []).get(p.batch)).push([p, L]); } this.out.length = 0; for (const [b, list] of by) b.lighten(list); }

  dispose() { this.dead = true; clearTimeout(this.timer); this.worker?.terminate(); this.worker = null; this.todo.length = this.out.length = 0; this.jobs.clear(); }
}
