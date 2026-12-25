// section.js: the movable cut. Works out where the plane crosses each part, fills the cut faces, and keeps a
// map of the distance to the nearest outline, which the interior shading uses for rims, walls and sheaths.
import * as THREE from 'three';
import { HEAD } from './glsl/common.js';
import { interiorVert, interiorFrag, fanVert } from './glsl/interior.js';
import { RangeMesh, TISSUES, normalsFor, pushOf } from './parts.js';
import { passMaterial, makeTarget } from './util.js';

// Where two parts overlap on the cut, the one with the higher number is drawn, and of two with the same number the smaller.
const PRIORITY = { artery: 15, vein: 14, nerve: 13, cord: 12, dura: 11, disc: 10, cartilage: 9, bone: 8, tendon: 7, ligament: 6, retinaculum: 5, capsule: 4, bursa: 3, gland: 2.5, muscle: 2, fat: 1, skin: 0, mucosa: 8.5 };
const FIELD = 1024, REACH = 1.6; // size of the distance map, and how far it measures (cm)
const MARKS = 96, CELL = 32; // the marks of one part (affected, tendon): points taken from its own outline, and the size of the small map made from them
const ROUND = { artery: 0.02, vein: 0.02, mucosa: 0.02, tendon: 0.015, nerve: 0.01, muscle: 0.02, gland: 0.02, fat: 0.02, skin: 0.05 }, FINE = 0.0005; // round parts, and how far their outline may move away from the flat triangles; how far it may stray from a true curve (cm)
const HOLLOW = { artery: 128, vein: 64, mucosa: 64 }, BITS = 6; // stencil: six bits for the faces, one for the hollows of arteries, one for those of veins and airway
const BLOCK = 32 * 3; // triangles of a part are looked at in blocks of this many corners
// Which edge of a mesh has a point on the outline already. The table is emptied by counting `now` on.
class Edges {
  constructor() { this.now = 0; this.count = 0; this._size(1 << 12); }
  _size(n) { this.mask = n - 1; this.a = new Int32Array(n); this.b = new Int32Array(n); this.k = new Int32Array(n); this.when = new Uint32Array(n); }
  clear() { this.now++; this.count = 0; }
  slot(a, b) { const { mask, now, when } = this; let i = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) & mask; while (when[i] === now && (this.a[i] !== a || this.b[i] !== b)) i = (i + 1) & mask; return i; }
  put(i, a, b, k) { this.a[i] = a; this.b[i] = b; this.k[i] = k; this.when[i] = this.now; if (++this.count * 2 > this.mask) { const { a, b, k, when, now } = this; this._size(when.length * 2); for (let j = 0; j < when.length; j++) if (when[j] === now) { const q = this.slot(a[j], b[j]); this.a[q] = a[j]; this.b[q] = b[j]; this.k[q] = k[j]; this.when[q] = now; } } }
}
const EIGHTHS = [1, 2, 3, 5, 6], TURN = 64; // directions in which a disc's core and outer wall are measured

const seedVert = HEAD + /* glsl */`
in vec4 aSeg; in vec4 aEnd; uniform vec4 uField; uniform float uPoint; flat out vec4 vSeg; flat out float vPart;
void main(){ vSeg = aSeg; vPart = aEnd.y; vec2 p = aEnd.x < 0.5 ? aSeg.xy : aSeg.zw; gl_Position = vec4((p - uField.xy) * uField.zw * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = 1.0; }`;
const seedFrag = HEAD + /* glsl */`
flat in vec4 vSeg; flat in float vPart; uniform vec4 uField; out vec4 o;
void main(){ vec2 p = gl_FragCoord.xy / ${FIELD}.0 / uField.zw + uField.xy, d = vSeg.zw - vSeg.xy; float t = clamp(dot(p - vSeg.xy, d) / max(dot(d, d), 1e-12), 0.0, 1.0); o = vec4(vSeg.xy + d * t, vPart + 1.0, 0.0); }`;
const startFrag = HEAD + /* glsl */`uniform sampler2D tSeed; out vec4 o; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); o = texelFetch(tSeed, p, 0).z > 0.5 ? vec4(p, 0, 1) : vec4(-1, -1, 0, 1); }`;
const floodFrag = HEAD + /* glsl */`
uniform sampler2D tJump; uniform int uStep; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); float best = 1e9; vec2 b = vec2(-1.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec2 q = p + ivec2(x, y) * uStep; if (q.x < 0 || q.y < 0 || q.x >= ${FIELD} || q.y >= ${FIELD}) continue; vec2 s = texelFetch(tJump, q, 0).xy; if (s.x < 0.0) continue; vec2 e = s - vec2(p); float d = dot(e, e); if (d < best) { best = d; b = s; } }
  o = vec4(b, 0.0, 1.0); }`;
const fieldFrag = HEAD + /* glsl */`
uniform sampler2D tJump, tSeed, uPart; uniform vec4 uField; out vec4 o; // distance, 0 if the nearest outline is cord or nerve, unused, nearest outline belongs to skin
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec2 at = gl_FragCoord.xy / ${FIELD}.0 / uField.zw + uField.xy; float best = 1e9; vec4 v = vec4(0.0, 0.0, 0.0, 0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec2 q = clamp(p + ivec2(x, y), ivec2(0), ivec2(${FIELD - 1})); vec2 s = texelFetch(tJump, q, 0).xy; if (s.x < 0.0) continue; vec4 e = texelFetch(tSeed, ivec2(s), 0); float d = distance(e.xy, at); if (d < best) { best = d; v = e; } }
  int part = int(v.z) - 1, code = best < 1e8 ? int(texelFetch(uPart, ivec2((part & 31) * 8 + 7, part >> 5), 0).y) : -1;
  o = vec4(min(best, ${REACH}), code == ${TISSUES.indexOf('cord')} || code == ${TISSUES.indexOf('nerve')} ? 0.0 : 1.0, 0.0, code == ${TISSUES.indexOf('skin')} ? 1.0 : 0.0); }`;

// The marks inside each cut face, one small map a part. They come from the outline of that part alone: taken from the nearest
// outline of any part, a neighbour's marks spill over the edge in blocks. Along the fibres distance counts for more, so a muscle
// turns into its tendon straight across its fibres.
const markFrag = HEAD + /* glsl */`
uniform sampler2D tPts; uniform int uCells; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); int c = p.x / ${CELL} + p.y / ${CELL} * ${1024 / CELL}; if (c >= uCells) { o = vec4(0.0); return; } vec4 box = texelFetch(tPts, ivec2(${MARKS}, c), 0), f = texelFetch(tPts, ivec2(${MARKS + 1}, c), 0); vec2 at = box.xy + box.zw * vec2(p % ${CELL}) / ${CELL - 1}.0, s = vec2(0.0); float n = 0.0;
  for (int i = 0; i < ${MARKS}; i++) { vec4 e = texelFetch(tPts, ivec2(i, c), 0); vec2 d = e.xy - at; float a = dot(d, f.xy), w = 1.0 / sq(dot(d, d) + a * a * f.z + 1e-3); s += e.zw * w; n += w; } o = vec4(s / n, 0.0, 1.0); }`;

// Growing list of numbers.
class List { constructor(n = 4096) { this.a = new Float32Array(n); this.n = 0; } room(k) { if (this.n + k > this.a.length) { const b = new Float32Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; } } clear() { this.n = 0; } }

export class Section {
  constructor(renderer, { parts, noise, screen, U }) {
    Object.assign(this, { renderer, parts, noise, screen, U }); this.group = new THREE.Group(); this.pitGroup = new THREE.Group(); this.faceGroup = new THREE.Group(); this.stripGroup = new THREE.Group(); this.group.add(this.pitGroup, this.faceGroup, this.stripGroup); this.plane = null; // everything is drawn in the order in which it was added: hollows, faces, marks
    this.groups = []; this.dist = new Float32Array(1 << 16); this.when = new Uint32Array(1 << 16); this.clock = 0; this.edges = new Edges(); this.cap = 0; this.version = -1;
    this.O = new THREE.Vector3(); this.X = new THREE.Vector3(); this.Y = new THREE.Vector3(); this.N = new THREE.Vector3(0, 0, 1);
    U.uPO = { value: this.O }; U.uPX = { value: this.X }; U.uPY = { value: this.Y }; U.uPN = { value: this.N }; U.uField = { value: new THREE.Vector4(0, 0, 1, 1) }; U.tField = { value: null }; U.uGrey = { value: TISSUES.map(() => new THREE.Vector2(0.3, 0.3)) }; U.uMri = { value: 0 }; this.rings = new THREE.DataTexture(new Float32Array((TURN + 4) * 32 * 4), TURN + 4, 32, THREE.RGBAFormat, THREE.FloatType); U.uRings = { value: this.rings }; this.marks = makeTarget(1024, 256, { type: THREE.UnsignedByteType, filter: THREE.LinearFilter }); U.tMarks = { value: this.marks.texture }; this.pts = new THREE.DataTexture(new Float32Array((MARKS + 2) * 256 * 4), MARKS + 2, 256, THREE.RGBAFormat, THREE.FloatType);
    const pos = { uPO: U.uPO, uPX: U.uPX, uPY: U.uPY, uPN: U.uPN, uVP: U.uVP, uNF: U.uNF, uPart: U.uPart, uEnds: U.uEnds }, raw = o => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, blending: THREE.NoBlending, side: THREE.DoubleSide, ...o });
    const uniforms = { ...pos, uGrad: U.uGrad, uCell: U.uCell, uTone: U.uTone, uRich: U.uRich, uFib: U.uFib, uLod: U.uLod, uBlue: U.uBlue, uFrame: U.uFrame, uField: U.uField, tField: U.tField, uGrey: U.uGrey, uMri: U.uMri, uRings: U.uRings, tMarks: U.tMarks };
    // Each group of parts that do not overlap gets its own stencil bit: flip it for every fan triangle, so it ends up set exactly inside the outline.
    this.fanMats = Array.from({ length: BITS }, (_, b) => raw({ vertexShader: fanVert, fragmentShader: HEAD + 'out vec4 o; void main(){ o = vec4(0.0); }', uniforms: pos, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilWriteMask: 1 << b, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: THREE.InvertStencilOp, stencilZFail: THREE.InvertStencilOp, stencilZPass: THREE.InvertStencilOp }));
    // Artery walls keep out of the hollows of other arteries, everything else keeps out of every hollow. pitMats mark the hollows.
    const nothing = HEAD + 'out vec4 o; void main(){ o = vec4(0.0); }', fill = gaps => Array.from({ length: BITS }, (_, b) => raw({ vertexShader: interiorVert, fragmentShader: interiorFrag, uniforms, depthFunc: THREE.LessDepth, stencilWrite: true, stencilWriteMask: 0, stencilRef: 1 << b, stencilFuncMask: 1 << b | gaps, stencilFunc: THREE.EqualStencilFunc }));
    this.fillMats = [fill(128), fill(192)]; this.pitMats = [128, 64].map(bit => Array.from({ length: BITS }, (_, b) => raw({ vertexShader: fanVert, fragmentShader: nothing, uniforms: pos, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilWriteMask: bit, stencilRef: 1 << b | bit, stencilFuncMask: 1 << b, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.ReplaceStencilOp }))); this.holes = []; this.pits = []; this.pitMeshes = [];
    // Marks: bit 1 is the inside of the present outline, bit 2 that of the normal one. What has only bit 1 is the strip a finding has added.
    const only = (ref, mask) => raw({ vertexShader: interiorVert, fragmentShader: interiorFrag, uniforms, depthFunc: THREE.LessDepth, stencilWrite: true, stencilWriteMask: 0, stencilRef: ref, stencilFuncMask: mask, stencilFunc: THREE.EqualStencilFunc });
    this.oldMat = raw({ vertexShader: fanVert, fragmentShader: nothing, uniforms: pos, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilWriteMask: 2, stencilRef: 1, stencilFuncMask: 1, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.InvertStencilOp }); this.stripMat = only(1, 195); this.lineMat = only(1, 193); this.strips = []; this.stripMeshes = [];
    this.fan = new THREE.BufferGeometry(); this.quad = new THREE.BufferGeometry(); this.lines = new THREE.BufferGeometry(); this.fanList = new List(); this.lineSeg = new List(); this.lineEnd = new List();
    this.fieldScene = new THREE.Scene(); this.fieldScene.matrixWorldAutoUpdate = false; this.eye = new THREE.Camera(); const sm = raw({ vertexShader: seedVert, fragmentShader: seedFrag, uniforms: { uField: U.uField, uPoint: { value: 1 } }, depthTest: false, depthWrite: false });
    this.seedLines = new THREE.LineSegments(this.lines, sm); this.seedDots = new THREE.Points(this.lines, sm); this.seedLines.frustumCulled = this.seedDots.frustumCulled = false; this.fieldScene.add(this.seedDots, this.seedLines); this.seedMat = sm;
    this.mStart = passMaterial(startFrag, { tSeed: { value: null } }); this.mFlood = passMaterial(floodFrag, { tJump: { value: null }, uStep: { value: 1 } }); this.mMarks = passMaterial(markFrag, { tPts: { value: this.pts }, uCells: { value: 0 } }); this.mField = passMaterial(fieldFrag, { tJump: { value: null }, tSeed: { value: null }, uField: U.uField, uPart: U.uPart });
  }

  set(plane) {
    if (!plane) { if (this.plane) { this.cutList = null; this.built = ''; for (const p of this.parts.each()) { p.slice = p.sliceKey = null; if (p.before) p.before.slice = p.before.sliceKey = null; if (p.sac) p.sac.slice = p.sac.sliceKey = null; } } this.plane = null; this.group.visible = false; return; } const n = plane.normal; this.plane = plane; this.N.copy(n); this.O.copy(plane.point);
    this.mri = plane.style === 'mri'; this.X.set(Math.abs(n.y) > 0.9 ? 1 : 0, Math.abs(n.y) > 0.9 ? 0 : 1, 0).cross(n).normalize(); this.Y.copy(n).cross(this.X).normalize(); this.key = [...n.toArray(), ...plane.point.toArray()].join();
  }

  // Same position, same number: joins vertices that were split along hard edges, so outlines close.
  _weld(p) {
    if (p.weld) return p.weld; const P = p.P, n = p.vCount, w = new Uint32Array(n), size = 1 << Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), mask = size - 1;
    for (let i = 0; i < n; i++) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; let h = (Math.imul(Math.round(x * 5000), 73856093) ^ Math.imul(Math.round(y * 5000), 19349663) ^ Math.imul(Math.round(z * 5000), 83492791)) & mask; for (;;) { const k = table[h]; if (k < 0) { table[h] = i; w[i] = i; break; } if (Math.abs(P[k * 3] - x) < 1e-4 && Math.abs(P[k * 3 + 1] - y) < 1e-4 && Math.abs(P[k * 3 + 2] - z) < 1e-4) { w[i] = k; break; } h = (h + 1) & mask; } }
    return p.weld = w;
  }

  // What the sac round the cord holds. A scan shows the fluid in it, but the model only has its wall: a thin shell, open where
  // the roots leave and at both ends. The wall comes apart along its sharp rims into an outer and an inner sheet; the outer one,
  // with a flat lid on every opening, is the whole sac, in every state of the finding. Lids are marked, so no wall is drawn there.
  // Vessels made with a wall are filled the same way, and a windpipe or gullet with air.
  _sac(p) {
    if (p.sac) return p.sac; const { P, D, F } = p, n = p.vCount, T = p.iCount / 3, w = this._weld(p), N = new Float32Array(T * 3), size = new Float32Array(T), up = Int32Array.from({ length: T }, (_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, edges = new Map();
    for (let t = 0; t < T; t++) { const a = w[F[t * 3]] * 3, b = w[F[t * 3 + 1]] * 3, c = w[F[t * 3 + 2]] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z); size[t] = l / 2; N.set([x / (l || 1), y / (l || 1), z / (l || 1)], t * 3); }
    for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) { const a = w[F[t * 3 + k]], b = w[F[t * 3 + (k + 1) % 3]], id = Math.min(a, b) * n + Math.max(a, b), s = edges.get(id); if (s === undefined) { edges.set(id, t); continue; } if (N[t * 3] * N[s * 3] + N[t * 3 + 1] * N[s * 3 + 1] + N[t * 3 + 2] * N[s * 3 + 2] < 0.5) continue; const x = root(t), y = root(s); if (x !== y) up[x] = y; }
    const area = new Map(); let best = 0; for (let t = 0; t < T; t++) { const r = root(t), a = (area.get(r) ?? 0) + size[t]; area.set(r, a); } for (const [r, a] of area) if (!(a <= area.get(best))) best = r;
    if (p.tissue !== 'dura' && ![...area].some(([r, a]) => r !== best && a > area.get(best) * 0.4)) return p.sac = p; // not a hollow vessel
    const f = [], half = new Set(); for (let t = 0; t < T; t++) if (root(t) === best) { const v = [0, 1, 2].map(k => w[F[t * 3 + k]]); f.push(...v); for (let k = 0; k < 3; k++) half.add(v[k] * n + v[(k + 1) % 3]); }
    const lid = f.length, rim = [], join = new Map(), top = i => { while (join.get(i) !== i) i = join.get(i); return i; }; for (const e of half) { const a = Math.floor(e / n), b = e % n; if (half.has(b * n + a)) continue; rim.push(a, b); for (const v of [a, b]) if (!join.has(v)) join.set(v, v); const x = top(a), y = top(b); if (x !== y) join.set(x, y); }
    const mids = new Map(), extra = []; for (const v of join.keys()) { const r = top(v), m = mids.get(r) ?? { at: n + mids.size, sum: new Float64Array(6), k: 0 }; mids.set(r, m); m.k++; for (let q = 0; q < 3; q++) { m.sum[q] += P[v * 3 + q]; if (D) m.sum[q + 3] += D[v * 3 + q]; } } for (const m of mids.values()) extra.push(m);
    for (let i = 0; i < rim.length; i += 2) f.push(rim[i + 1], rim[i], mids.get(top(rim[i])).at);
    const grow = (A, o) => { if (!A) return A; const B = new Float32Array((n + extra.length) * 3); B.set(A.subarray(0, n * 3)); extra.forEach((m, i) => { for (let q = 0; q < 3; q++) B[(n + i) * 3 + q] = m.sum[o + q] / m.k; }); return B; }, W = new Uint32Array(n + extra.length); W.set(w); for (let i = 0; i < extra.length; i++) W[n + i] = n + i;
    return p.sac = Object.create(p, Object.fromEntries(Object.entries({ P: grow(P, 0), D: grow(D, 3), F: Uint32Array.from(f), A: null, T: null, vCount: n + extra.length, iCount: f.length, lid, blocks: null, weld: W, closed: true, slice: null, sliceKey: null }).map(([k, value]) => [k, { value, writable: true }])));
  }

  // The space that each block of triangles can take up, in every state of the finding: middle and half size.
  _blocks(p) {
    if (p.blocks) return p.blocks; const { P, D, F } = p, n = Math.ceil(p.iCount / BLOCK), B = new Float32Array(n * 6);
    for (let k = 0; k < n; k++) { let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity; for (let t = k * BLOCK, end = Math.min(p.iCount, t + BLOCK); t < end; t++) { const i = F[t] * 3; for (let m = D ? 1 : 0; m >= 0; m--) { const x = P[i] + (m ? D[i] : 0), y = P[i + 1] + (m ? D[i + 1] : 0), z = P[i + 2] + (m ? D[i + 2] : 0); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; } }
      B[k * 6] = (x0 + x1) / 2; B[k * 6 + 1] = (y0 + y1) / 2; B[k * 6 + 2] = (z0 + z1) / 2; B[k * 6 + 3] = (x1 - x0) / 2 + 1e-4; B[k * 6 + 4] = (y1 - y0) / 2 + 1e-4; B[k * 6 + 5] = (z1 - z0) / 2 + 1e-4; }
    return p.blocks = B;
  }

  // The same part before the finding has pushed it. In place of the tendon mark its points carry how far they are pushed.
  _before(p) { return p.before ??= Object.create(p, Object.fromEntries(Object.entries({ finding: 0, A: null, T: pushOf(p).S, slice: null, sliceKey: null }).map(([k, value]) => [k, { value, writable: true }]))); }

  // Outline of one part on the plane: a list of points and the segments between them.
  _slice(p) {
    const key = this.key + '|' + p.finding; if (p.sliceKey === key) return p.slice; p.sliceKey = key;
    const { P, D, F, A } = p, T = p.tissue === 'skin' ? null : p.T, n = p.vCount, amt = p.finding, { x: nx, y: ny, z: nz } = this.N, c = this.O.dot(this.N), w = this._weld(p), X = this.X, Y = this.Y, O = this.O;
    if (this.dist.length < n) { this.dist = new Float32Array(n * 2); this.when = new Uint32Array(n * 2); } const d = this.dist, when = this.when, now = ++this.clock, mv = D && amt > 0, B = this._blocks(p); // d: height above the plane, worked out only where it is needed
    const high = i => { if (when[i] === now) return d[i]; when[i] = now; const k = i * 3; return d[i] = mv ? nx * (P[k] + D[k] * amt) + ny * (P[k + 1] + D[k + 1] * amt) + nz * (P[k + 2] + D[k + 2] * amt) - c : nx * P[k] + ny * P[k + 1] + nz * P[k + 2] - c; };
    const seg = [], nodes = this.edges, pts = [], end = p.iCount, lid = p.lid ?? end, on = ROUND[p.tissue] && !this.plain ? [] : null; nodes.clear(); let mute = p.lid === undefined ? null : [];
    const node = (a, b) => { let u = a, v = b; a = w[a]; b = w[b]; if (a > b) { [a, b] = [b, a]; [u, v] = [v, u]; } const at = nodes.slot(a, b); let k = nodes.k[at]; if (nodes.when[at] === nodes.now) { if (on && (on[k * 2] !== u || on[k * 2 + 1] !== v)) this._edge(p, on, k, u, v); return k; } k = pts.length / 4; nodes.put(at, a, b, k); on?.push(u, v);
      const t = d[u] / (d[u] - d[v]), i = a * 3, j = b * 3, q = s => { const u = P[i + s] + (mv ? D[i + s] * amt : 0), v = P[j + s] + (mv ? D[j + s] * amt : 0); return u + (v - u) * t; }, x = q(0) - O.x, y = q(1) - O.y, z = q(2) - O.z;
      pts.push(x * X.x + y * X.y + z * X.z, x * Y.x + y * Y.y + z * Y.z, A ? (A[a] + (A[b] - A[a]) * t) * amt : 0, T ? Math.max(0, T[a] + (T[b] - T[a]) * t) : 0); return k; };
    for (let q = 0, o = 0; q < end; q += BLOCK, o += 6) { if (Math.abs(nx * B[o] + ny * B[o + 1] + nz * B[o + 2] - c) > Math.abs(nx) * B[o + 3] + Math.abs(ny) * B[o + 4] + Math.abs(nz) * B[o + 5]) continue; for (let t = q, to = Math.min(end, q + BLOCK); t < to; t += 3) { const a = F[t], b = F[t + 1], e = F[t + 2], sa = high(a) >= 0, sb = high(b) >= 0, sc = high(e) >= 0; if (sa === sb && sb === sc) continue; const u = sa === sb ? [e, a, b] : sb === sc ? [a, b, e] : [b, e, a], i = node(u[0], u[1]), j = node(u[0], u[2]); if (i !== j) { seg.push(i, j); mute?.push(t >= lid ? 1 : 0); } } }
    if (!seg.length) return p.slice = null;
    // group the segments into separate outlines and look for loose ends
    const m = pts.length / 4; let up = new Int32Array(m).map((_, i) => i); const deg = new Uint8Array(m), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }; for (let s = 0; s < seg.length; s += 2) { const a = root(seg[s]), b = root(seg[s + 1]); if (a !== b) up[a] = b; deg[seg[s]]++; deg[seg[s + 1]]++; }
    const loose = []; for (let i = 0; i < m; i++) if (deg[i] & 1) loose.push(i); const open = new Set();
    while (loose.length) { const a = loose.pop(); let best = -1, bd = Infinity; for (let k = 0; k < loose.length; k++) { const b = loose[k], e = Math.hypot(pts[a * 4] - pts[b * 4], pts[a * 4 + 1] - pts[b * 4 + 1]); if (e < bd) { bd = e; best = k; } } if (best >= 0 && (p.closed || bd < 0.15)) { seg.push(a, loose[best]); mute?.push(0); const x = root(a), y = root(loose[best]); if (x !== y) up[x] = y; loose.splice(best, 1); } else open.add(a); }
    const shut = new Set([...open].map(root)), sum = new Map(); let keep = seg; if (shut.size) { keep = []; const was = mute; mute &&= []; for (let s = 0; s < seg.length; s += 2) if (!shut.has(root(seg[s]))) { keep.push(seg[s], seg[s + 1]); mute?.push(was[s / 2]); } } if (!keep.length) return p.slice = null;
    if (on) { const more = this._curve(p, on, pts, keep, mute, d, mv ? amt : 0); if (more) { const old = up; ({ keep, mute } = more); up = new Int32Array(pts.length / 4); up.set(old); for (let i = m; i < up.length; i++) up[i] = root(more.of[i - m]); } }
    const box = [1e9, 1e9, -1e9, -1e9]; let area = 0, mx = 0, my = 0, len = 0; for (let s = 0; s < keep.length; s += 2) { const i = keep[s] * 4, j = keep[s + 1] * 4, r = root(keep[s]); for (const k of [i, j]) { box[0] = Math.min(box[0], pts[k]); box[1] = Math.min(box[1], pts[k + 1]); box[2] = Math.max(box[2], pts[k]); box[3] = Math.max(box[3], pts[k + 1]); } const l = Math.hypot(pts[i] - pts[j], pts[i + 1] - pts[j + 1]); mx += (pts[i] + pts[j]) / 2 * l; my += (pts[i + 1] + pts[j + 1]) / 2 * l; len += l; if (!sum.has(r)) sum.set(r, keep[s]); }
    return p.slice = { pts, seg: keep, mute, first: sum, root, box, mid: [mx / (len || 1), my / (len || 1)] };
  }

  // Two triangles meet here with different normals: a sharp edge, which has to stay one.
  _edge(p, on, k, u, v) { const N = normalsFor(p), a = on[k * 2] * 3, b = on[k * 2 + 1] * 3; if (a < 0) return; u *= 3; v *= 3; if (Math.max(a, b, u, v) + 2 >= N.length || N[a] * N[u] + N[a + 1] * N[u + 1] + N[a + 2] * N[u + 2] < 0.8 || N[b] * N[v] + N[b + 1] * N[v + 1] + N[b + 2] * N[v + 2] < 0.8) on[k * 2] = -1; }

  // Vessels and nerves are drawn with few sides. Their smooth normals say how the surface really curves between two corners, so
  // the outline on the cut is taken from them (the curve of a PN triangle): every point moves out to that curve, and long pieces
  // are divided. Only the points move, never the connections, so an outline that was closed stays closed. The face always grows a
  // little, on the outside and into a hollow, so that no gap can open between it and the flat triangles behind it.
  _curve(p, on, pts, seg, mute, d, amt) {
    const N = normalsFor(p), { P, D } = p, m = pts.length / 4, most = ROUND[p.tissue], X = this.X, Y = this.Y, nx = new Float32Array(m), ny = new Float32Array(m), near = new Int32Array(m * 2).fill(-1), move = new Float32Array(m), need = new Float32Array(m), end = N.length;
    for (let s = 0; s < seg.length; s += 2) for (let e = 0; e < 2; e++) { const i = seg[s + e], j = seg[s + 1 - e]; if (near[i * 2] < 0) near[i * 2] = j; else near[i * 2 + 1] = j; }
    for (let k = 0; k < m; k++) {
      const a = on[k * 2] * 3, b = on[k * 2 + 1] * 3; if (near[k * 2 + 1] < 0 || a < 0 || a + 2 >= end || b + 2 >= end) continue;
      const t = d[a / 3] / (d[a / 3] - d[b / 3]), r = 1 - t, ax = N[a], ay = N[a + 1], az = N[a + 2], bx = N[b], by = N[b + 1], bz = N[b + 2]; let ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2]; if (amt) { ex += (D[b] - D[a]) * amt; ey += (D[b + 1] - D[a + 1]) * amt; ez += (D[b + 2] - D[a + 2]) * amt; }
      const x = ax * r + bx * t, y = ay * r + by * t, z = az * r + bz * t, l = Math.sqrt(x * x + y * y + z * z), u = x * X.x + y * X.y + z * X.z, v = x * Y.x + y * Y.y + z * Y.z, h = Math.sqrt(u * u + v * v); if (l < 0.5 || h < 0.35 * l) continue;
      const wa = -r * r * t * (ex * ax + ey * ay + ez * az), wb = r * t * t * (ex * bx + ey * by + ez * bz), out = ((wa * ax + wb * bx) * x + (wa * ay + wb * by) * y + (wa * az + wb * bz) * z) / h, lim = Math.min(most, 0.22 * Math.sqrt(ex * ex + ey * ey + ez * ez)); nx[k] = u / h; ny[k] = v / h; move[k] = Math.max(-lim, Math.min(lim, out));
    }
    const x = k => pts[k * 4] + nx[k] * move[k], y = k => pts[k * 4 + 1] + ny[k] * move[k], bulge = (i, j) => { if (nx[i] * nx[j] + ny[i] * ny[j] < 0.05) return 0; const u = x(j) - x(i), v = y(j) - y(i), a = u * nx[i] + v * ny[i], b = -u * nx[j] - v * ny[j], h = -(a + b) / 8, lim = Math.min(most, 0.22 * Math.sqrt(u * u + v * v)); return Math.max(-lim, Math.min(lim, h)); }; // above 0 the outline bulges out, below 0 it is the wall of a hollow
    for (let s = 0; s < seg.length; s += 2) { const i = seg[s], j = seg[s + 1], h = bulge(i, j); if (h < 0 || move[i] < 0 || move[j] < 0) { const n = Math.max(0, -h) + Math.max(0, -move[i], -move[j]); need[i] = Math.max(need[i], n); need[j] = Math.max(need[j], n); } }
    for (let n = 0; n < 2; n++) { const o = need.slice(); for (let k = 0; k < m; k++) if (near[k * 2 + 1] >= 0) need[k] = Math.max(o[k], o[near[k * 2]], o[near[k * 2 + 1]]); } { const o = need.slice(); for (let k = 0; k < m; k++) if (near[k * 2 + 1] >= 0) need[k] = (o[near[k * 2]] + 2 * o[k] + o[near[k * 2 + 1]]) / 4; }
    const keep = [], flags = mute && [], of = []; for (let k = 0; k < m; k++) { move[k] += need[k] * 0.5; pts[k * 4] = x(k); pts[k * 4 + 1] = y(k); move[k] = 0; }
    for (let s = 0; s < seg.length; s += 2) {
      const i = seg[s], j = seg[s + 1], h = bulge(i, j), n = Math.min(6, Math.ceil(Math.sqrt(Math.abs(h) / FINE))); let last = i; if (n > 1) { const u = pts[j * 4] - pts[i * 4], v = pts[j * 4 + 1] - pts[i * 4 + 1], a = u * nx[i] + v * ny[i], b = -u * nx[j] - v * ny[j]; for (let q = 1; q < n; q++) { const t = q / n, r = 1 - t, f = -r * r * t * a, g = -r * t * t * b, k = pts.length / 4; pts.push(pts[i * 4] + u * t + f * nx[i] + g * nx[j], pts[i * 4 + 1] + v * t + f * ny[i] + g * ny[j], pts[i * 4 + 2] * r + pts[j * 4 + 2] * t, pts[i * 4 + 3] * r + pts[j * 4 + 3] * t); of.push(i); keep.push(last, k); flags?.push(mute[s / 2]); last = k; } } keep.push(last, j); flags?.push(mute[s / 2]);
    }
    return { keep, mute: flags, of };
  }

  // A disc or cord part that lies inside another one is its core: nucleus, grey matter. For discs this also measures how far
  // the core and the outer wall reach in every direction round the core, so that the rings can fill the space between them.
  _cores() {
    const all = [...this.parts.each()].filter(p => !p.overlay && (p.tissue === 'disc' || p.tissue === 'cord')), key = this.parts.version + '#' + all.map(p => p.index + ':' + p.finding).join(); if (key === this.coreKey) return; this.coreKey = key;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), size = p => { p.box.getSize(a); return a.x * a.y * a.z; }, core = new Map(); for (const p of all) this.parts.putAt(p, 7, 3, 0);
    for (const p of all) { p.box.getCenter(b); const q = all.find(q => q !== p && q.tissue === p.tissue && size(p) < size(q) * 0.8 && q.box.containsPoint(b)); if (!q) continue; this.parts.putAt(p, 7, 3, -1); if (q.tissue === 'disc' && !(size(core.get(q) ?? p) > size(p))) core.set(q, p); }
    let row = 0; for (const [wall, p] of core) { if (++row > 31) break; const d = this.parts.data, o = wall.index * 32, u = [d[o + 8], d[o + 9], d[o + 10]], v = [d[o + 12], d[o + 13], d[o + 14]]; p.box.getCenter(b); const c = b.toArray(), T = this.rings.image.data, at = row * (TURN + 4) * 4, inner = this._reach(p, c, u, v), outer = this._reach(wall, c, u, v);
      for (let i = 0; i < TURN; i++) { T[at + i * 4] = inner[i]; T[at + i * 4 + 1] = Math.max(outer[i], inner[i] + 0.02); } [c, u, v].forEach((e, i) => T.set(e, at + (TURN + i) * 4)); this.parts.putAt(wall, 7, 3, row); }
    this.rings.needsUpdate = true;
  }
  // How far a part reaches from c in each direction of the plane u, v.
  _reach(p, c, u, v) {
    const { P, D, F } = p, n = p.vCount, k = D ? p.finding : 0, x = new Float32Array(n), y = new Float32Array(n), R = new Float32Array(TURN), S = TURN / (2 * Math.PI);
    for (let i = 0; i < n; i++) { const j = i * 3, a = P[j] + (k ? D[j] * k : 0) - c[0], b = P[j + 1] + (k ? D[j + 1] * k : 0) - c[1], e = P[j + 2] + (k ? D[j + 2] * k : 0) - c[2]; x[i] = a * u[0] + b * u[1] + e * u[2]; y[i] = a * v[0] + b * v[1] + e * v[2]; }
    for (let t = 0; t < p.iCount; t++) { const i = F[t], j = F[t % 3 === 2 ? t - 2 : t + 1], a = Math.atan2(y[i], x[i]) * S; let w = Math.atan2(y[j], x[j]) * S - a; if (w > TURN / 2) w -= TURN; else if (w < -TURN / 2) w += TURN; if (Math.abs(w) > TURN / 4) continue;
      for (let q = Math.ceil(Math.min(a, a + w)), end = Math.max(a, a + w); q <= end; q++) { const g = q / S, cs = Math.cos(g), sn = Math.sin(g), e = x[i] * sn - y[i] * cs, f = x[j] * sn - y[j] * cs, m = Math.abs(e - f) > 1e-9 ? e / (e - f) : 0, r = (x[i] + (x[j] - x[i]) * m) * cs + (y[i] + (y[j] - y[i]) * m) * sn, z = ((q % TURN) + TURN) % TURN; if (r > R[z]) R[z] = r; } }
    return R.map((r, i) => (R[(i + TURN - 1) % TURN] + 2 * r + R[(i + 1) % TURN]) / 4);
  }

  // The marks of one cut face: [affected, tendon, its small map or -1]. A disc has one value for the whole part, or its rings would not close.
  _mark(p, s) {
    if (!s.mark) { let a = 0, t = 0, len = 0; const lo = [9, 9], hi = [-9, -9], { pts, seg } = s; for (let k = 0; k < seg.length; k += 2) { const i = seg[k] * 4, j = seg[k + 1] * 4, l = Math.hypot(pts[i] - pts[j], pts[i + 1] - pts[j + 1]); len += l; a += (pts[i + 2] + pts[j + 2]) / 2 * l; t += (pts[i + 3] + pts[j + 3]) / 2 * l; for (let q = 0; q < 2; q++) { lo[q] = Math.min(lo[q], pts[i + 2 + q]); hi[q] = Math.max(hi[q], pts[i + 2 + q]); } }
      const whole = p.tissue === 'disc'; if (whole && p.A) { p.meanA ??= p.A.reduce((x, v) => x + v, 0) / p.A.length; a = p.meanA * p.finding * len; } s.mark = [a / (len || 1), t / (len || 1), len]; s.even = whole || !(hi[0] - lo[0] > 0.04 || hi[1] - lo[1] > 0.04); }
    const c = this.cells; if (s.even || c > 255) return [s.mark[0], s.mark[1], -1]; const { pts, seg, box } = s, T = this.pts.image.data, at = c * (MARKS + 2) * 4, step = s.mark[2] / MARKS; let k = 0, done = 0, n = 0;
    for (; k < seg.length && n < MARKS; k += 2) { const i = seg[k] * 4, j = seg[k + 1] * 4, l = Math.hypot(pts[i] - pts[j], pts[i + 1] - pts[j + 1]); while (n < MARKS && (n + 0.5) * step <= done + l) { const u = l > 0 ? ((n + 0.5) * step - done) / l : 0; for (let q = 0; q < 4; q++) T[at + n * 4 + q] = pts[i + q] + (pts[j + q] - pts[i + q]) * u; n++; } done += l; }
    for (; n < MARKS; n++) for (let q = 0; q < 4; q++) T[at + n * 4 + q] = pts[seg[seg.length - 1] * 4 + q];
    const d = this.parts.data, o = p.index * 32 + 24, f = [this.X, this.Y].map(e => d[o] * e.x + d[o + 1] * e.y + d[o + 2] * e.z), l = Math.hypot(...f), r = 0.01; T.set([box[0] - r, box[1] - r, box[2] - box[0] + 2 * r, box[3] - box[1] + 2 * r, f[0] / (l || 1), f[1] / (l || 1), 15 * l * l, 0], at + MARKS * 4); this.cells++; return [s.mark[0], s.mark[1], c];
  }
  // Radius of a tube-like part, from its volume and surface: one value for the whole part, so its bundles keep their size as the cut moves.
  _tube(p) {
    if (p.tube !== undefined) return p.tube; if (p.tissue !== 'nerve') return p.tube = 0; const { P, F } = p; let v = 0, s = 0;
    for (let t = 0; t < p.iCount; t += 3) { const i = F[t] * 3, j = F[t + 1] * 3, k = F[t + 2] * 3, ax = P[j] - P[i], ay = P[j + 1] - P[i + 1], az = P[j + 2] - P[i + 2], bx = P[k] - P[i], by = P[k + 1] - P[i + 1], bz = P[k + 2] - P[i + 2], x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; s += Math.hypot(x, y, z) / 2; v += ((P[i] - P[0]) * x + (P[i + 1] - P[1]) * y + (P[i + 2] - P[2]) * z) / 6; } return p.tube = 2 * Math.abs(v) / (s || 1);
  }

  // An outline that lies inside a part drawn on top of it must leave no trace: its rim would show as a pale line through the
  // bone (a dark one in the mri style), which reads as a fracture. A small vessel that
  // the model runs inside a bone is left out: it would read as a cyst. Nerves and the vertebral artery always stay: a gap there
  // would read as a finding too.
  _hide(list) {
    const BINS = 64, table = s => { if (s.bins) return s.bins; const y0 = s.box[1], k = BINS / Math.max(s.box[3] - y0, 1e-6), T = Array.from({ length: BINS }, () => []), { pts, seg } = s;
      for (let t = 0; t < seg.length; t += 2) { const i = seg[t] * 4, j = seg[t + 1] * 4, a = pts[i + 1], b = pts[j + 1]; if (a === b) continue; for (let q = Math.max(0, Math.floor((Math.min(a, b) - y0) * k)), end = Math.min(BINS - 1, Math.floor((Math.max(a, b) - y0) * k)); q <= end; q++) T[q].push(i, j); } return s.bins = { T, y0, k }; };
    const inside = (s, x, y) => { const b = s.box; if (x <= b[0] || x >= b[2] || y <= b[1] || y >= b[3]) return false; const { T, y0, k } = table(s), l = T[Math.min(BINS - 1, Math.floor((y - y0) * k))], p = s.pts; let c = false; for (let t = 0; t < l.length; t += 2) { const i = l[t], j = l[t + 1], a = p[i + 1], e = p[j + 1]; if ((a > y) !== (e > y) && x < (p[j] - p[i]) * (y - a) / (e - a) + p[i]) c = !c; } return c; };
    const touch = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1], solid = p => p.opacity >= (this.mri ? 0.1 : 0.3), bones = list.filter(e => e.p.tissue === 'bone' && solid(e.p));
    // Which stretches of an outline lie under something, or in a hollow: 0 no, 255 all of the piece. A piece longer than 1.2 mm is looked at in three places and, where they differ, in eighths, one bit each. Short pieces in a row share one test for every 0.4 mm.
    const covered = (s, over, pits = []) => { const { pts, seg } = s, c = new Uint8Array(seg.length / 2), a = over.length, b = pits.length; let n = 0, since = 1, last = 0; if (!a && !b) return [c, 0]; const under = (x, y) => { for (let k = 0; k < a; k++) if (inside(over[k].s, x, y)) return true; for (let k = 0; k < b; k++) if (pits[k].has(x, y)) return true; return false; };
      for (let t = 0; t < seg.length; t += 2) { const i = seg[t] * 4, j = seg[t + 1] * 4, x = pts[i], y = pts[i + 1], u = pts[j] - x, v = pts[j + 1] - y, l = u * u + v * v; since += Math.sqrt(l); if (t && seg[t] === seg[t - 1] && since < 0.04) { if (last) n++; c[t / 2] = last; continue; } since = 0;
        if (l < 0.0144) last = under(x + u / 2, y + v / 2) ? 255 : 0; else { const look = q => under(x + u * (q + 0.5) / 8, y + v * (q + 0.5) / 8), p = look(0), m = look(4), e = look(7); if (p === m && m === e) last = p ? 255 : 0; else { last = (p ? 1 : 0) | (m ? 16 : 0) | (e ? 128 : 0); for (const q of EIGHTHS) if (look(q)) last |= 1 << q; } since = 1; } if (last) { c[t / 2] = last; n++; } } return [c, n]; };
    // what is left of an outline without the loops that run inside a bone, each by itself: a vessel can cross the cut twice
    const free = s => { const [c, k] = covered(s, bones.filter(o => touch(s.box, o.s.box))); if (!k) return s; const loops = new Map(), keep = [], mute = s.mute && []; for (let t = 0; t < c.length; t++) { const r = s.root(s.seg[t * 2]), w = loops.get(r) ?? [0, 0]; w[0] += c[t] === 255 ? 1 : c[t] ? 0.5 : 0; w[1]++; loops.set(r, w); } for (let t = 0; t < c.length; t++) { const w = loops.get(s.root(s.seg[t * 2])); if (w[0] < w[1] * 0.95) { keep.push(s.seg[t * 2], s.seg[t * 2 + 1]); mute?.push(s.mute[t]); } } return !keep.length ? null : keep.length < s.seg.length ? { ...s, seg: keep, mute, bins: null } : s; };
    const vessel = p => (p.tissue === 'artery' || p.tissue === 'vein') && !/vertebral/.test(p.id); for (let n = list.length - 1; n >= 0; n--) if (vessel(list[n].p)) { const t = free(list[n].s); if (t) list[n].s = t; else list.splice(n, 1); }
    // In the tissue style a vessel is open. If another part lies where the blood would be, the hollow is marked so that no face is painted there.
    const holes = []; if (!this.mri) for (const { p, s } of list) {
      const bit = HOLLOW[p.tissue]; if (!bit || !solid(p)) continue; const { box, pts, seg } = s, near = list.filter(o => o.p !== p && touch(box, o.s.box) && !(bit < 128 && o.p.tissue === 'artery')); if (!near.length) continue;
      let hit = near.some(({ s: { box: b } }) => b[0] > box[0] && b[1] > box[1] && b[2] < box[2] && b[3] < box[3]); for (let t = 0, x = 1e9, y = 0; t < seg.length && !hit; t += 2) { const i = seg[t] * 4, u = pts[i] - x, v = pts[i + 1] - y; if (u * u + v * v < 0.0016) continue; x = pts[i]; y = pts[i + 1]; for (let k = 0; k < near.length && !hit; k++) hit = inside(near[k].s, x, y); } if (!hit) continue;
      const all = this._sac(p); let whole = all !== p && this._slice(all); if (whole && vessel(p)) whole = free(whole); if (whole) holes.push({ p, s: whole, wall: s, bit, has: (x, y) => inside(whole, x, y) && !inside(s, x, y) });
    }
    list.forEach((e, n) => { const [c, k] = covered(e.s, list.slice(0, n).filter(o => solid(o.p) && touch(e.s.box, o.s.box)), holes.filter(h => h.p !== e.p && touch(e.s.box, h.s.box) && !(h.bit < 128 && e.p.tissue === 'artery'))); if (e.s.mute) e.s.mute.forEach((m, t) => { if (m) c[t] = 255; }); e.hid = k || e.s.mute ? c : null; }); return holes;
  }

  // Rebuilds the cut faces if the plane, the shapes or the set of visible parts has changed.
  update(visible) {
    if (!this.plane) return; const cut = visible.filter(p => p.cut && !p.overlay && !p.uncut), key = this.key + '#' + cut.map(p => p.index + ':' + p.finding + (p.moved && p.finding > 0 && p.tint?.[3] > 0 ? '!' : '') + (p.opacity < (this.mri ? 0.1 : 0.3) ? '~' : '')).join() + '#' + this.parts.version + (this.mri ? 'm' : ''); this.group.visible = true; if (key === this.built) return; this.built = key; this.stale = true;
    const list = []; for (const p of cut) { const put = (s, air = 0) => { if (s) list.push({ p, s, air, rank: PRIORITY[p.tissue] - air, size: (s.box[2] - s.box[0]) * (s.box[3] - s.box[1]) }); }, full = this.mri && /dura|artery|vein|mucosa/.test(p.tissue) ? this._sac(p) : p; if (p.tissue !== 'mucosa') put(this._slice(full)); else { put(this._slice(p)); if (full !== p) put(this._slice(full), 0.1); } } list.sort((a, b) => b.rank - a.rank || a.size - b.size || a.p.index - b.p.index); this.holes = this._hide(list); list.forEach((e, i) => { e.over = 1 - i / list.length; }); this._cores();
    // share a stencil bit between parts whose boxes do not touch
    const share = list => { const sets = []; for (const e of list) { const b = e.s.box; let k = 0; for (; k < sets.length; k++) if (!sets[k].some(o => { const c = o.s.box; return b[0] < c[2] + 0.01 && b[2] > c[0] - 0.01 && b[1] < c[3] + 0.01 && b[3] > c[1] - 0.01; })) break; (sets[k] ??= []).push(e); } return sets; }, sets = share(list), art = e => e.p.tissue === 'artery';
    const F = this.fanList, S = this.lineSeg, E = this.lineEnd; F.clear(); S.clear(); E.clear(); const quads = [], info = []; this.bounds = [1e9, 1e9, -1e9, -1e9]; this.sets = []; this.cells = 0;
    const line = (P, a, b, r, t, index) => { S.room(8); E.room(8); const mix = (k, u) => u === 0 ? P[a + k] : u === 1 ? P[b + k] : P[a + k] + (P[b + k] - P[a + k]) * u; for (let e = 0; e < 2; e++) { S.a[S.n++] = mix(0, r); S.a[S.n++] = mix(1, r); S.a[S.n++] = mix(0, t); S.a[S.n++] = mix(1, t); const v = e ? t : r; E.a[E.n++] = e; E.a[E.n++] = index; E.a[E.n++] = mix(2, v); E.a[E.n++] = mix(3, v); } }; // one stretch of an outline for the distance map
    const fan = ({ pts, seg, first, root }) => { F.room(seg.length * 3); for (let t = 0; t < seg.length; t += 2) { const a = seg[t] * 4, b = seg[t + 1] * 4, c = first.get(root(seg[t])) * 4; F.a[F.n++] = pts[c]; F.a[F.n++] = pts[c + 1]; F.a[F.n++] = pts[a]; F.a[F.n++] = pts[a + 1]; F.a[F.n++] = pts[b]; F.a[F.n++] = pts[b + 1]; } };
    this.pits = [128, 64].flatMap(bit => share(this.holes.filter(h => h.bit === bit)).map(set => { const f0 = F.n / 2, q0 = quads.length / 2 / 4 * 6; for (const { p, s, wall } of set) { fan(s); fan(wall); const b = s.box, r = 0.01; quads.push(b[0] - r, b[1] - r, b[2] + r, b[1] - r, b[2] + r, b[3] + r, b[0] - r, b[3] + r); for (let v = 0; v < 4; v++) info.push(p.index, 0, 0, 0, 0, 0); } return { f0, fn: F.n / 2 - f0, q0, qn: quads.length / 2 / 4 * 6 - q0, bit }; }));
    sets.forEach(set => { const f0 = F.n / 2, q0 = quads.length / 2 / 4 * 6, arts = set.filter(art); for (const { p, s, over, hid, air } of [...arts, ...set.filter(e => !art(e))]) { const { pts, seg, first, root, box } = s; F.room(seg.length * 3);
      for (let t = 0; t < seg.length; t += 2) { const a = seg[t] * 4, b = seg[t + 1] * 4, c = first.get(root(seg[t])) * 4; F.a[F.n++] = pts[c]; F.a[F.n++] = pts[c + 1]; F.a[F.n++] = pts[a]; F.a[F.n++] = pts[a + 1]; F.a[F.n++] = pts[b]; F.a[F.n++] = pts[b + 1]; const h = hid ? hid[t / 2] : 0; if (!h) line(pts, a, b, 0, 1, p.index); else if (h < 255) for (let q = 0, from = -1; q <= 8; q++) { const free = q < 8 && !(h & 1 << q); if (free && from < 0) from = q; else if (!free && from >= 0) { line(pts, a, b, from / 8, q / 8, p.index); from = -1; } } }
      const r = 0.01, mark = this._mark(p, s), tube = air ? -1 : this._tube(p); quads.push(box[0] - r, box[1] - r, box[2] + r, box[1] - r, box[2] + r, box[3] + r, box[0] - r, box[3] + r); for (let v = 0; v < 4; v++) info.push(p.index, over, mark[0], mark[1], mark[2], tube); const B = this.bounds; B[0] = Math.min(B[0], box[0]); B[1] = Math.min(B[1], box[1]); B[2] = Math.max(B[2], box[2]); B[3] = Math.max(B[3], box[3]); } this.sets.push({ f0, fn: F.n / 2 - f0, q0, qa: arts.length * 6, qn: quads.length / 2 / 4 * 6 - q0 }); });
    // Marks of a finding: the strip between the normal outline and the present one, and a thin line along the normal one where the two are more than 0.12 mm apart.
    const step = 1 / Math.max(1, list.length), marked = list.filter(({ p }) => p.moved && p.finding > 0 && p.tint?.[3] > 0 && pushOf(p).most > 0.04).map(e => ({ ...e, old: this._slice(this._before(e.p)) })).filter(e => e.old);
    this.strips = (marked.length ? share(marked) : []).map(set => {
      const f0 = F.n / 2; for (const e of set) fan(e.s); const f1 = F.n / 2; for (const e of set) fan(e.old); const f2 = F.n / 2, at = () => quads.length / 2 / 4 * 6, q0 = at();
      for (const { p, s, over } of set) { const b = s.box, r = 0.01, m = this._mark(p, s); quads.push(b[0] - r, b[1] - r, b[2] + r, b[1] - r, b[2] + r, b[3] + r, b[0] - r, b[3] + r); for (let v = 0; v < 4; v++) info.push(p.index + 4096, over + step * 0.3, m[0], m[1], m[2], this._tube(p)); } const q1 = at();
      for (const { p, old: { pts, seg }, over } of set) for (let t = 0; t < seg.length; t += 2) { const i = seg[t] * 4, j = seg[t + 1] * 4, u = pts[j] - pts[i], v = pts[j + 1] - pts[i + 1], l = Math.hypot(u, v); if ((pts[i + 3] + pts[j + 3]) / 2 * p.finding < 0.012 || l < 1e-6) continue; const x = u / l, y = v / l;
        for (const [k, a, b] of [[i, -1, -1], [j, 1, -1], [j, 1, 1], [i, -1, 1]]) { quads.push(pts[k], pts[k + 1]); info.push(p.index + 8192, over + step * 0.6, x * a * 0.5 - y * b, y * a * 0.5 + x * b, 0, 0); } }
      return { f0, f1, f2, q0, q1, q2: at() };
    });
    const put = (g, name, arr, n, size) => { const o = g.attributes[name]; if (o && o.array.length >= n) { o.array.set(arr.subarray ? arr.subarray(0, n) : arr); o.clearUpdateRanges(); o.addUpdateRange(0, n); o.needsUpdate = true; } else { if (o) g.dispose(); const b = new Float32Array(Math.max(256, Math.ceil(n * 1.5))); b.set(arr.subarray ? arr.subarray(0, n) : arr); const at = new THREE.BufferAttribute(b, size); at.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, at); return true; } return false; };
    if (put(this.fan, 'position', F.a, F.n, 2)) { const n = this.fan.attributes.position.count, ix = new Uint32Array(n); for (let i = 0; i < n; i++) ix[i] = i; this.fan.setIndex(new THREE.BufferAttribute(ix, 1)); }
    const Q = Float32Array.from(quads), I = Float32Array.from(info); if (put(this.quad, 'position', Q, Q.length, 2)) { const n = Math.floor(this.quad.attributes.position.count / 4), ix = new Uint32Array(n * 6); for (let i = 0; i < n; i++) ix.set([0, 1, 2, 0, 2, 3].map(v => v + i * 4), i * 6); this.quad.setIndex(new THREE.BufferAttribute(ix, 1)); }
    const a = new Float32Array(info.length / 6 * 2), b = new Float32Array(info.length / 6 * 4); for (let i = 0; i < a.length / 2; i++) { a[i * 2] = I[i * 6]; a[i * 2 + 1] = I[i * 6 + 1]; b.set(I.subarray(i * 6 + 2, i * 6 + 6), i * 4); } put(this.quad, 'aWho', a, a.length, 2); put(this.quad, 'aMark', b, b.length, 4); this.pts.needsUpdate = true; this.mMarks.uniforms.uCells.value = this.cells; this.unmarked = true;
    put(this.lines, 'aSeg', S.a, S.n, 4); put(this.lines, 'aEnd', E.a, E.n, 4); if (!this.lines.attributes.position || this.lines.attributes.position.count < S.n / 4) this.lines.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.lines.attributes.aSeg.array.length / 4 * 3), 3)); this.lines.setDrawRange(0, S.n / 4);
    const wipe = r => { r.state.buffers.stencil.setMask((1 << BITS) - 1); this.renderer.getContext().clear(1024); }, mesh = (g, m, group = this.faceGroup) => { const r = new RangeMesh(g, m); group.add(r); return r; }; // 1024: the stencil, only the bits of the faces
    while (this.groups.length < this.sets.length) { const k = this.groups.length, b = k % BITS, g = [mesh(this.fan, this.fanMats[b]), mesh(this.quad, this.fillMats[0][b]), mesh(this.quad, this.fillMats[1][b])]; if (!b) g[0].onBeforeRender = r => { if (k || this.pits.length) wipe(r); }; this.groups.push(g); }
    while (this.pitMeshes.length < this.pits.length) { const k = this.pitMeshes.length, b = k % BITS, g = [mesh(this.fan, this.fanMats[b], this.pitGroup), mesh(this.quad, this.pitMats[0][b], this.pitGroup)]; if (k && !b) g[0].onBeforeRender = wipe; this.pitMeshes.push(g); }
    while (this.stripMeshes.length < this.strips.length) { const g = [[this.fan, this.fanMats[0]], [this.fan, this.oldMat], [this.quad, this.stripMat], [this.quad, this.lineMat]].map(e => mesh(...e, this.stripGroup)); g[0].onBeforeRender = wipe; this.stripMeshes.push(g); }
    this.stripMeshes.forEach((g, k) => { const s = this.strips[k]; g.forEach(m => m.clear()); if (s) [[s.f0, s.f1], [s.f1, s.f2], [s.q0, s.q1], [s.q1, s.q2]].forEach(([a, b], i) => { if (b > a) g[i].push(a, b - a); }); g.forEach(m => m.finish()); });
    this.groups.forEach(([f, a, q], k) => { const s = this.sets[k]; f.clear(); a.clear(); q.clear(); if (s) { f.push(s.f0, s.fn); if (s.qa) a.push(s.q0, s.qa); if (s.qn > s.qa) q.push(s.q0 + s.qa, s.qn - s.qa); } f.finish(); a.finish(); q.finish(); });
    this.pitMeshes.forEach(([f, q], k) => { const s = this.pits[k]; f.clear(); q.clear(); if (s) { q.material = this.pitMats[s.bit === 128 ? 0 : 1][k % BITS]; f.push(s.f0, s.fn); q.push(s.q0, s.qn); } f.finish(); q.finish(); }); this.cutList = list;
  }

  // Distance map, fitted to the part of the cut the camera can see.
  field(cam) {
    if (!this.plane || !this.sets?.length) return; if (this.unmarked) { this.unmarked = false; this.screen.draw(this.mMarks, this.marks); } const B = this.bounds, tan = Math.tan(cam.fov * Math.PI / 360), e = cam.matrixWorld.elements, eye = new THREE.Vector3(e[12], e[13], e[14]), h = eye.clone().sub(this.O).dot(this.N); let r = [B[0], B[1], B[2], B[3]];
    if (h > 0.05) { const lo = [1e9, 1e9], hi = [-1e9, -1e9]; let ok = true; for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const d = new THREE.Vector3(x * tan * cam.aspect, y * tan, -1).transformDirection(cam.matrixWorld), k = -d.dot(this.N); if (k < 0.12) { ok = false; break; } const q = eye.clone().addScaledVector(d, h / k).sub(this.O), u = q.dot(this.X), v = q.dot(this.Y); lo[0] = Math.min(lo[0], u); lo[1] = Math.min(lo[1], v); hi[0] = Math.max(hi[0], u); hi[1] = Math.max(hi[1], v); }
      if (ok) { r = [Math.max(r[0], lo[0]), Math.max(r[1], lo[1]), Math.min(r[2], hi[0]), Math.min(r[3], hi[1])]; if (r[2] <= r[0] || r[3] <= r[1]) r = [B[0], B[1], B[2], B[3]]; } }
    const f = this.region, need = Math.max(r[2] - r[0], r[3] - r[1]) + 0.4, fits = f && r[0] >= f[0] && r[1] >= f[1] && r[2] <= f[0] + f[2] && r[3] <= f[1] + f[2] && f[2] < need * 2.2; if (fits && !this.stale) return;
    this.stale = false; const s = need * 1.35, x = (r[0] + r[2] - s) / 2, y = (r[1] + r[3] - s) / 2; this.region = [x, y, s]; this.U.uField.value.set(x, y, 1 / s, 1 / s);
    if (!this.seed) { this.seed = makeTarget(FIELD, FIELD, { type: THREE.FloatType }); this.jump = [0, 1].map(() => makeTarget(FIELD, FIELD, { format: THREE.RGFormat })); this.out = makeTarget(FIELD, FIELD, { filter: THREE.LinearFilter }); this.U.tField.value = this.out.texture; }
    const R = this.renderer, S = this.screen; R.setRenderTarget(this.seed); R.setClearColor(0, 0); R.clear(true, false, false); R.render(this.fieldScene, this.eye); this.mStart.uniforms.tSeed.value = this.seed.texture; let [a, b] = this.jump; S.draw(this.mStart, a);
    for (let k = Math.min(FIELD / 2, 2 ** Math.ceil(Math.log2(REACH / s * FIELD))); k >= 1; k = Math.floor(k / 2)) { this.mFlood.uniforms.tJump.value = a.texture; this.mFlood.uniforms.uStep.value = k; S.draw(this.mFlood, b); [a, b] = [b, a]; }
    this.mField.uniforms.tJump.value = a.texture; this.mField.uniforms.tSeed.value = this.seed.texture; S.draw(this.mField, this.out);
  }

  // Which cut face contains a point of the plane, if any.
  at(point) {
    if (!this.plane || !this.cutList) return null; const q = point.clone().sub(this.O), x = q.dot(this.X), y = q.dot(this.Y);
    let gap = 0; for (const h of this.holes) if (h.has(x, y)) gap |= h.bit; for (const { p, s } of this.cutList) { const b = s.box; if (gap && (gap & 128 || p.tissue !== 'artery')) continue; if (p.opacity < (this.mri ? 0.03 : 0.3) || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; let inside = false; for (let t = 0; t < s.seg.length; t += 2) { const i = s.seg[t] * 4, j = s.seg[t + 1] * 4, yi = s.pts[i + 1], yj = s.pts[j + 1]; if ((yi > y) !== (yj > y) && x < (s.pts[j] - s.pts[i]) * (y - yi) / (yj - yi) + s.pts[i]) inside = !inside; } if (inside) return p; } return null;
  }

  restore() { this.stale = this.unmarked = true; }
  dispose() { for (const g of [this.fan, this.quad, this.lines]) g.dispose(); for (const m of [...this.fanMats, ...this.fillMats.flat(), ...this.pitMats.flat(), this.seedMat, this.mStart, this.mFlood, this.mField, this.mMarks]) m.dispose(); for (const t of [this.seed, ...(this.jump ?? []), this.out, this.marks, this.pts]) t?.dispose(); this.rings.dispose(); }
}
export { PRIORITY, TISSUES };
