// pipeline.js: draws the picture. frame() is the quick version used while anything moves;
// sample() adds one offline-quality sample to the still picture; show() puts the result on screen.
import * as THREE from 'three';
import { HEAD, tissueVert, FADE } from './glsl/common.js';
import { surfaceVert, surfaceFrag } from './glsl/tissue.js';
import { aoFrag, lightFrag, mixFrag, steadyFrag, showFrag, copyDepthFrag, overlayFrag } from './glsl/light.js';
import { Section } from './section.js';
import { spread, USE } from './spread.js';
import { RangeMesh, TISSUES, STEPS, lightest, facesOf } from './parts.js';
import { Screen, makeTarget, setArea, passMaterial, halton, clamp, smooth } from './util.js';

// Each of these continues the shared vertex stage.
const depthVert = /* glsl */`
out float vSee; flat out vec2 vFade; out float vCut; out vec3 vAt;
void main(){ vec3 p = place(); int w = int(gState.w + 0.5), n = w >> 1; vSee = gState.x; if (n > 0) vSee *= ends(gPid, n, gAt); vFade = vec2(gState.z, gState.x < 0.999 || n > 0 ? partData(gPid, 6).w : 0.0); vCut = (w & 1) > 0 ? dot(uClip.xyz, p) + uClip.w : -1.0; vAt = p; }`;
const solidFrag = HEAD + 'out vec4 o; void main(){ o = vec4(0.0); }';
const maskFrag = HEAD + FADE + /* glsl */`
in float vSee; flat in vec2 vFade; in float vCut; in vec3 vAt; out vec4 o;
void main(){ if (vCut > 0.0) discard; if (faded(vSee, vFade.x, vFade.y, gl_FragCoord.xy)) discard; o = vec4(0.0); }`;
const overlayVert = /* glsl */`
out vec4 vTint; out float vMask; flat out int vCode; out float vCut;
void main(){ vec3 p = place(); vec4 t = partData(gPid, 1); int w = int(gState.w + 0.5), n = w >> 1; vTint = vec4(t.rgb, t.a * gState.x * (n > 0 ? ends(gPid, n, gAt) : 1.0)); vMask = aMisc.x; vCode = int(partData(gPid, 7).y + 0.5); vCut = (w & 1) > 0 ? dot(uClip.xyz, p) + uClip.w : -1.0; }`;
const pickVert = /* glsl */`
out float vSee; flat out float vId; out float vCut; out vec3 vAt;
void main(){ vec3 p = place(); int w = int(gState.w + 0.5), n = w >> 1; vSee = gState.x; if (n > 0) vSee *= ends(gPid, n, gAt); vId = float(gPid); vCut = (w & 1) > 0 ? dot(uClip.xyz, p) + uClip.w : -1.0; vAt = p; }`;
const pickFrag = HEAD + /* glsl */`
in float vSee; flat in float vId; in float vCut; in vec3 vAt; uniform float uSolid; out vec4 o;
void main(){ if (vCut > 0.0 || vSee < uSolid) discard; o = vec4(vAt, vId + 1.0); }`;

// Resolves to true when the graphics chip has done everything asked of it so far, false if the context went away.
export function passed(gl) {
  const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  return new Promise(done => { const look = () => { if (!s || gl.isContextLost()) return done(false); const k = gl.clientWaitSync(s, 0, 0); if (k === gl.TIMEOUT_EXPIRED) return setTimeout(look, 3); gl.deleteSync(s); done(k !== gl.WAIT_FAILED); }; setTimeout(look, 2); });
}

const raw = o => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, blending: THREE.NoBlending, ...o });
// Used when a tissue has no movement data, so the same program serves both kinds.
const NO_MOVE = { aDel: [0, 0, 0], aDelN: [0, 0, 0, 0] };

// One RangeMesh per tissue for each way of drawing depth: solid or see-through, one-sided or two-sided.
class DepthSet {
  constructor(group, mats) { this.group = group; this.mats = mats; this.sets = new Map(); }
  attach(b) { const m = this.mats.map(mat => { const r = new RangeMesh(b.geometry, mat); this.group.add(r); b.users.push(r); return r; }); this.sets.set(b, m); }
  // accept: which parts to draw. version(part): which of its lists, or nothing to take the one chosen for the camera.
  fill(accept, version) {
    for (const [b, m] of this.sets) {
      for (const r of m) r.clear();
      for (const p of b.parts) { if (p.show === 0 || !accept(p)) continue; m[(p.show === 1 ? 0 : 2) + (p.twoSided ? 1 : 0)].part(p, version ? version(p) : p.now); }
      for (const r of m) r.finish();
    }
  }
}

const BEHIND = 0.40; // how bright the tissue behind a scan cut is
const STEP = [0.7548776662, 0.5698402910, 0.8191725134, 0.6710436067]; // from one moving picture to the next
const FACE = 0.92; // how much light a cut face gets at least, see readingLight

export class Pipeline {
  // move: { glsl, uniforms }, a movement written by the page. See glsl/common.js.
  constructor(renderer, { parts, studio, noise, screen, move }) {
    Object.assign(this, { renderer, parts, studio, noise, screen, move }); this.tile = null; const vert = this.vert = tissueVert(move?.glsl);
    const gl = this.gl = renderer.getContext();
    this.canFloat = !!gl.getExtension('EXT_color_buffer_float'); this.canBlend = !!gl.getExtension('EXT_float_blend'); gl.getExtension('OES_texture_float_linear');
    const m4 = () => ({ value: new THREE.Matrix4() }), v2 = (x = 1, y = 1) => ({ value: new THREE.Vector2(x, y) }), v3 = () => ({ value: new THREE.Vector3() }), v4 = () => ({ value: new THREE.Vector4() }), tex = () => ({ value: null }), num = (x = 0) => ({ value: x });
    this.U = {
      uPart: { value: parts.tex }, uEnds: { value: parts.endTex }, uVP: m4(), uClip: v4(), uInvVP: m4(), uFlatVP: m4(), uPrevVP: m4(), uView: m4(), uCam: v3(), uRes: v2(), uNF: v4(), uProj: v4(), uArea: { value: new THREE.Vector4(0, 0, 1, 1) }, uFrame: num(), uRnd: { value: new Float32Array(16) }, uBlue: { value: noise.blue },
      uGrad: { value: noise.grad }, uCell: { value: noise.cell }, uTone: { value: noise.tone }, uRich: num(1), uFib: { value: noise.fib }, uLod: num(), uShVP: m4(), uShM: { value: [new THREE.Matrix4(), new THREE.Matrix4()] }, uShI: { value: [new THREE.Vector4(), new THREE.Vector4()] },
      uLDir: { value: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, 0)] }, uLCol: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uLights: num(2), uSH: { value: studio.sh }, uFace: v4(), uEnvRot: { value: new THREE.Matrix3() }, tEnv: { value: studio.env.texture },
      tDepth: tex(), tG0: tex(), tG1: tex(), tG2: tex(), tG3: tex(), tAO: tex(), tShadow: tex(), tPrev: tex(), uPrev: v3(), tD: tex(), tS: tex(), tCur: tex(), tHist: tex(), uHistScale: v2(), uHistRes: v2(), uKeep: num(),
      uRadius: num(2.4), tMove: tex(), tStill: tex(), uStillN: num(1), uBlend: num(), uSharp: num(0.35), uExposure: num(1), uMoveScale: v2(), uMoveRes: v2(), uOut: v2(), uMid: v3(), uEdge: v3(), uOld: num(), tOld: tex(), uSmall: v2(), uSolid: num(0.3), tStain: tex(), uStains: num(), uBehind: num(), uGreyIn: { value: new Float32Array(33) }
    };
    const U = this.U, vis = { uPart: U.uPart, uEnds: U.uEnds, uClip: U.uClip, uBlue: U.uBlue, uFrame: U.uFrame, ...move?.uniforms };
    const depth = vp => [[0, 0], [0, 2], [1, 0], [1, 2]].map(([mask, side]) => { const m = raw({ vertexShader: vert + depthVert, fragmentShader: mask ? maskFrag : solidFrag, uniforms: { ...vis, uVP: vp }, side, colorWrite: false, depthFunc: THREE.LessDepth }); m.defaultAttributeValues = NO_MOVE; return m; });
    this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = false; this.depthGroup = new THREE.Group(); this.colourGroup = new THREE.Group(); this.section = new Section(renderer, { parts, noise, screen, U }); this.scene.add(this.depthGroup, this.section.group, this.colourGroup); // depth, cut faces, colour
    this.overScene = new THREE.Scene(); this.overScene.matrixWorldAutoUpdate = false; this.overs = new Map();
    this.shScene = new THREE.Scene(); this.shScene.matrixWorldAutoUpdate = false; this.pickScene = new THREE.Scene(); this.pickScene.matrixWorldAutoUpdate = false;
    this.camDepth = new DepthSet(this.depthGroup, depth(U.uVP)); this.lightDepth = new DepthSet(this.shScene, depth(U.uShVP));
    this.pickMat = raw({ vertexShader: vert + pickVert, fragmentShader: pickFrag, uniforms: { ...vis, uVP: U.uVP, uSolid: U.uSolid }, side: THREE.DoubleSide }); this.pickMat.defaultAttributeValues = NO_MOVE;
    this.colour = new Map(); this.colourMats = new Map(); this.picks = new Map();
    const use = (f, names, extra) => passMaterial(f, Object.fromEntries(names.split(' ').map(n => [n, U[n]])), extra);
    const D = 'tDepth uInvVP uRes uNF', R = 'uBlue uRnd', L = 'tG0 tG1 tG2 tG3 tAO tPrev uPrev tEnv uEnvRot uCam uVP uSH uLDir uLCol uLights uFace tShadow uShM uShI uGreyIn';
    this.mAO = use(aoFrag, `${D} ${R} tG1 uView uRadius uProj`); this.mLight = use(lightFrag(false), `${D} ${R} ${L}`); this.mLightStill = use(lightFrag(true), `${D} ${R} ${L}`);
    this.mMix = use(mixFrag(false), `${D} ${R} tD tS tG0 tG2 tStain uStains uBehind`); const add = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true };
    this.mMixStill = use(mixFrag(true), `${D} ${R} tD tS tG0 tG2 tStain uStains uBehind`, add); this.mSteady = use(steadyFrag, `${D} tCur tHist uPrevVP uFlatVP uHistScale uHistRes uKeep`);
    this.mShow = use(showFrag, 'tMove tStill uBlue uStillN uBlend uSharp uExposure uMoveScale uMoveRes uOut uMid uEdge uOld tOld uArea'); this.mSmall = use(copyDepthFrag, `${D} uSmall`); this.mKeep = use(HEAD + 'uniform sampler2D tCur; uniform float uStillN; out vec4 o; void main(){ o = texelFetch(tCur, ivec2(gl_FragCoord.xy), 0) / uStillN; }', 'tCur uStillN');
    const keep = { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true };
    this.overMat = raw({ vertexShader: vert + overlayVert, fragmentShader: overlayFrag, uniforms: { ...vis, uVP: U.uVP, tDepth: U.tDepth, uInvVP: U.uInvVP, uRes: U.uRes, uNF: U.uNF, tG2: U.tG2 }, side: THREE.DoubleSide, depthTest: false, depthWrite: false, ...keep }); this.overMat.defaultAttributeValues = NO_MOVE;
    parts.onBatch = b => this._attach(b);
    this.eye = new THREE.Camera(); this.w = this.h = 0; this.steadyCount = 0; this.count = 0; this.shSize = 0; this.lightCam = { x: new THREE.Vector3(), y: new THREE.Vector3() };
    this.pickRT = makeTarget(1, 1, { type: THREE.FloatType, depth: 'plain' });
  }

  _attach(b) {
    if (b.tissue === 'overlay') { const m = new RangeMesh(b.geometry, this.overMat); this.overScene.add(m); b.users.push(m); this.overs.set(b, m); return; }
    this.camDepth.attach(b); this.lightDepth.attach(b);
    let mat = this.colourMats.get(b.tissue); if (!mat) { const U = this.U; mat = raw({ vertexShader: surfaceVert(this.vert, !!this.move), fragmentShader: surfaceFrag(b.tissue, TISSUES.indexOf(b.tissue), !!this.move), uniforms: { ...this.move?.uniforms, uPart: U.uPart, uVP: U.uVP, uClip: U.uClip, uGrad: U.uGrad, uCell: U.uCell, uTone: U.uTone, uRich: U.uRich, uFib: U.uFib, uLod: U.uLod, uBehind: U.uBehind }, side: THREE.DoubleSide, depthFunc: THREE.EqualDepth, depthWrite: false }); mat.defaultAttributeValues = NO_MOVE; this.colourMats.set(b.tissue, mat); }
    const c = new RangeMesh(b.geometry, mat), k = new RangeMesh(b.geometry, this.pickMat); this.colourGroup.add(c); this.pickScene.add(k); b.users.push(c, k); this.colour.set(b, c); this.picks.set(b, k);
  }

  // Everything that depends on the size of the picture.
  resize(w, h) {
    if (w === this.w && h === this.h) return; this.freeTargets(); this.w = w; this.h = h; this.histOK = false; const H = THREE.HalfFloatType, B = THREE.UnsignedByteType;
    this.G = makeTarget(w, h, { count: 4, depth: 'stencil', types: [B, H, B, B] }); this.L = makeTarget(w, h, { count: 2 }); this.cur = makeTarget(w, h);
    this.hist = [0, 1].map(() => makeTarget(w, h, { filter: THREE.LinearFilter })); this.ao = makeTarget(Math.ceil(w / 2), Math.ceil(h / 2), { format: THREE.RGFormat });
    this.small = makeTarget(Math.max(1, Math.round(w / 12)), Math.max(1, Math.round(h / 12)), { type: this.canFloat ? THREE.FloatType : H });
    this.steadyCount = 0; this.count = 0;
  }
  freeTargets() { for (const k of ['G', 'L', 'cur', 'ao', 'accum', 'final', 'small', 'stains']) { this[k]?.dispose(); this[k] = null; } this.hist?.forEach(t => t.dispose()); this.w = this.h = 0; }

  shadowSize(n) { if (this.shSize === n) return; this.shadow?.dispose(); this.shSize = n; this.shadow = makeTarget(n * 2, n, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depth: 'plain' }); this.U.tShadow.value = this.shadow.depthTexture; }

  // Works out which parts are visible and how each should be drawn. clip: plane or null. Its spare list names parts that stay whole.
  sort(clip) {
    const spare = clip?.spare, whole = p => p.uncut || spare?.has(p.id) || p.overlay && spare?.has(p.on); this.wholes = false;
    this.U.uClip.value.set(0, 0, 0, -1); if (clip) this.U.uClip.value.set(clip.normal.x, clip.normal.y, clip.normal.z, -clip.normal.dot(clip.point)); this.clip = clip; const n = clip?.normal; this.visible = []; this.overlays = 0; for (const m of this.overs.values()) m.clear();
    for (const p of this.parts.each()) {
      if (!p.ready) { p.show = 0; p.cut = false; continue; }
      if (p.overlay) { this.parts.putAt(p, 0, 3, (clip && !whole(p) ? 1 : 0) + 2 * p.ends); if (p.opacity > 0.002 && p.tint && p.tint[3] > 0.002) { this.overs.get(p.batch).push(p.iStart, p.iCount); this.overlays++; } continue; }
      p.show = p.opacity <= 0.002 ? 0 : p.opacity >= 0.998 && !p.ends ? 1 : 2; p.twoSided = !p.closed; p.cut = false; let on = 0;
      if (clip && p.show && whole(p)) this.wholes = true; else if (clip && p.show) { const c = p.box, r = 0.5 * (Math.abs(n.x) * (c.max.x - c.min.x) + Math.abs(n.y) * (c.max.y - c.min.y) + Math.abs(n.z) * (c.max.z - c.min.z)), d = n.x * ((c.max.x + c.min.x) / 2 - clip.point.x) + n.y * ((c.max.y + c.min.y) / 2 - clip.point.y) + n.z * ((c.max.z + c.min.z) / 2 - clip.point.z); if (d - r > 0) p.show = 0; else if (d + r > 0) { on = 1; p.cut = true; p.twoSided = true; p.show = 2; } }
      this.parts.putAt(p, 0, 3, on + 2 * p.ends); if (p.show) this.visible.push(p);
    }
    for (const m of this.overs.values()) m.finish(); this.section.set(clip); this.section.update(this.visible); this.U.uMri.value = clip?.style === 'mri' ? 1 : 0; this.U.uBehind.value = clip?.style === 'mri' && clip.behind !== 'colour' ? BEHIND : 0;
  }

  // Hands out the fading steps: half-faded parts that lie over each other on screen never share one, as far as eight steps
  // go round. After that, parts from different groups do, which mixes a little less evenly.
  spread() {
    const m = this.U.uFlatVP.value.elements, seen = [], slots = STEPS.length * 3, bad = new Float32Array(slots);
    for (const p of this.visible) {
      if (p.opacity >= 0.999 && !p.ends || !this.frustum.intersectsSphere(p.sphere)) continue; const a = p.box.min, b = p.box.max; let x0 = 1, y0 = 1, x1 = -1, y1 = -1;
      for (let i = 0; i < 8; i++) { const x = i & 1 ? a.x : b.x, y = i & 2 ? a.y : b.y, z = i & 4 ? a.z : b.z, w = m[3] * x + m[7] * y + m[11] * z + m[15]; if (w < 1e-3) { x0 = y0 = -1; x1 = y1 = 1; break; } const u = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, v = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
      x0 = Math.max(x0, -1); y0 = Math.max(y0, -1); x1 = Math.min(x1, 1); y1 = Math.min(y1, 1); if (x1 > x0 && y1 > y0) seen.push({ p, x0, y0, x1, y1, size: (x1 - x0) * (y1 - y0), slot: 0 });
    }
    seen.sort((a, b) => b.size - a.size || a.p.index - b.p.index);
    for (let i = 0; i < seen.length; i++) {
      const e = seen[i]; for (let s = 0; s < slots; s++) bad[s] = (s >> 3) * 1e-6 + (s - e.p.index & 7) * 1e-9;
      for (let j = 0; j < i; j++) { const o = seen[j], w = Math.min(e.x1, o.x1) - Math.max(e.x0, o.x0), h = Math.min(e.y1, o.y1) - Math.max(e.y0, o.y0); if (!(w > 0 && h > 0)) continue; const area = w * h, g = o.slot >> 3; for (let s = 0; s < slots; s++) bad[s] += s === o.slot ? area * 100 : s >> 3 === g ? 0 : area; }
      let best = 0; for (let s = 1; s < slots; s++) if (bad[s] < bad[best]) best = s; e.slot = best; this.parts.putAt(e.p, 6, 3, (best >> 3) + STEPS[best & 7]);
    }
  }

  // Camera for one picture. jitter in pixels, lens offset in cm. With this.tile = { x, y, W, H } the picture is only that corner of a larger one.
  view(cam, w, h, { jx = 0, jy = 0, lx = 0, ly = 0, focus = 50 } = {}) {
    const U = this.U, f = this.frustum ??= new THREE.Frustum(), tan = Math.tan(cam.fov * Math.PI / 360), asp = w / h; let near = 1e9, far = 0; const e = cam.matrixWorld.elements, dir = this._d ??= new THREE.Vector3(); dir.set(-e[8], -e[9], -e[10]).normalize(); const pos = this._p ??= new THREE.Vector3(); pos.setFromMatrixPosition(cam.matrixWorld);
    for (const p of this.visible) { const s = p.sphere, z = (s.center.x - pos.x) * dir.x + (s.center.y - pos.y) * dir.y + (s.center.z - pos.z) * dir.z; near = Math.min(near, z - s.radius); far = Math.max(far, z + s.radius); }
    near = clamp(near * 0.98, 0.25, 1e4); far = Math.max(near + 1, far * 1.02 + 0.5); if (!this.visible.length) { near = 1; far = 100; } this.near = near; this.far = far;
    const P = this._P ??= new THREE.Matrix4(), V = this._V ??= new THREE.Matrix4(), T = this.tile, tx = tan * (T ? T.W / T.H : asp), x0 = T ? (2 * T.x / T.W - 1) * tx : -tx, x1 = T ? (2 * (T.x + w) / T.W - 1) * tx : tx, y0 = T ? (2 * T.y / T.H - 1) * tan : -tan, y1 = T ? (2 * (T.y + h) / T.H - 1) * tan : tan, make = (jx, jy, lx, ly) => { P.makePerspective(x0 * near, x1 * near, y1 * near, y0 * near, near, far); const a = P.elements; a[8] += 2 * jx / w - a[0] * lx / focus; a[9] += 2 * jy / h - a[5] * ly / focus; V.copy(cam.matrixWorld); if (lx || ly) V.elements[12] += e[0] * lx + e[4] * ly, V.elements[13] += e[1] * lx + e[5] * ly, V.elements[14] += e[2] * lx + e[6] * ly; const at = V.elements; this._eye = [at[12], at[13], at[14]]; V.invert(); return P; };
    make(0, 0, 0, 0); U.uFlatVP.value.multiplyMatrices(P, V); f.setFromProjectionMatrix(U.uFlatVP.value);
    make(jx, jy, lx, ly); U.uVP.value.multiplyMatrices(P, V); U.uInvVP.value.copy(U.uVP.value).invert(); U.uView.value.copy(V); U.uCam.value.fromArray(this._eye); U.uRes.value.set(w, h); U.uNF.value.set(near, far, (y1 - y0) / h, 0); U.uProj.value.set((x1 - x0) / 2, (y1 - y0) / 2, (x1 + x0) / 2, (y1 + y0) / 2); this.tan = tan; this.aspect = T ? T.W / T.H : asp; this.camPos = pos; this.camDir = dir;
  }

  // Chooses the version of every part. allow: how many working pixels a lighter version may stray, 0 for whole parts only.
  // versions: how many of them may be used, 1 or 2. most: the number of triangles aimed for; where there are more, parts may
  // stray a few more pixels, but never further than their versions do.
  detail({ allow = 0, versions = 1, most = Infinity } = {}) {
    const list = this.visible, px = this.U.uNF.value.z, seen = []; for (const p of list) { p.now = -1; if (this.frustum.intersectsSphere(p.sphere)) seen.push(p); } this.versions = allow ? versions : 1; let n = 0;
    if (!allow) for (const p of seen) n += p.iCount / 3; else { for (const p of seen) p.cm = Math.max(this.near, p.box.distanceToPoint(this.camPos)) * px; let a = Math.max(allow, Math.min((this.allow || 0) * 0.85, allow * 4)); for (;; a *= 1.3) { n = 0; for (const p of seen) { p.now = lightest(p, p.cm * a, versions); n += facesOf(p, p.now); } if (n <= most || a > allow * 4) break; } this.allow = a; }
    this.drawn = Math.round(n);
  }

  cull() { const f = this.frustum, ok = p => f.intersectsSphere(p.sphere); this.camDepth.fill(ok); for (const [b, m] of this.colour) { m.clear(); for (const p of b.parts) if (p.show && ok(p)) m.part(p, p.now); m.finish(); } }

  // Turns the studio so its lights keep the same place around the camera, as if the specimen sat on a turntable. Seen from
  // high above or below it tips with the camera too, so a slice across the neck is lit as well as one down its middle.
  // If the view has its own up direction, all of this happens round that one: the light still falls from the top of the picture.
  turn(cam, yaw = -40, tilt = 16) {
    const e = cam.matrixWorld.elements, V = THREE.Vector3, q = (this._q ??= new THREE.Quaternion()).setFromUnitVectors(cam.up, this._Y ??= new V(0, 1, 0)), R = (this._R ??= new V()).set(e[0], e[1], e[2]).applyQuaternion(q), B = (this._B ??= new V()).set(e[8], e[9], e[10]).applyQuaternion(q), az = Math.atan2(-R.z, R.x), k = this.studio.keys[0]?.dir, own = k ? Math.atan2(k.x, k.z) : 0, m = this._m ??= new THREE.Matrix4(), t = this._t ??= new THREE.Matrix4(), height = Math.asin(clamp(B.y / B.length(), -1, 1)), deg = Math.PI / 180;
    m.makeRotationY(own - (az + yaw * deg)); t.makeRotationAxis((this._ax ??= new THREE.Vector3()).set(Math.cos(az), 0, -Math.sin(az)), tilt * deg + height * smooth(25 * deg, 75 * deg, Math.abs(height))); m.multiply(t).multiply(t.makeRotationFromQuaternion(q)); this.U.uEnvRot.value.setFromMatrix4(m); this.envInv = (this._i ??= new THREE.Matrix4()).copy(m).transpose(); if (this.section.plane) this.readingLight(cam);
  }

  // A cut face can lie turned away from the studio's lamps and would then be too dark to read. This works out how much light it
  // gets, and tops it up to FACE (1 is a white card in full light) with a lamp of its own that reaches nothing else.
  readingLight(cam) {
    const N = this.section.N, n = (this._fn ??= new THREE.Vector3()).copy(N).applyMatrix4(this._m), h = this.studio.sh, l = v => 0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z; let E = l(h[0]) + l(h[1]) * n.y + l(h[2]) * n.z + l(h[3]) * n.x + l(h[4]) * n.x * n.y + l(h[5]) * n.y * n.z + l(h[6]) * (3 * n.z * n.z - 1) + l(h[7]) * n.x * n.z + l(h[8]) * (n.x * n.x - n.y * n.y);
    for (const k of this.studio.keys) E += l(k.colour) * Math.max(0, n.dot(k.dir)); const e = cam.matrixWorld.elements, d = (this._fd ??= new THREE.Vector3()).set(e[4] - e[0], e[5] - e[1], e[6] - e[2]); d.addScaledVector(N, -d.dot(N)); if (d.lengthSq() > 1e-6) d.normalize(); d.multiplyScalar(0.45).add(N).normalize();
    this.faceLight = E; this.U.uFace.value.set(d.x, d.y, d.z, Math.max(0, FACE - E) / d.dot(N));
  }

  // One shadow map, fitted to what the camera can see. k picks the left or right half of the shared picture.
  shade(k, dirStudio, colour, size) {
    const U = this.U, L = U.uLDir.value[k].copy(dirStudio).transformDirection(this.envInv), X = this.lightCam.x, Y = this.lightCam.y, n = this.shSize; X.set(Math.abs(L.y) > 0.95 ? 1 : 0, Math.abs(L.y) > 0.95 ? 0 : 1, 0).cross(L).normalize(); Y.copy(L).cross(X).normalize(); U.uLCol.value[k].copy(colour);
    // region: the part of the view that holds visible tissue
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; const c = this._c ??= new THREE.Vector3(), e = U.uFlatVP.value, inv = (this._iv ??= new THREE.Matrix4()).copy(e).invert();
    let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9; for (const p of this.visible) { if (!this.frustum.intersectsSphere(p.sphere)) continue; const s = p.sphere, x = s.center.dot(X), y = s.center.dot(Y); a0 = Math.min(a0, x - s.radius); a1 = Math.max(a1, x + s.radius); b0 = Math.min(b0, y - s.radius); b1 = Math.max(b1, y + s.radius); }
    const zf = this.fitFar ?? 1; for (let i = 0; i < 8; i++) { c.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? zf : -1).applyMatrix4(inv); const x = c.dot(X), y = c.dot(Y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    x0 = Math.max(x0, a0); x1 = Math.min(x1, a1); y0 = Math.max(y0, b0); y1 = Math.min(y1, b1); if (!(x1 > x0 && y1 > y0)) { x0 = y0 = -1; x1 = y1 = 1; } const pad = (x1 - x0 + y1 - y0) * 0.02 + 0.3; x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const reach = p => { const s = p.sphere, x = s.center.dot(X), y = s.center.dot(Y); return x + s.radius > x0 && x - s.radius < x1 && y + s.radius > y0 && y - s.radius < y1; };
    for (const p of this.visible) if (reach(p)) { const z = p.sphere.center.dot(L); z0 = Math.min(z0, z - p.sphere.radius); z1 = Math.max(z1, z + p.sphere.radius); } if (z1 < z0) { z0 = -1; z1 = 1; } z0 -= 0.2; z1 += 0.2;
    const sx = 2 / (x1 - x0), sy = 2 / (y1 - y0), sz = -2 / (z1 - z0), tx = -(x1 + x0) / (x1 - x0), ty = -(y1 + y0) / (y1 - y0), tz = (z1 + z0) / (z1 - z0), M = U.uShVP.value; // depth 0 nearest the light
    M.set(X.x * sx, X.y * sx, X.z * sx, tx, Y.x * sy, Y.y * sy, Y.z * sy, ty, L.x * sz, L.y * sz, L.z * sz, tz, 0, 0, 0, 1);
    U.uShM.value[k].set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(M); U.uShI.value[k].set(Math.max(x1 - x0, y1 - y0) / n, z1 - z0, size, 1 / n);
    const stray = Math.max(x1 - x0, y1 - y0) / n * (this.moving ? 0.7 : 0.35); this.lightDepth.fill(reach, p => lightest(p, stray, this.versions)); const rt = this.shadow; rt.viewport.set(k * n, 0, n, n); rt.scissor.set(k * n, 0, n, n); rt.scissorTest = true; this.renderer.setRenderTarget(rt); this.renderer.clear(false, true, false); this.renderer.render(this.shScene, this.eye);
  }

  surfaces(w, h) {
    const U = this.U, G = this.G, r = this.renderer; setArea(G, w, h); r.setRenderTarget(G); r.setClearColor(0x000000, 0); r.clear(true, true, true); r.render(this.scene, this.eye);
    U.tDepth.value = G.depthTexture; [U.tG0.value, U.tG1.value, U.tG2.value, U.tG3.value] = G.textures; U.uStains.value = this.overlays ? 1 : 0;
    if (this.overlays) { this.stains ??= makeTarget(this.w, this.h, { type: THREE.UnsignedByteType }); setArea(this.stains, w, h); r.setRenderTarget(this.stains); r.clear(true, false, false); r.render(this.overScene, this.eye); U.tStain.value = this.stains.texture; }
  }

  // The camera must be in place before the cut faces are drawn: their distance map follows what is in view.
  cutFaces(cam) { const s = this.section; if (!s.plane) return; const p = this._p, side = (p.x - s.O.x) * s.N.x + (p.y - s.O.y) * s.N.y + (p.z - s.O.z) * s.N.z; s.group.visible = side > 0 && s.sets?.length > 0; if (s.group.visible) s.field(cam); }

  // Small copy of the depth for deciding which labels are hidden. Arrives a moment later, without stalling the page.
  async depthMap(cam) {
    if (this.reading || !this.w) return false; this.reading = true; const U = this.U, t = this.small, w = t.width, h = t.height; U.uSmall.value.set(w, h); this.screen.draw(this.mSmall, t); const vp = U.uFlatVP.value.clone(), data = await this.read(t, w, h, new Float32Array(w * h * 4)); this.reading = false; if (!data) return false; this.depths = { data, w, h, vp }; void cam; return true;
  }

  // Copies a target's numbers back once the chip gets there. three.js has this too, but asks the chip a question first, which stops the page.
  async read(target, w, h, out) {
    const gl = this.gl, r = this.renderer, b = gl.createBuffer(), float = out instanceof Float32Array; r.setRenderTarget(target); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, out.byteLength, gl.STREAM_READ); gl.readPixels(0, 0, w, h, gl.RGBA, float ? gl.FLOAT : gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const done = await passed(gl); if (done) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); } gl.deleteBuffer(b); return done ? out : null;
  }

  // Quick picture. scale: working size as a fraction of the full size.
  // detail: see detail().
  // fresh: the older, coarser picture should give way quickly.
  frame(cam, scale, detail, fresh = false) {
    const U = this.U, w = Math.max(16, Math.round(this.w * scale)), h = Math.max(16, Math.round(this.h * scale)), n = this.frameNo = (this.frameNo ?? 0) + 1, i = n % 16 + 1, same = this.lastW === w && this.lastH === h; U.uFrame.value = n % 1024; for (let k = 0; k < 16; k++) U.uRnd.value[k] = n % 1024 * STEP[k & 3] % 1; U.uLod.value = -0.35;
    this.view(cam, w, h, { jx: halton(i, 2) - 0.5, jy: halton(i, 3) - 0.5 }); if (n % 30 === 1) this.spread(); this.turn(cam, this.yaw, this.tilt); this.moving = true; this.detail(detail); this.cull(); this.cutFaces(cam); U.uLights.value = Math.min(2, this.studio.keys.length);
    this.studio.keys.slice(0, 2).forEach((k, j) => this.shade(j, k.dir, k.colour, Math.tan(k.size)));
    this.surfaces(w, h);
    const ao = this.ao; setArea(ao, w >> 1, h >> 1); this.screen.draw(this.mAO, ao); U.tAO.value = ao.texture;
    setArea(this.L, w, h); this.screen.draw(this.mLight, this.L); [U.tD.value, U.tS.value] = this.L.textures;
    setArea(this.cur, w, h); this.screen.draw(this.mMix, this.cur);
    const [a, b] = this.hist, moved = !this._last || !this._last.equals(U.uFlatVP.value) || !same; this.steadyCount = fresh ? 0 : moved || this.dirty ? Math.min(this.steadyCount, 8) + 1 : this.steadyCount + 1; this.dirty = false;
    U.tCur.value = this.cur.texture; U.tHist.value = a.texture; U.uKeep.value = !this.histOK ? 0 : fresh ? 0.2 : Math.min(moved ? 0.9 : 0.965, 1 - 1 / (this.steadyCount + 1)); U.uHistRes.value.set(this.lastW || w, this.lastH || h); U.uHistScale.value.set((this.lastW || w) / this.w, (this.lastH || h) / this.h); if (!this.histOK) U.uPrevVP.value.copy(U.uFlatVP.value);
    setArea(b, w, h); this.screen.draw(this.mSteady, b); this.hist = [b, a]; this.histOK = true; U.uPrevVP.value.copy(U.uFlatVP.value); (this._last ??= new THREE.Matrix4()).copy(U.uFlatVP.value); this.lastW = w; this.lastH = h; U.tMove.value = b.texture; U.uMoveScale.value.set(w / this.w, h / this.h); U.uMoveRes.value.set(w, h); this.count = 0;
  }

  // One sample of the still picture.
  sample(cam, { lights = 2, aperture = 0, focus = 50 } = {}) {
    const U = this.U, w = this.w, h = this.h, r = this.renderer, i = this.count; if (i === 0) { this.final?.dispose(); this.final = null; this.accum ??= makeTarget(w, h, { type: this.canFloat && this.canBlend ? THREE.FloatType : THREE.HalfFloatType }); setArea(this.accum, w, h); r.setRenderTarget(this.accum); r.setClearColor(0x000000, 0); r.clear(true, false, false); }
    const at = d => spread(i, d), g = v => { v = v * 2 - 1; return Math.sign(v) * (1 - Math.sqrt(1 - Math.abs(v))) * 1.0; }, q = at(USE.lens + 1), rr = aperture * 0.5 * Math.sqrt(at(USE.lens)); for (let k = 0; k < 16; k++) U.uRnd.value[k] = at(k); // triangle-shaped pixel filter; even disc for the lens
    U.uFrame.value = i; U.uLod.value = -1.0; this.view(cam, w, h, { jx: g(at(USE.pixel)), jy: g(at(USE.pixel + 1)), lx: rr * Math.cos(q * 6.2832), ly: rr * Math.sin(q * 6.2832), focus }); if (i === 0) this.spread(); this.detail(); this.turn(cam, this.yaw, this.tilt); this.moving = false; this.cull(); this.cutFaces(cam); U.uLights.value = lights; const own = i >= 3, m = U.uMoveScale.value; U.tPrev.value = (own ? this.accum : this.hist[0]).texture; U.uPrev.value.set(own ? 1 : m.x, own ? 1 : m.y, own ? 1 / i : 1); // after a few samples the light bounced from nearby tissue comes from the new picture, so nothing of an older pose stays behind
    for (let k = 0; k < lights; k++) { const s = this.studio.pickDir(spread(i * lights + k, USE.light), spread(i * lights + k, USE.light + 1)); this.shade(k, s.dir, (this._lc ??= new THREE.Vector3()).copy(s.colour).multiplyScalar(1 / lights), 0); }
    this.surfaces(w, h); setArea(this.L, w, h); this.screen.draw(this.mLightStill, this.L); [U.tD.value, U.tS.value] = this.L.textures;
    setArea(this.accum, w, h); this.screen.draw(this.mMixStill, this.accum); this.count++;
  }

  // The picture is finished. On a machine with little memory the large buffer it was added up in makes way for a small copy.
  finish(lean) { if (!lean || !this.accum || !this.count) return; this.final = makeTarget(this.w, this.h); this.U.tCur.value = this.accum.texture; this.U.uStillN.value = this.count; this.screen.draw(this.mKeep, this.final); this.accum.dispose(); this.accum = null; }

  show(blend, target = null, w = this.w, h = this.h, old = 0, picture = null) { const U = this.U; U.uOld.value = picture ? old : 0; U.tOld.value = picture?.texture ?? null; U.tStill.value = (this.final ?? this.accum)?.texture ?? null; U.uStillN.value = this.final ? 1 : Math.max(1, this.count); if (!U.tStill.value) blend = 0; U.uBlend.value = blend; U.uOut.value.set(w, h); this.screen.draw(this.mShow, target); }

  // What is under one pixel: part number and position. x, y run 0-1 from the lower left.
  pickAt(cam, x, y, w, h, solid = 0.3) {
    const U = this.U; this.view(cam, w, h); const m = this._pk ??= new THREE.Matrix4(); m.set(w, 0, 0, -(2 * x - 1) * w, 0, h, 0, -(2 * y - 1) * h, 0, 0, 1, 0, 0, 0, 0, 1); U.uVP.value.premultiply(m); U.uSolid.value = solid; const near = (this._pf ??= new THREE.Frustum()).setFromProjectionMatrix(U.uVP.value);
    for (const [b, k] of this.picks) { k.clear(); for (const p of b.parts) if (p.show && !p.overlay && near.intersectsSphere(p.sphere)) k.push(p.iStart, p.iCount); k.finish(); }
    const r = this.renderer, o = new Float32Array(4); r.setRenderTarget(this.pickRT); r.setClearColor(0, 0); r.clear(true, true, false); r.render(this.pickScene, this.eye); r.readRenderTargetPixels(this.pickRT, 0, 0, 1, 1, o); return o[3] > 0.5 ? { index: Math.round(o[3]) - 1, point: new THREE.Vector3(o[0], o[1], o[2]) } : null;
  }

  restore() { const gl = this.gl; for (const e of ['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear']) gl.getExtension(e); this.histOK = false; this.count = 0; this.dirty = true; this.depths = null; this.reading = false; this.section.restore(); }
  dispose() { this.freeTargets(); this.shadow?.dispose(); this.pickRT.dispose(); this.section.dispose(); for (const m of [this.overMat, this.mAO, this.mLight, this.mLightStill, this.mMix, this.mMixStill, this.mSteady, this.mShow, this.mSmall, this.mKeep, this.pickMat, ...this.camDepth.mats, ...this.lightDepth.mats, ...this.colourMats.values()]) m.dispose(); }
}
