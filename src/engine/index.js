// index.js: the render engine's public interface.
//
//   const engine = await createEngine(canvas);
//   engine.addPart({ id: 'c6', geometry, tissue: 'bone', closed: true, group: null });
//
// While anything moves, a quick picture is drawn 60 times a second. 150 ms after the last change the engine
// starts adding jittered samples to a still picture, and when that is finished it stops working altogether.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { PartStore, TISSUES } from './parts.js';
import { Lighter } from './lighter.js';
import { Noise } from './noise.js';
import { Studio } from './studio.js';
import { Pipeline, passed } from './pipeline.js';
import { Governor, LADDER, memoryFor, pixelsFor } from './timing.js';
import { toneGrey } from './glsl/light.js';
import { Screen, clamp, lerp, smooth, easeInOut, makeTarget, bury } from './util.js';

const BACKDROP = { dark: ['#243d40', '#142426'], light: ['#f3f6f5', '#d9e2e0'] };
// Grey levels for the 'mri' style until setGrey changes them: [normal, affected], 0 black to 1 white. A T2 picture, the kind made
// of a neck: bright fluid, grey cord, dark ligaments, cortex and flowing blood. The same numbers as src/mri/greys.js. 'dura'
// stands for the fluid inside the sac; the wall itself is a dark line.
const GREY = { bone: [0.529, 0.529], cartilage: [0.196, 0.196], disc: [0.47, 0.235], muscle: [0.137, 0.137], tendon: [0.03, 0.196], ligament: [0.04, 0.118], capsule: [0.04, 0.176], retinaculum: [0.03, 0.03], bursa: [0.902, 0.902], nerve: [0.39, 0.47], cord: [0.373, 0.373], dura: [0.96, 0.96], artery: [0.024, 0.024], vein: [0.176, 0.176], fat: [0.902, 0.902], skin: [0.275, 0.275], gland: [0.314, 0.314], mucosa: [0.392, 0.392] };
const SETTLE = 150, LONGEST = 7000, CLEAN = 320; // ms without a touch before the still picture starts, and before it stops at the latest; lamps seen by a finished picture
const SAVING = 25000, LEAST = 64; // ms that a saved picture may take, and the samples it gets on the slowest machine all the same
const QUICK = 4; // quick pictures at full size that come first after a stop
// Numbers that make no sense are refused at the door: once inside, they would keep the picture from ever coming to rest.
const sound = (name, ...v) => { for (const x of v) if (x != null && !(x.isVector3 ? x.toArray() : [x]).every(Number.isFinite)) throw new Error(name + ': a number is missing or not finite'); };
const vec = (v, fallback) => (v == null ? fallback : Array.isArray(v) || ArrayBuffer.isView(v) ? new THREE.Vector3(v[0], v[1], v[2]) : new THREE.Vector3(v.x, v.y, v.z));
const UP = new THREE.Vector3(0, 1, 0), round = v => +v.toFixed(3), pause = () => new Promise(r => setTimeout(r));
// Runs something as its own task, straight after whatever the page is doing now.
const line = new MessageChannel(), todo = [], soon = fn => { todo.push(fn); line.port2.postMessage(0); }; line.port1.onmessage = () => todo.shift()?.();

// Every number that is the same all over a part is a 'flat' one, so it does not matter which corner of a triangle it comes
// from. Saying so matters a great deal: otherwise browsers on Metal and Direct3D rewrite the whole index list for each
// draw call. That took 3.2 GB of graphics memory for one body, and more with every click.
const firstCorner = gl => { const x = gl.getExtension('WEBGL_provoking_vertex'); x?.provokingVertexWEBGL(x.FIRST_VERTEX_CONVENTION_WEBGL); };

export async function createEngine(canvas, options = {}) {
  const engine = new Engine(canvas, options);
  await engine._start();
  return engine;
}

class Engine {
  constructor(canvas, options) {
    this.canvas = canvas; this.options = options;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    r.autoClear = false; r.sortObjects = false; r.toneMapping = THREE.NoToneMapping; r.shadowMap.enabled = false; r.info.autoReset = false; r.debug.checkShaderErrors = !!options.debug;
    const gl = this.gl = r.getContext(); firstCorner(gl); const info = gl.getExtension('WEBGL_debug_renderer_info'); this.gpuName = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER); this.software = /swiftshader|llvmpipe|software|basic render/i.test(this.gpuName);
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 1000); this.camera.position.set(-20, 4, 90); this.focus = null; this.aperture = 0;
    this.parts = new PartStore(r); this.lighter = this.parts.lighter = new Lighter({ free: () => !this.lost && !this.held && !this.fade && !this.busy && !this.parts.waiting.length, idle: () => this.phase === 'done' }); this.findings = new Map(); this.moves = new Map(); this.section = null; this.events = { frame: new Set(), still: new Set(), change: new Set() };
    this.governor = new Governor(); this.calm = matchMedia('(prefers-reduced-motion: reduce)'); this.phase = 'idle'; this.lastChange = 0; this.raf = 0; this.gaps = []; this.count = 0; this.samples = 0; this.dead = this.lost = this.gone = this.away = this.stayQuick = false; this.age = 0; this.batch = 2; this.open = []; this.lastEnd = 0; this.quick = 0; this.held = this.fade = null; this.shown = 0; this.blend = 1; this.lastRest = 0; this._tick = this._tick.bind(this);
  }

  async _start() {
    const r = this.renderer, o = this.options; this.screen = new Screen(r); this.noise = new Noise(r, this.screen); this.studio = new Studio(r, this.screen);
    try { await this.studio.load(o.studio ?? new URL('./studio.bin', import.meta.url).href); } catch (e) { console.warn('Studio lighting file not loaded, using built-in lights:', e.message); this.studio.fallback(); }
    const p = this.pipe = new Pipeline(r, { parts: this.parts, studio: this.studio, noise: this.noise, screen: this.screen, move: o.move }); p.yaw = o.yaw ?? -40; p.tilt = o.tilt ?? 16; p.U.uExposure.value = o.exposure ?? 1; this._greys();
    for (const [t, [normal, affected]] of Object.entries(GREY)) this._grey(t, normal, affected); this.setBackground(o.background ?? 'dark'); this._controls(); this._watch(); this.setQuality(o.quality ?? 'auto'); this.resize();
  }

  // ---------------------------------------------------------------- parts

  addPart(desc) {
    const swap = this.parts.byId.has(desc?.id); if (swap) this.removePart(desc.id); const p = this.parts.add(desc); p.swap = swap; p.finding = p.group != null ? this.findings.get(p.group)?.now ?? 0 : 0; p.uncut = !!desc.uncut; p.on = desc.on; if (desc.fades) this.parts.fade(p, desc.fades); this.parts.putAt(p, 0, 1, p.finding); if (this.pose) this._posed(p); this.touch(); return p.id;
  }
  removePart(id) { const p = this.parts.byId.get(id); if (!p) return false; for (const k of 'ot') this.moves.delete(k + p.index); this.parts.remove(id); this.touch(); return true; }

  // Movement. pose(part) gives { field, box } for a part that moves and nothing for one that rests; null puts everything back.
  // The field number tells the page's own shader what to do with the part, the box is where it is now.
  setPose(pose) { if (!pose && !this.pose) return; if (pose && !this.options.move) throw new Error('setPose: createEngine was not given a movement'); this.pose = pose ?? null; if (pose && this.section) this.setSection(null); for (const p of this.parts.each()) this._posed(p); this.pipe.dirty = true; this.touch(); }
  _posed(p) {
    p.rest ??= p.box.clone(); const m = this.pose?.({ id: p.id, tissue: p.tissue, group: p.group, overlay: p.overlay, on: p.on, box: p.rest }); this.parts.putAt(p, 7, 2, m ? m.field : 0);
    p.box.copy(p.rest); if (m) { p.box.min.fromArray(m.box, 0); p.box.max.fromArray(m.box, 3); } p.box.getBoundingSphere(p.sphere);
  }

  _pick(which) {
    if (typeof which === 'function') return [...this.parts.each()].filter(p => which({ id: p.id, tissue: p.tissue, group: p.group }));
    return (Array.isArray(which) || which instanceof Set ? [...which] : [which]).map(id => this.parts.byId.get(id)).filter(Boolean);
  }

  // Runs a change over time. A new change to the same thing starts from wherever the old one had got to.
  _move(key, ms, step) { if (ms > 0 && !this.calm.matches && !this.held) this.moves.set(key, { t0: performance.now(), ms, step }); else { this.moves.delete(key); step(1); } this.touch(); }

  setOpacity(which, value, ms = 0) {
    const to = clamp(+value || 0, 0, 1); for (const p of this._pick(which)) { const from = p.opacity, key = 'o' + p.index; if (from === to) { this.moves.delete(key); continue; } this._move(key, ms, t => { p.opacity = lerp(from, to, t); this.parts.putAt(p, 0, 0, p.opacity); }); }
  }

  // Where parts end in the open: [{ point, length, normal, radius }], or null for nowhere.
  setFades(which, list) { for (const p of this._pick(which)) this.parts.fade(p, list); this.pipe.dirty = true; this.touch(); }

  // moved: colour only what the finding has pushed outwards, and on a cut the strip between the normal outline and the present one.
  setTint(which, colour, strength = 0.6, ms = 0, { moved = false } = {}) {
    const c = colour == null ? null : new THREE.Color(colour), to = c ? clamp(+strength || 0, 0, 1) : 0;
    for (const p of this._pick(which)) {
      if (c && p.moved !== !!moved) { p.moved = !!moved; if (p.tint) this.parts.tint(p); }
      const now = p.tint ?? [0, 0, 0, 0]; if (!c && now[3] === 0) continue; const from = c && now[3] < 0.002 ? [c.r, c.g, c.b, 0] : now.slice(), goal = c ? [c.r, c.g, c.b, to] : [now[0], now[1], now[2], 0]; if (from.every((v, i) => v === goal[i])) continue;
      this._move('t' + p.index, ms, t => { p.tint = from.map((v, i) => lerp(v, goal[i], t)); this.parts.tint(p); });
    }
  }

  /** A colour for whole parts that stays under their tint, so that a mark on what has moved does not take the colour of the view away from the rest. */
  setDye(which, colour, strength = 0.6, ms = 0) {
    const c = colour == null ? null : new THREE.Color(colour), step = v => Math.round(clamp(v, 0, 1) * 63), to = c ? clamp(+strength || 0, 0, 1) : 0;
    for (const p of this._pick(which)) {
      const [r, g, b, now] = p.dye ?? [0, 0, 0, 0]; if (!c && now === 0 || c && now === to && r === c.r && g === c.g && b === c.b) continue; const hue = c ? [c.r, c.g, c.b] : [r, g, b];
      this._move('y' + p.index, ms, t => { p.dye = [...hue, lerp(now, to, t)]; this.parts.putAt(p, 7, 0, step(p.dye[3]) ? step(hue[0]) * 262144 + step(hue[1]) * 4096 + step(hue[2]) * 64 + step(p.dye[3]) : 0); });
    }
  }

  setFinding(group, value, ms = 0) {
    const f = this.findings.get(group) ?? { now: 0 }; this.findings.set(group, f); const from = f.now, to = clamp(+value || 0, 0, 1); if (from === to) { this.moves.delete('f' + group); return; }
    this._move('f' + group, ms, t => { f.now = lerp(from, to, t); for (const p of this.parts.each()) if (p.group === group) { p.finding = f.now; this.parts.putAt(p, 0, 1, f.now); } });
  }

  // ---------------------------------------------------------------- cuts

  // Everything on the side the normal points to is taken away. spare: ids of parts that stay whole, not in the 'mri' style.
  // behind: in the 'mri' style the tissue seen past the cut is dark grey too. 'colour' leaves it as it is.
  setSection(plane, { style = 'tissue', spare = null, behind = 'grey' } = {}) {
    if (plane) { const n = vec(plane.normal); sound('setSection', vec(plane.point), n); if (!(n.length() > 1e-9)) throw new Error('setSection: the normal needs a length'); }
    const mri = style === 'mri', next = plane ? { point: vec(plane.point), normal: vec(plane.normal).normalize(), style: mri ? 'mri' : 'tissue', behind: mri && behind === 'colour' ? 'colour' : 'grey', spare: new Set(mri || spare == null ? [] : typeof spare === 'string' ? [spare] : spare) } : null, now = this.section, same = (a, b) => a.size === b.size && [...a].every(id => b.has(id));
    if (!next && !now) return; if (next && this.pose) this.setPose(null); if (next && now && next.style === now.style && next.behind === now.behind && same(next.spare, now.spare) && next.point.equals(now.point) && next.normal.equals(now.normal)) return; this.section = next; this.touch();
  }
  setGrey(tissue, { normal, affected } = {}) { if (!TISSUES.includes(tissue)) throw new Error(`setGrey: unknown tissue "${tissue}"`); this._grey(tissue, normal, affected); if (this.section?.style === 'mri') this.touch(); }
  _grey(tissue, normal, affected) { const g = this.pipe.U.uGrey.value[TISSUES.indexOf(tissue)]; g.set(clamp(normal ?? g.x, 0, 1), clamp(affected ?? normal ?? g.y, 0, 1)); }
  _greys() { const U = this.pipe.U, k = U.uExposure.value; for (let i = 0; i <= 32; i++) { let a = 0, b = 60; for (let n = 0; n < 40; n++) { const m = (a + b) / 2; if (toneGrey(m * k) < i / 32) a = m; else b = m; } U.uGreyIn.value[i] = i === 32 ? U.uGreyIn.value[31] * 1.25 : a; } }

  // ---------------------------------------------------------------- camera

  _controls() {
    const c = this.controls = new OrbitControls(this.camera, this.canvas); Object.assign(c, { dampingFactor: 0.12, rotateSpeed: 0.8, zoomSpeed: 0.9, panSpeed: 0.8, minDistance: 1.5, maxDistance: 400, zoomToCursor: true });
    c.target.set(-8, -4, 0); c.addEventListener('change', () => { if (!this._own) this.touch(); }); c.addEventListener('start', () => { const f = this.flight; this.flight = null; f?.end(false); this.focus = null; this.touch(); }); c.addEventListener('end', () => this.touch()); c.update();
  }

  // Which way is up on screen. The hand turns the view round this direction too: OrbitControls works it out only once, so it is told here.
  _upright(q) { this.camera.up.copy(UP).applyQuaternion(q); const c = this.controls; c._quatInverse.copy(q); c._quat.copy(q).invert(); }

  // Moves on an arc round the target. Resolves to true on arrival, false if the user takes over. A view may bring its own `up`; one
  // that does not goes back to the normal upright. The arc is worked out in the frame of the up direction, which turns on the way.
  flyTo({ position, target, fov, focus, aperture = 0, up } = {}, ms = 0) {
    const cam = this.camera, c = this.controls, p0 = cam.position.clone(), t0 = c.target.clone(), t1 = vec(target, t0), p1 = vec(position, p0.clone().add(t1).sub(t0)), f0 = cam.fov, f1 = fov ?? f0, d0 = this._focusDistance(), a0 = this.aperture, spot = focus == null || typeof focus === 'number' ? null : vec(focus); sound('flyTo', p1, t1, f1, spot, typeof focus === 'number' ? focus : 0, aperture, up == null ? null : vec(up)); if (p1.distanceTo(t1) < 1e-4) p1.copy(p0).sub(t0).add(t1); // the eye on the target says nothing about the direction: keep the one there is
    const u1 = up == null ? UP.clone() : vec(up); if (!(u1.length() > 1e-6)) u1.copy(UP); u1.normalize(); const q0 = c._quatInverse.clone(), q1 = new THREE.Quaternion().setFromUnitVectors(UP, u1), q = new THREE.Quaternion(), local = (v, r) => new THREE.Spherical().setFromVector3(v.applyQuaternion(r.clone().invert()));
    const from = local(p0.clone().sub(t0), q0), to = local(p1.clone().sub(t1), q1), turn = ((to.theta - from.theta + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI, at = new THREE.Spherical(), look = new THREE.Vector3();
    const old = this.flight; this.flight = null; old?.end(false);
    const step = t => {
      const e = easeInOut(t); at.set(Math.exp(lerp(Math.log(Math.max(from.radius, 1e-3)), Math.log(Math.max(to.radius, 1e-3)), e)), clamp(lerp(from.phi, to.phi, e), 0.001, Math.PI - 0.001), from.theta + turn * e);
      this._upright(q.slerpQuaternions(q0, q1, e)); c.target.lerpVectors(t0, t1, e); if (t >= 1) cam.position.copy(p1); else cam.position.setFromSpherical(at).applyQuaternion(q).add(c.target); cam.fov = lerp(f0, f1, e); cam.updateProjectionMatrix();
      this._own = true; const damp = c.enableDamping; c.enableDamping = false; c.update(); c.enableDamping = damp; this._own = false;
      const d1 = spot ? Math.max(0.5, look.copy(spot).sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()))) : typeof focus === 'number' ? focus : cam.position.distanceTo(c.target); this.focus = lerp(d0, d1, e); this.aperture = lerp(a0, aperture, e);
    };
    const land = () => { this.focus = spot ?? (typeof focus === 'number' ? focus : null); this.aperture = aperture; };
    if (!(ms > 0) || this.calm.matches || this.held) { step(1); land(); this.touch(); return Promise.resolve(true); }
    return new Promise(done => { this.flight = { t0: performance.now(), ms, step, end: ok => { if (ok) land(); done(ok); } }; this.touch(); });
  }
  _focusDistance() { const cam = this.camera, f = this.focus; if (typeof f === 'number') return f; if (!f) return cam.position.distanceTo(this.controls.target); return Math.max(0.5, f.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()))); }
  getView() { const c = this.camera, f = this.focus; return { position: c.position.toArray().map(round), target: this.controls.target.toArray().map(round), fov: round(c.fov), up: c.up.toArray().map(v => +v.toFixed(5) + 0), focus: f instanceof THREE.Vector3 ? f.toArray().map(round) : round(this._focusDistance()), aperture: round(this.aperture) }; }

  // ---------------------------------------------------------------- exchanging the model behind a still picture

  // Keeps the picture on screen exactly as it is while parts are exchanged and the camera is moved. Returns
  // release(ms), which fades over to the new picture. Several holds may overlap: the last release counts.
  hold() {
    if (!this.held) {
      for (const m of this.moves.values()) m.step(1); this.moves.clear(); const f = this.flight; this.flight = null; if (f) { f.step(1); f.end(true); } // whatever was under way arrives now, unseen
      const c = this.controls, p = this.pipe; for (const pointerId of [...c._pointers]) this.canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId })); c.enabled = false; this._own = true; const damp = c.enableDamping; c.enableDamping = false; c.update(); c.enableDamping = damp; this._own = false;
      let picture = null, free; if (this.count && p.w && !this.busy && !this.lost) { picture = makeTarget(p.w, p.h, { type: THREE.UnsignedByteType, filter: THREE.LinearFilter }); this._show(this.shown, picture); }
      const over = new Promise(r => { free = r; }); this._endFade(false); this.held = { open: 0, picture, over, free }; cancelAnimationFrame(this.raf); this.raf = 0; this.setPose(null); // a movement belongs to the parts that were there
    }
    const h = this.held; h.open++; let mine = null; return (ms = 400) => mine ??= this._release(h, ms);
  }

  // While nothing is drawn, new parts go to the graphics chip in short steps between the page's own work,
  // once the chip has finished what it was busy with: handing it more before then would stop the page.
  _feed() {
    if (this.feeding) return; this.feeding = true; const step = ok => { if (ok && (this.held || this.fade?.hidden) && !this.dead && !this.lost && !this.parts.flow(6)) return soon(() => step(true)); this.feeding = false; this._wake(); };
    passed(this.gl).then(step);
  }

  _release(h, ms) {
    if (--h.open === 0 && this.held === h) { this.held = null; this.controls.enabled = true; this.fade = { ...h, ms: this.calm.matches || !h.picture ? 0 : Math.max(0, +ms || 0), hidden: 2, t0: 0 }; if (this.pipe) this.pipe.histOK = false; this.lastMove = 0; this.gaps.length = 0; this.governor.rest(); this.touch(); }
    return h.over;
  }
  _endFade(ok) { const f = this.fade; if (!f) return; this.fade = null; f.picture?.dispose(); f.free(ok); }

  // Puts the picture on screen, with what is left of an older one on top while a hold is being released. The canvas takes a new
  // size only in this moment: until then it goes on showing the picture it has.
  _show(blend, target = null) { const f = this.held ?? this.fade, old = this.held || f?.hidden ? 1 : f?.ms > 0 ? 1 - smooth(0, 1, (performance.now() - f.t0) / f.ms) : 0; if (!target) { this.shown = blend; const { w, h } = this.pipe; if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false); } this.pipe.show(blend, target, undefined, undefined, old, f?.picture); }

  // The first pictures after a hold are drawn out of sight, until edges and shadows are calm.
  _unveil(q, t) {
    const p = this.pipe, f = this.fade; p.U.uRich.value = q.rich; p.shadowSize(q.shadow); p.sort(this.section); for (let i = 0; i < 2; i++) p.frame(this.camera, this._scale(q), q.detail); if (f.hidden === 2) this._depths(); if (--f.hidden) return; f.t0 = performance.now(); this.lastChange = t - SETTLE;
  }

  // ---------------------------------------------------------------- look and speed

  setBackground(name) { const b = BACKDROP[name] ?? BACKDROP.dark, U = this.pipe.U; b.forEach((hex, i) => { const n = parseInt(hex.slice(1), 16); (i ? U.uEdge : U.uMid).value.set((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); }); this.background = BACKDROP[name] ? name : 'dark'; this._repaint(); }
  setQuality(mode) { const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820; this.quality = ['auto', 'high', 'low'].includes(mode) ? mode : 'auto'; this.memory = this.options.memory ?? memoryFor(this.gpuName, phone, this.software); this.governor.set(this.quality, this.software ? 5 : phone ? 4 : 3); this.most = this.governor.now.still; this._sized = null; this.resize(); }

  resize() {
    if (this._fit()) { if (this.held?.picture) this._show(0); this.touch(); }
  }
  // Gives the picture its size: the screen's own pixels, as far as the step and the memory allow. True if anything changed.
  _fit() {
    const w = Math.max(1, this.canvas.clientWidth || this.canvas.width), h = Math.max(1, this.canvas.clientHeight || this.canvas.height), q = this.governor.now, most = Math.min(this.options.maxPixels ?? 8.4e6, this.most * 1e6, pixelsFor(this.memory, q.stillShadow)), k = Math.min(this.options.maxPixelRatio ?? 2, globalThis.devicePixelRatio || 1, Math.sqrt(most / (w * h))), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), key = `${W}x${H}/${w}x${h}`;
    if (key === this._sized) return false; this._sized = key;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.pipe.resize(W, H); this.cssW = w; this.cssH = h; return true;
  }

  // ---------------------------------------------------------------- the loop

  touch() { this.lastChange = performance.now(); if (this.phase !== 'moving') { this.urgent = this.phase === 'still'; this.phase = 'moving'; if (this.pipe) this.pipe.dirty = true; } this._emit('change'); if (this.held && this.parts.waiting.length) this._feed(); this._wake(); }
  _repaint() { if (this.lost || this.busy || !this.pipe?.w) return; if (this.held) { if (this.held.picture) this._show(this.shown); } else if (this.phase === 'done') { this._show(this.blend); this._emit('frame'); } else this._wake(); }
  _wake() { if (!this.raf && !this.dead && !this.lost && !this.busy && !this.held && this.pipe?.w && (this.phase !== 'done' || this.fade)) this.raf = requestAnimationFrame(this._tick); }

  _tick() {
    this.raf = 0; if (this.dead || this.lost || this.busy || this.held) return; const t = performance.now(); this.count++; const moved = () => { this.lastChange = t; this.phase = 'moving'; };
    if (this.flight) { const f = this.flight, k = clamp((t - f.t0) / f.ms, 0, 1); f.step(k); moved(); if (k >= 1) { this.flight = null; f.end(true); } } else { this._own = true; this.controls.enableDamping = !this.calm.matches; if (this.controls.update()) moved(); this._own = false; }
    for (const [key, m] of this.moves) { const k = clamp((t - m.t0) / m.ms, 0, 1); m.step(smooth(0, 1, k)); moved(); if (k >= 1) this.moves.delete(key); }
    this.camera.updateMatrixWorld(); this.renderer.info.reset(); const q = this.governor.now, f = this.fade; if (f?.hidden) { if (this.parts.waiting.length) return this._feed(); this._unveil(q, t); return this._wake(); }
    if (this.parts.waiting.length) { moved(); const swap = this.parts.waiting.some(p => p.swap && !p.gone); if (!this.parts.flow(swap ? 24 : 8) && this.parts.waiting.some(p => p.swap && !p.gone)) return this._wake(); } // no picture with a gap where a part is being replaced
    if (this.phase !== 'done' && !this.urgent && this._behind()) return this._wake(); // the chip is still busy with earlier pictures: more work would only make the hand feel a delay
    if (this.phase === 'moving' && (t - this.lastChange < SETTLE || this.stayQuick)) this._moving(q, t); else if (this.phase !== 'done') this._still(q, t); else if (f) { this._show(this.blend); this._emit('frame'); }
    if (f && this.fade === f && performance.now() - f.t0 >= f.ms) this._endFade(true);
    if (this.phase !== 'done' || this.fade) this._wake();
  }

  // Marks the end of what has just been sent to the chip, so that we learn how long it took. what: called with the milliseconds.
  _sent(what) {
    const gl = this.gl, s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); if (!s) return; this.open.push({ s, t: performance.now(), what }); if (this.looking) return; this.looking = true;
    const look = () => { this.looking = false; if (this.dead || this.lost) return void (this.open.length = 0); while (this.open.length) { const f = this.open[0], k = gl.clientWaitSync(f.s, 0, 0); if (k === gl.TIMEOUT_EXPIRED) break; const now = performance.now(), ms = now - Math.max(f.t, this.lastEnd); this.lastEnd = now; gl.deleteSync(f.s); this.open.shift(); f.what?.(ms); } if (this.open.length) { this.looking = true; setTimeout(look, 3); } }; setTimeout(look, 2);
  }
  // Two pictures may be under way at once, but only one if each takes long.
  _behind() { return this.open.length >= (this.cost > 25 ? 1 : 2); }
  get _wanted() { const k = Math.min(this.options.maxPixelRatio ?? 2, globalThis.devicePixelRatio || 1); return this.cssW * this.cssH * k * k / 1e6; }
  get _pixels() { return this.pipe.w * this.pipe.h / 1e6; }
  _scale(q) { return Math.min(1, Math.sqrt(q.move / this._pixels)); }

  // The n-th quick picture after a stop is there. The chip reports pictures in pairs, so only the time for several counts.
  _sharp(n, px) {
    const now = performance.now(); if (n === 0) this.sharp0 = now; if (n === 1) this.sharpMs = now - this.lastChange; if (n !== QUICK - 1) return; const each = (now - this.sharp0) / n, g = this.governor;
    if (g.resting(each, px, this._wanted) && g.now.still > this.most) { this.most = g.now.still; this.refit = true; } else if (g.mode === 'auto' && each > 110 && px > 1) this.most = Math.max(1, px * 0.75); // from the next stop on
  }

  _moving(q, t) {
    const p = this.pipe, gap = this.lastMove ? t - this.lastMove : 0; this.lastMove = t; if (gap > 0 && gap < 1000) { this.gaps.push(gap); if (this.gaps.length > 90) this.gaps.shift(); }
    this.urgent = false; p.U.uRich.value = q.rich; p.shadowSize(q.shadow); p.sort(this.section); p.frame(this.camera, this._scale(q), q.detail); this._show(0); const px = this._pixels; this._sent(ms => { this.cost = ms; this.governor.moving(ms, px, gap); }); this.samples = 0; if (this.count % 6 === 0) this._depths(); this._emit('frame');
  }

  // Samples in a finished picture. A light step has one lamp in each sample instead of two, so it needs twice as many. Without a
  // large buffer to add up in, no more than half.
  _count(q) { return this.wanted ?? (this.pipe.canFloat && this.pipe.canBlend ? Math.round(CLEAN / q.lights) : CLEAN / 2); }

  // First a few quick pictures at full size and with every triangle, so that the view is sharp at once. Then samples add up
  // to the finished picture, on every step the same number of lamps. LONGEST ms after the last touch it stops in any case. Then nothing is
  // drawn any more. A touch at any time ends it at once: never more than two pictures' work is waiting on the chip.
  _still(q, t) {
    const p = this.pipe; if (this.phase !== 'still') { this.phase = 'still'; p.count = 0; this.quick = QUICK; this.lastMove = 0; this.governor.rest(); this.batch = Math.min(this.batch, 3); this.refit = true; p.U.uRich.value = 1; p.sort(this.section); }
    let grown = false; if (this.refit) { this.refit = false; if (grown = this._fit()) { p.count = 0; this.quick = QUICK; } } const px = this._pixels; // the size changes only at rest, and is filled again in the same moment
    if (this.quick) { // the very first one still has rough edges and is not shown
      p.shadowSize(q.shadow); p.frame(this.camera, 1, { allow: 0.35 }, this.quick === QUICK); const n = QUICK - this.quick--; if (n || grown || !this.shownOnce) this._show(0); this.shownOnce = true; this._sent(ms => { this.cost = ms; this._sharp(n, px); }); if (n === 1) this._depths(); this._emit('frame'); return;
    }
    p.shadowSize(q.stillShadow); const o = { lights: q.lights, aperture: this.aperture, focus: this._focusDistance() }, most = this._count(q), n = clamp(Math.floor(this.batch), 1, most - p.count); for (let i = 0; i < n; i++) p.sample(this.camera, o);
    // Where pictures come slowly although the chip has time to spare, each may carry more, but never so much that a touch has to wait.
    const room = clamp((t - this.lastRest) * 0.6, 14, 28); this.lastRest = t; this._sent(ms => { this.cost = ms; this.batch = clamp(room / (ms / n), 1, 24); });
    this._show(this.blend = smooth(0, 20, p.count)); this.samples = p.count; this._emit('frame');
    if (p.count >= most || t - this.lastChange > (this.longest ?? LONGEST)) { p.finish(this.memory < 400); this.phase = 'done'; this.settleMs = performance.now() - this.lastChange; this._emit('still'); }
  }

  // Refreshes what project() knows about hidden points. If the picture has already stopped, labels get one more 'frame'.
  _depths() { this.pipe.depthMap(this.camera).then(ok => { if (ok && !this.dead && (this.phase === 'done' || this.phase === 'still')) this._emit('frame'); }); }

  _watch() {
    this._ro = new ResizeObserver(() => this.resize()); this._ro.observe(this.canvas); this._seen = () => { if (!document.hidden) { this.lastMove = 0; this._repaint(); } }; document.addEventListener('visibilitychange', this._seen);
    this._lost = e => { e.preventDefault(); this.gone = true; this._clear(); }; this._back = () => { this.gone = false; firstCorner(this.gl); if (!this.away) this._rebuild(); };
    // The browser keeps a page that was left for a while, in case the reader comes back. It must not keep hundreds of megabytes on the chip for it.
    // A small copy of the last picture stays on the canvas. A page that will not come back gives up the whole context.
    this._leave = e => { if (this.away) return; this.away = true; if (e.persisted && !this.lost) this._shrink(); this._clear(); if (e.persisted) this.gl.flush(); else this.renderer.forceContextLoss(); }; this._return = () => { if (!this.away) return; this.away = false; if (!this.gone && !this.gl.isContextLost()) this._rebuild(); };
    this.canvas.addEventListener('webglcontextlost', this._lost); this.canvas.addEventListener('webglcontextrestored', this._back); addEventListener('pagehide', this._leave); addEventListener('pageshow', this._return);
  }
  _shrink() {
    const p = this.pipe; if (!this.shownOnce || this.busy || !p.w || p.w * p.h < 5e5 || !this.canvas.clientWidth) return; const whole = makeTarget(p.w, p.h, { type: THREE.UnsignedByteType, filter: THREE.LinearFilter }), w = Math.ceil(p.w / 2), h = Math.ceil(p.h / 2);
    this._show(this.shown, whole); this.renderer.setSize(w, h, false); p.show(0, null, w, h, 1, whole); whole.dispose();
  }
  // Lets go of everything on the graphics chip. All of it can be made again from the arrays in memory.
  _clear() { if (this.lost) return; this.lost = true; this.age++; cancelAnimationFrame(this.raf); this.raf = 0; if (this.held) { this.held.picture?.dispose(); this.held.picture = null; } this._endFade(false); const gl = this.gl, young = gl.isContextLost() ? [] : this.renderer.info.programs.filter(p => p.program && !p.isReady()).map(p => p.program);
    if (young.length) gl.deleteProgram = p => { if (!young.includes(p)) Object.getPrototypeOf(gl).deleteProgram.call(gl, p); }; for (const x of [this.pipe, this.studio, this.noise, this.parts, this.screen]) x.dispose(); if (young.length) { delete gl.deleteProgram; bury(gl, young); } // see bury in util.js
  }
  // Makes it again, out of sight, until the whole model is there.
  _rebuild() { this.lost = false; this.pipe.restore(); this.noise.restore(); this.studio.restore(); this.parts.restore(); this._sized = null; this.phase = 'moving'; if (!this.held && this.shownOnce) { let free; const over = new Promise(r => { free = r; }); this.fade = { picture: null, over, free, ms: 0, hidden: 2, t0: 0 }; } this.resize(); this.touch(); }

  // ---------------------------------------------------------------- asking about the picture

  // x, y in CSS pixels from the canvas's top left corner. Parts fainter than 30% are looked through.
  pick(x, y) {
    if (this.lost || this.busy || this.held || !this.pipe.w) return null; const u = x / this.cssW, v = 1 - y / this.cssH; if (u < 0 || v < 0 || u > 1 || v > 1) return null; const cam = this.camera, p = this.pipe; cam.updateMatrixWorld(); this.parts.flow(); p.sort(this.section);
    const h = p.pickAt(cam, u, v, this.cssW, this.cssH); let id = h && this.parts.slots[h.index]?.id, point = h?.point ?? null;
    if (this.section) { const n = this.section.normal, d = new THREE.Vector3(u * 2 - 1, v * 2 - 1, 0.5).unproject(cam).sub(cam.position).normalize(), k = this.section.point.clone().sub(cam.position).dot(n) / d.dot(n); if (k > 0 && d.dot(n) < 0) { const q = cam.position.clone().addScaledVector(d, k), on = p.section.at(q); if (on && (!point || k < point.distanceTo(cam.position) + 1e-3)) { id = on.id; point = q; } } }
    return id != null && point ? { id, point } : null;
  }

  project(at) {
    const cam = this.camera, q = vec(at), w = this.cssW ?? 1, h = this.cssH ?? 1, m = new THREE.Matrix4().copy(cam.matrixWorld).invert(); cam.updateMatrixWorld(); const s = q.clone().applyMatrix4(m.copy(cam.matrixWorld).invert()), z = -s.z; s.applyMatrix4(cam.projectionMatrix); const x = (s.x * 0.5 + 0.5) * w, y = (0.5 - s.y * 0.5) * h, visible = z > 0 && x >= 0 && y >= 0 && x <= w && y <= h; let occluded = false;
    const n = this.section, D = this.pipe.depths; let out = !!n && q.clone().sub(n.point).dot(n.normal) > 0.05; if (out && !(this.pipe.wholes && D)) occluded = true; // in the part that was taken away: hidden, unless a part that was left whole is really there
    if (visible && D && !occluded) { const c = new THREE.Vector4(q.x, q.y, q.z, 1).applyMatrix4(D.vp), a = Math.floor((c.x / c.w * 0.5 + 0.5) * D.w), b = Math.floor((c.y / c.w * 0.5 + 0.5) * D.h); if (c.w > 0 && a >= 0 && b >= 0 && a < D.w && b < D.h) { const there = D.data[(b * D.w + a) * 4]; occluded = there < c.w - 0.25 - c.w * 0.003 || out && there > c.w + 0.6; } }
    return { x, y, visible, occluded };
  }

  // A finished picture at any size, with the current backdrop. The view on screen is left as it was.
  async snapshot(width = Math.round(this.cssW * 2), height = Math.round(this.cssH * 2)) {
    while (this.busy || this.held || this.fade) await (this.busy ?? (this.held ?? this.fade).over); if (this.lost || this.dead) throw new Error('snapshot: the graphics context is not available'); let free; this.busy = new Promise(r => { free = r; }); cancelAnimationFrame(this.raf); this.raf = 0;
    const p = this.pipe, cam = this.camera, q = this.governor.now, max = Math.min(this.renderer.capabilities.maxTextureSize, 8192), k = Math.min(1, max / width, max / height, Math.sqrt(1.7e7 / (width * height))), w = Math.max(16, Math.round(width * k)), h = Math.max(16, Math.round(height * k)), old = [p.w, p.h, cam.aspect]; let out;
    // a large picture is drawn in tiles with some overlap, so that it needs no more memory than the one on screen
    const U = p.U, edge = 96, room = Math.min(8.4e6, pixelsFor(this.memory, q.stillShadow)); let nx = 1, ny = 1; const wide = () => (nx > 1 ? Math.ceil(w / nx) + 2 * edge : w), high = () => (ny > 1 ? Math.ceil(h / ny) + 2 * edge : h); while (wide() * high() > room && nx * ny < 64) if (w / nx > h / ny) nx++; else ny++;
    let most = this._count(q), timed = false; const tw = wide(), th = high(), c = document.createElement('canvas'), g = (c.width = w, c.height = h, c.getContext('2d')), age = this.age, lost = () => { if (this.lost || this.dead || this.age !== age) throw new Error('snapshot: the graphics context was lost'); };
    try {
      while (!this.parts.flow(12)) { await pause(); lost(); } cam.aspect = w / h; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); p.resize(tw, th); p.sort(this.section); U.uRich.value = 1; out = makeTarget(tw, th, { type: THREE.UnsignedByteType }); const o = { lights: q.lights, aperture: this.aperture, focus: this._focusDistance() };
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x0 = i * Math.ceil(w / nx), y0 = j * Math.ceil(h / ny), x = nx > 1 ? x0 - edge : 0, y = ny > 1 ? y0 - edge : 0; p.tile = nx * ny > 1 ? { x, y, W: w, H: h } : null; p.histOK = false; p.steadyCount = 0; p.shadowSize(q.shadow); for (let n = 0; n < 10; n++) p.frame(cam, 1); p.shadowSize(q.stillShadow); p.count = 0;
        await passed(this.gl); lost(); const t = performance.now(); // the first tile shows how long a sample takes, and every tile gets the same number
        while (p.count < most) { // never more under way than a few samples
          for (let n = Math.max(1, Math.min(4, Math.floor(this.batch))); n > 0 && p.count < most; n--) p.sample(cam, o); await passed(this.gl); lost(); if (!timed && p.count >= 12) { timed = true; most = clamp(Math.floor(SAVING / (nx * ny) / ((performance.now() - t) / p.count)), Math.min(LEAST, most), most); }
        }
        U.uArea.value.set(x / w, y / h, tw / w, th / h); p.show(1, out, w, h); U.uArea.value.set(0, 0, 1, 1); const px = await p.read(out, tw, th, new Uint8Array(tw * th * 4)); lost(); if (!px) throw new Error('snapshot: the picture could not be read');
        const im = g.createImageData(tw, th); for (let y = 0; y < th; y++) im.data.set(px.subarray((th - 1 - y) * tw * 4, (th - y) * tw * 4), y * tw * 4); for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
        const iw = Math.min(Math.ceil(w / nx), w - x0), ih = Math.min(Math.ceil(h / ny), h - y0), sx = x0 - x, sy = th - (y0 - y) - ih; g.putImageData(im, x, h - y0 - ih - sy, sx, sy, iw, ih);
      }
      return await new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('snapshot: could not write the PNG'))), 'image/png'));
    } finally { out?.dispose(); p.tile = null; if (!this.dead) { p.resize(old[0], old[1]); cam.aspect = old[2]; cam.updateProjectionMatrix(); } this.busy = null; free(); if (!this.dead) this.touch(); }
  }

  on(name, fn) { const s = this.events[name]; if (!s) throw new Error(`on: unknown event "${name}"`); s.add(fn); return () => s.delete(fn); }
  _emit(name) { for (const f of this.events[name]) f(); }

  stats() {
    const a = this.gaps, mean = a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0, q = this.governor.now;
    return { gpu: this.gpuName, software: this.software, phase: this.held ? 'held' : this.phase, fps: mean ? Math.round(10000 / mean) / 10 : 0, samples: this.samples, samplesWanted: this._count(q), settleMs: Math.round(this.settleMs ?? 0), quality: this.quality, step: q.name, width: this.pipe.w, height: this.pipe.h, moveWidth: Math.round(this.pipe.w * this._scale(q)), chipMs: Math.round((this.cost ?? 0) * 10) / 10, sharpMs: Math.round(this.sharpMs ?? 0), drawn: this.pipe.drawn ?? 0, lighter: this.lighter.made, memory: this.memory, parts: this.parts.byId.size, triangles: Math.round(this.parts.triangles), draws: this.renderer.info.render.calls, ticks: this.count };
  }

  dispose() {
    if (this.dead) return; this.dead = true; cancelAnimationFrame(this.raf); this.lighter.dispose(); this._endFade(false); if (this.held) { this.held.picture?.dispose(); this.held.free(false); this.held = null; } this._ro?.disconnect(); document.removeEventListener('visibilitychange', this._seen); this.canvas.removeEventListener('webglcontextlost', this._lost); this.canvas.removeEventListener('webglcontextrestored', this._back); removeEventListener('pagehide', this._leave); removeEventListener('pageshow', this._return);
    this.controls.dispose(); this.pipe.dispose(); this.studio.dispose(); this.noise.dispose(); this.parts.dispose(); this.screen.dispose(); this.renderer.dispose(); for (const s of Object.values(this.events)) s.clear();
  }
}

export { TISSUES, LADDER };
