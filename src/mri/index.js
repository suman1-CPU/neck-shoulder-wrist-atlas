// index.js: the slice panel. Three linked slices through one point, drawn to look like MRI. They are simulated from the 3D model; there was no scan to show.
//
//   const slices = await createSlices({ host, engine, dataUrl: './data/female/' });
//   await slices.open('neck');                      // 'neck', 'shoulder', 'wrist', 'arteries' or 'hand'
//   slices.setFinding('neck', 1);                   // 0 normal, 1 this case
//   slices.setSequence('t2');                       // 't1', 't2' or 'pdfs'
//   slices.setPoint([x, y, z]);                     // cm, in the page's frame. Does not call the listeners
//   slices.on('move', ({ point }) => { ... });      // the person moved a slice. Returns a function that stops listening
//   const blob = await slices.snapshot();           // a PNG of all three, words included
//   slices.close(); slices.dispose();
//
// Nothing runs while nothing changes: a slice is made again only when it moves, and drawn again only when its contrast or zoom changes.
import { itemsFor } from '../findings/ledger.js';
import { Scanner } from './image.js';
import { KINDS, table, fatGrey, cutGreys } from './greys.js';
import { LOOKS } from './looks.js';
import { Pane } from './pane.js';
import { NAMES, SIMULATED, ILLUSTRATION, amountWords } from './ink.js';
import { STYLE } from './style.js';

const PLANES = ['axial', 'sagittal', 'coronal'], REGION = { neck: 'neck', shoulder: 'shoulder', wrist: 'wrist', hand: 'wrist', arteries: 'neck' }, WINDOW = { t1: [0, 1], t2: [0, 1], pdfs: [0, 0.85] };
const FIRST = { neck: 'sagittal', shoulder: 'coronal', wrist: 'axial' };   // the slice that shows most, for screens with room for one
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

export async function createSlices({ host, engine = null, dataUrl = './data/female/' }) {
  const base = new URL(dataUrl, document.baseURI), answer = await fetch(new URL('mri.json', base)); if (!answer.ok) throw new Error('The slices are not there: ' + answer.status);
  const book = await answer.json(); if (book.format !== 'simulated-slices') throw new Error('mri.json is not a slice file');
  return new Slices(host, engine, base, book).api();
}

class Slices {
  constructor(host, engine, base, book) {
    Object.assign(this, { host, engine, base, book, kind: 't2', window: [...WINDOW.t2], findings: {}, listeners: new Set(), region: null, point: [0, 0, 0], panes: {}, waits: new Map(), job: 0, turn: 0, quality: 1, shown: false });
    this.scanner = new Scanner(); this.build(); this.watchLoss();
  }

  // ---------------------------------------------------------------- the panel itself
  build() {
    const root = this.root = make('div', { className: 'mri' }), row = make('div', { className: 'mri-panes' }), tabs = make('fieldset', { className: 'mri-tabs', ariaLabel: 'Which slice' }), foot = make('div', { className: 'mri-foot' }), name = 'mri-plane-' + Math.random().toString(36).slice(2, 8);
    root.setAttribute('role', 'group'); root.setAttribute('aria-label', SIMULATED);
    for (const plane of PLANES) { const pane = this.panes[plane] = new Pane(this, plane); pane.bar.setAttribute('aria-label', NAMES[plane] + ' slice, position'); row.append(pane.node); const dotIn = make('input', { type: 'radio', name, value: plane }); dotIn.addEventListener('change', () => this.pick(plane)); tabs.append(make('label', {}, dotIn, make('span', { textContent: NAMES[plane] }))); }
    this.tabs = tabs; this.notes = make('p', { className: 'mri-notes' }); this.hint = make('p', { className: 'mri-hint', textContent: 'Scroll to move through the slices. Drag to move the cross. Drag with the right mouse button for contrast, pinch or Ctrl-scroll to zoom.' });
    const back = make('button', { type: 'button', textContent: 'Reset view' }); back.addEventListener('click', () => this.reset());
    this.big = make('button', { type: 'button', textContent: 'Larger' }); this.big.setAttribute('aria-pressed', 'false'); this.big.addEventListener('click', () => this.enlarge(!this.large));
    foot.append(tabs, this.notes, this.hint, make('span', {}, back, this.big)); root.append(make('style', { textContent: STYLE }), row, foot); this.host.append(root); this.pick('axial');
    this.sizes = new ResizeObserver(() => this.measure()); this.sizes.observe(root); this.escape = (e) => { if (e.key === 'Escape' && this.large) { e.stopPropagation(); e.preventDefault(); this.enlarge(false); } }; addEventListener('keydown', this.escape, true);
  }
  pick(plane) { this.one = plane; for (const p of PLANES) this.panes[p].node.toggleAttribute('data-on', p === plane); for (const i of this.tabs.querySelectorAll('input')) i.checked = i.value === plane; this.measure(); }
  measure() {
    const r = this.root.getBoundingClientRect(); if (!r.width || !r.height) return; const one = r.width < 640; if (one !== this.single) { this.single = one; this.root.dataset.one = one ? 'on' : 'off'; }
    const dpr = Math.min(2, window.devicePixelRatio || 1); for (const p of PLANES) this.panes[p].size(dpr); this.change('show');
  }
  /** Fills the window with the whole strip, its heading and its switch included. Escape goes back. */
  enlarge(on) { this.large = on; (this.host.parentElement ?? this.host).classList.toggle('mri-large', on); this.big.textContent = on ? 'Smaller' : 'Larger'; this.big.setAttribute('aria-pressed', String(on)); this.measure(); }
  reset() { this.window = [...WINDOW[this.kind]]; for (const p of PLANES) Object.assign(this.panes[p], { zoom: 1, pan: [0, 0] }); this.change('show'); }

  // ---------------------------------------------------------------- one region at a time
  /** True once the region is there. False when something else was asked for in the meantime. */
  async load(name) {
    const mine = ++this.turn; this.wanted = name; if (this.region?.name === name) return true; const meta = this.book.regions[name]; if (!meta) throw new Error('No slices for ' + name);
    const got = await this.unpack(new URL(meta.file, this.base).href, meta); if (this.gone || mine !== this.turn) return false; let { n, h } = meta, step = 1; const limit = this.scanner.limit;
    while (Math.max(...n) > limit) { got.normal = half(got.normal, n); got.other = got.other && half(got.other, n); n = n.map((v) => v >> 1); h *= 2; step *= 2; }
    const turn = (v) => meta.axes.map((a) => dot(a, v)), key = (k) => Math.max(0, meta.labels.findIndex((l) => l.key === k)), size = n.map((v) => v * h), corners = Array.from({ length: 8 }, (_, i) => size.map((v, a) => (i >> a & 1) * v)), planes = {};
    for (const [k, p] of Object.entries(meta.planes)) { const u = turn(p.u), v = turn(p.v), w = turn(p.n), d = corners.map((c) => dot(c, w)); planes[k] = { u, v, n: w, w: p.w, h: p.h, fill: p.fill ?? 1, mid: this.local(p.mid, meta), from: Math.min(...d), to: Math.max(...d), page: p }; }
    this.region = { name, meta, planes, size, n, h, normal: got.normal, other: got.other, canal: got.fields && { ...meta.canal, lo: meta.canal.lo.map((v, i) => v - meta.lo[i]), data: got.fields }, keys: [key('csf'), key('cord'), key('cord_grey'), key('fat_deep')] };
    this.scanner.load(this.region); this.region.normal = this.region.other = null; if (this.region.canal) this.region.canal.data = null; this.dressed = null; this.home = this.local(meta.home, meta); this.point = [...this.home]; for (const p of PLANES) Object.assign(this.panes[p], { zoom: 1, pan: [0, 0], key: null }); return true;
  }
  unpack(url, region) {
    if (this.worker === undefined) { try { this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); this.worker.onmessage = ({ data }) => { const w = this.waits.get(data.id); this.waits.delete(data.id); if (data.error) w?.no(new Error(data.error)); else w?.ok(data); }; this.worker.onerror = (e) => { for (const w of this.waits.values()) w.no(new Error(e.message || 'The slices could not be unpacked')); this.waits.clear(); }; } catch { this.worker = null; } }
    if (!this.worker) return import('./worker.js').then((m) => m.fetchRegion(url, region));
    const id = ++this.job; return new Promise((ok, no) => { this.waits.set(id, { ok, no }); this.worker.postMessage({ id, url, region: { n: region.n, spans: region.spans, canal: region.canal } }); });
  }
  local(p, meta = this.region.meta) { return meta.axes.map((a, i) => dot(a, p) - meta.lo[i]); }
  page(q) { const { axes, lo } = this.region.meta, s = q.map((v, i) => v + lo[i]); return [0, 1, 2].map((c) => axes[0][c] * s[0] + axes[1][c] * s[1] + axes[2][c] * s[2]); }
  holds(name, p) { const meta = this.book.regions[name]; return meta ? Math.min(...this.local(p, meta).map((v, i) => Math.min(v, meta.n[i] * meta.h - v))) : -Infinity; }

  // ---------------------------------------------------------------- moving about
  go(q, quiet = false) { const { size } = this.region; this.point = q.map((v, i) => clamp(v, 0.1, size[i] - 0.1)); if (!quiet) this.told = true; this.change('show'); }
  /** Moves one slice along its own direction, and stops at the wall of the box instead of sliding along it. */
  step(plane, by) { if (!this.region) return; const { n } = this.region.planes[plane], { size } = this.region; let t = by; this.point.forEach((v, i) => { if (Math.abs(n[i]) < 1e-6) return; const far = ((t * n[i] > 0 ? size[i] - 0.1 : 0.1) - v) / n[i]; if (Math.abs(t) > Math.abs(far)) t = far; }); this.go(this.point.map((v, i) => v + n[i] * t)); }
  amount() { const { name, meta } = this.region; return meta.changed ? clamp(this.findings[name] ?? 0, 0, 1) : 0; }
  /** What lies at this height, or how far a side slice is from the middle. */
  level(plane) {
    const { name, meta } = this.region, p = this.page(this.point); if (plane === 'sagittal' && name === 'neck') { const off = Math.round(dot(this.region.planes.sagittal.page.n, p.map((v, i) => v - meta.home[i])) * 10); return Math.abs(off) < 2 ? 'Midline' : `${Math.abs(off)} mm to the ${off > 0 ? 'left' : 'right'}`; }
    if (plane !== 'axial' || !meta.marks?.length) return ''; const off = (m) => dot(m.normal, p.map((v, i) => v - m.mid[i])), near = meta.marks.reduce((a, b) => (Math.abs(off(b)) < Math.abs(off(a)) ? b : a)); if (name !== 'neck') return Math.abs(off(near)) <= near.half ? near.name : '';
    if (Math.abs(off(near)) <= near.half) return near.name + ' disc'; const [above, below] = near.name.split('-'); return (off(near) > 0 ? above : below) + ' vertebra';
  }

  // ---------------------------------------------------------------- drawing, only after a change
  change(what) { if (what === 'all') for (const p of PLANES) this.panes[p].key = null; if (this.shown) this.frame ??= requestAnimationFrame((t) => { this.frame = null; this.draw(t); }); }
  draw(now) {
    if (!this.region || !this.shown || this.scanner.gl.isContextLost()) return; const pace = now - (this.last ?? 0); this.last = now;
    if (pace < 80) { if (pace > 21) this.quality = Math.max(0.35, this.quality * 0.86); else if (pace < 17.5) this.quality = Math.min(1, this.quality * 1.04); } // a slow machine takes fewer samples while something moves
    this.scan(this.quality); for (const p of PLANES) if (!this.single || p === this.one) this.panes[p].draw(); clearTimeout(this.rest); if (this.quality < 1) this.rest = setTimeout(() => { this.quality = 1; this.change('show'); }, 160);
    this.name(); if (this.told) { this.told = false; const point = this.page(this.point); for (const fn of [...this.listeners]) fn({ point, region: this.region.name }); }
  }
  scan(quality, all = !this.single) {
    const { region, kind } = this, look = { ...LOOKS[region.name], ...LOOKS[region.name][kind] }, amount = this.amount(); if (this.dressed !== kind) { this.scanner.setKind(kind, table(region.meta.labels, kind, region.meta.axes), fatGrey(kind)); this.dressed = kind; }
    for (const p of PLANES) { if (!all && p !== this.one) continue; const pane = this.panes[p], deep = pane.deep(), key = [kind, amount.toFixed(3), deep.toFixed(3), Math.round(quality * 20)].join(); if (pane.key === key) continue; this.scanner.scan(p, this.point, { amount, look: { ...look, samples: Math.max(10, Math.round(look.samples * quality)) } }); pane.key = key; }
  }
  /** The same facts for people who listen to the page instead of looking at it. */
  name() { const a = this.amount(), words = PLANES.map((p) => [NAMES[p] + ' slice', this.level(p), amountWords(a), a > 0 && ILLUSTRATION, SIMULATED].filter(Boolean).join('. ')); PLANES.forEach((p, i) => { if (this.panes[p].words !== words[i]) this.panes[p].canvas.setAttribute('aria-label', this.panes[p].words = words[i]); }); const notes = a > 0 ? [...new Set(itemsFor(this.region.name).map((i) => i.note).filter(Boolean))].join(' ') : ''; if (this.notes.textContent !== notes) this.notes.textContent = notes; }
  greys() { if (this.engine?.setGrey) for (const [tissue, grey] of Object.entries(cutGreys(this.kind))) try { this.engine.setGrey(tissue, grey); } catch { /* a tissue this engine does not know */ } }

  /** All three slices side by side as a picture, with their words. */
  async snapshot(width = 1920) {
    if (!this.region) throw new Error('No slices are open'); this.scan(1, true); const c = document.createElement('canvas'), w = Math.floor(width / 3), h = Math.round(w * 0.8), s = w / 430; c.width = w * 3; c.height = h; const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, h);
    PLANES.forEach((p, i) => this.panes[p].paint(ctx, i * w, 0, w - 3, h, s)); return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made'))), 'image/png'));
  }

  /** The browser may take the graphics chip away, for example after sleep. Then the volume is fetched again. */
  watchLoss() { this.scanner.canvas.addEventListener('webglcontextlost', (e) => { if (this.gone) return; e.preventDefault(); const was = this.region?.name, point = this.point; this.region = null; setTimeout(async () => { if (this.gone) return; const name = this.shown ? this.wanted : null; this.region = null; this.scanner = new Scanner(); this.watchLoss(); if (name && await this.load(name)) { if (name === was) this.point = point; this.change('all'); } }, 400); }); }

  api() {
    const me = this;
    return {
      get inner() { return me; },   // for the test pages
      async open(site) {
        const name = REGION[site] ?? 'neck'; clearTimeout(me.later); if (!(await me.load(name))) return; me.site = site; me.shown = true; me.greys(); me.point = [...me.home]; me.pick(FIRST[name]); me.measure(); me.change('all');
        // with no cut in the model nobody calls setPoint, so the listeners hear once where the slices start
        me.fresh = true; setTimeout(() => { if (me.fresh && me.shown) { me.told = true; me.change('show'); } });
      },
      close() { me.turn++; me.shown = false; if (me.large) me.enlarge(false); cancelAnimationFrame(me.frame); me.frame = null; clearTimeout(me.later); me.later = setTimeout(() => { if (!me.shown) { me.scanner.unload(); me.region = null; } }, 30000); },
      setFinding(group, value) { if (me.findings[group] === value) return; me.findings[group] = value; if (me.region?.name === group) me.change('show'); },
      setSequence(kind) { if (!KINDS.includes(kind) || kind === me.kind) return; me.kind = kind; me.window = [...WINDOW[kind]]; me.greys(); me.change('show'); },
      async setPoint(p) {
        me.fresh = false; const to = [p[0] ?? p.x, p[1] ?? p.y, p[2] ?? p.z].map(Number); if (!me.region || !to.every(Number.isFinite)) return;
        if (me.site === 'arteries' && me.holds(me.region.name, to) < 0) { const best = Object.keys(me.book.regions).reduce((a, b) => (me.holds(b, to) > me.holds(a, to) ? b : a)); if (me.holds(best, to) > 0 && !(await me.load(best))) return; }
        me.go(me.local(to), true);
      },
      snapshot: (width) => me.snapshot(width),
      on(event, fn) { if (event !== 'move') return () => {}; me.listeners.add(fn); return () => me.listeners.delete(fn); },
      dispose() { if (me.gone) return; this.close(); me.gone = true; clearTimeout(me.later); clearTimeout(me.rest); me.worker?.terminate(); me.scanner.dispose(); me.sizes.disconnect(); removeEventListener('keydown', me.escape, true); me.listeners.clear(); me.root.remove(); me.region = null; }
    };
  }
}

/** For graphics chips that cannot hold the whole box: every second voxel. */
function half(V, [nx, ny, nz]) { const a = nx >> 1, b = ny >> 1, c = nz >> 1, o = new Uint8Array(a * b * c); let q = 0; for (let k = 0; k < c; k++) for (let j = 0; j < b; j++) for (let i = 0, v = nx * (2 * j + ny * 2 * k); i < a; i++, v += 2) o[q++] = V[v]; return o; }
