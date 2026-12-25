// parts.js: keeps every part of the model in a few large buffers, one per tissue.
// A whole tissue is then one draw call, however many parts it has. What differs from part to part
// (opacity, finding amount, tint, axes) lives in a small texture the shaders read.
import * as THREE from 'three';
import { clamp } from './util.js';

// Marrow of a cut bone in an adult: 0 red (spine, ribs, breastbone), 0.25 red with some fat (shoulder girdle), 1 fatty
// (forearm, wrist, hand), 2 the upper arm bone: fatty shaft and head, a little redder below the head. Never bone by bone otherwise.
const marrowOf = id => /^humerus/.test(id) ? 2 : /^(radius|ulna|scaphoid|lunate|triquetrum|pisiform|trapez|capitate|hamate|metacarpal|phalanx)/.test(id) ? 1 : /^(clavicle|scapula)/.test(id) ? 0.25 : 0;
export const TISSUES = ['bone', 'cartilage', 'disc', 'muscle', 'tendon', 'ligament', 'capsule', 'retinaculum', 'bursa', 'nerve', 'cord', 'dura', 'artery', 'vein', 'fat', 'skin', 'gland', 'mucosa'];
const ROWS = 64, PER_ROW = 32, TEXELS = 8;
export const MAX_PARTS = ROWS * PER_ROW;
const ENDS = 8; // most open ends of one part
// Steps for fading parts, chosen so that every two and every three of them mix evenly. Left-over grain over 160 samples: two
// parts 0.009 on average and 0.013 at worst, three parts 0.012 and 0.017. With one step for all it stays at 0.09 for ever.
export const STEPS = [0.269957, 0.386569, 0.412483, 0.450062, 0.531681, 0.563523, 0.628064, 0.787459];

// A mesh that draws a list of index ranges from shared buffers in one call.
export class RangeMesh extends THREE.Mesh {
  constructor(geometry, material) {
    super(geometry, material);
    this.isBatchedMesh = true; this.frustumCulled = false; this.matrixAutoUpdate = false;
    this._multiDrawStarts = new Int32Array(64); this._multiDrawCounts = new Int32Array(64); this._multiDrawCount = 0; this._multiDrawInstances = null;
    this._matricesTexture = this._indirectTexture = this._colorsTexture = null; this.colorTexture = null;
  }
  clear() { this._multiDrawCount = 0; }
  push(start, count) {
    let n = this._multiDrawCount;
    // neighbouring ranges join up, which keeps the list short when most of a tissue is visible
    if (n && this._multiDrawStarts[n - 1] + this._multiDrawCounts[n - 1] * 4 === start * 4) { this._multiDrawCounts[n - 1] += count; return; }
    if (n === this._multiDrawStarts.length) for (const k of ['_multiDrawStarts', '_multiDrawCounts']) { const a = new Int32Array(n * 2); a.set(this[k]); this[k] = a; }
    this._multiDrawStarts[n] = start * 4; this._multiDrawCounts[n] = count; this._multiDrawCount = n + 1;
  }
  // A part, whole (-1) or in one of its lighter versions.
  part(p, level = -1) { const l = level < 0 ? null : p.levels[level]; if (l) this.push(p.block.at + l.at, l.F.length); else this.push(p.iStart, p.iCount); }
  finish() { this.visible = this._multiDrawCount > 0; }
}

// The lightest version of a part that strays less than so many cm from the whole one, out of the first most. -1 is the whole one.
export const lightest = (p, cm, most) => { const L = p.levels; let k = -1; if (L) while (k + 1 < Math.min(L.length, most) && L[k + 1].error <= cm) k++; return k; };
export const facesOf = (p, level) => (level < 0 ? p.iCount : p.levels[level].F.length) / 3;

// What lies where in the buffers: name, numbers per vertex, bytes per number, kind of number, whether it stands for -1 to 1 or 0 to 1.
const FLOAT = 5126, SHORT = 5122, BYTE = 5120, UBYTE = 5121, UINT = 5125;
const LAYOUT = [['position', 3, 4, FLOAT, false], ['aNrm', 2, 2, SHORT, true], ['aFib', 4, 1, BYTE, true], ['aMisc', 4, 1, UBYTE, true]];
const MOVING = [['aDel', 3, 4, FLOAT, false], ['aDelN', 4, 1, BYTE, true]];

// The buffers of one tissue. They live on the graphics chip only and are filled part by part, so even a whole new body
// goes over in short steps. A part takes its place at once; what it looks like follows with send().
class Batch {
  constructor(renderer, tissue, moving) { this.renderer = renderer; this.tissue = tissue; this.moving = moving; this.layout = moving ? [...LAYOUT, ...MOVING] : LAYOUT; this.parts = []; this.v = this.i = this.capV = this.capI = 0; this.gaps = []; this.users = []; this.geometry = new THREE.BufferGeometry(); }

  _make(capV, capI) {
    const gl = this.renderer.getContext(), g = new THREE.BufferGeometry(); this.renderer.resetState(); // so that making an index buffer cannot disturb a mesh drawn earlier
    const buffer = (target, bytes) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, bytes, gl.STATIC_DRAW); return b; };
    for (const [k, n, size, type, norm] of this.layout) { const a = new THREE.GLBufferAttribute(buffer(gl.ARRAY_BUFFER, capV * n * size), type, n, size, capV); a.normalized = norm; g.setAttribute(k, a); }
    g.setIndex(new THREE.GLBufferAttribute(buffer(gl.ELEMENT_ARRAY_BUFFER, capI * 4), UINT, 1, 4, capI)); return g;
  }
  free() { const gl = this.renderer.getContext(), g = this.geometry; g.dispose(); for (const a of [...Object.values(g.attributes), g.index]) if (a) gl.deleteBuffer(a.buffer); }

  reserve(nv, ni) {
    if (this.v + nv <= this.capV && this.i + ni <= this.capI) return;
    const gl = this.renderer.getContext(), old = this.geometry; let v = 0, i = 0, liveV = nv, liveI = ni; for (const p of this.parts) { liveV += p.vCount; liveI += p.iCount + (p.block?.n ?? 0); }
    const capV = Math.max(4096, Math.ceil(liveV * 1.5)), capI = Math.max(12288, Math.ceil(liveI * 1.5)), g = this._make(capV, capI), again = [], stay = new Set(), verts = [], faces = [];
    // parts that are already there move over on the chip, closing any gaps; neighbours go in one piece
    const join = (list, from, to, n) => { const l = list[list.length - 1]; if (l && l[0] + l[2] === from && l[1] + l[2] === to) l[2] += n; else list.push([from, to, n]); };
    for (const p of this.parts) { if (p.ready) { join(verts, p.vStart, v, p.vCount); if (p.vStart === v) { join(faces, p.iStart, i, p.iCount); stay.add(p); } else again.push(p); } p.vStart = v; p.iStart = i; v += p.vCount; i += p.iCount; }
    for (const p of this.parts) if (p.block) { if (stay.has(p)) join(faces, p.block.at, i, p.block.n); p.block.at = i; i += p.block.n; } // the lighter lists follow after all the whole ones
    const copy = (a, b, list, size) => { if (!list.length) return; gl.bindBuffer(gl.COPY_READ_BUFFER, a.buffer); gl.bindBuffer(gl.COPY_WRITE_BUFFER, b.buffer); for (const [from, to, n] of list) gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, from * size, to * size, n * size); };
    for (const [k, n, size] of this.layout) copy(old.attributes[k], g.attributes[k], verts, n * size); copy(old.index, g.index, faces, 4);
    this.free(); this.geometry = g; this.v = v; this.i = i; this.capV = capV; this.capI = capI; this.gaps.length = 0; for (const p of again) { this._faces(p); this._light([p]); } for (const m of this.users) m.geometry = g;
  }

  add(p) {
    // a part of exactly the same size goes where the old one was, so exchanging parts needs no new memory
    const k = this.gaps.findIndex(e => e.nv === p.vCount && e.ni === p.iCount), at = k >= 0 ? this.gaps.splice(k, 1)[0] : null; if (!at) this.reserve(p.vCount, p.iCount);
    p.vStart = at ? at.v : this.v; p.iStart = at ? at.i : this.i; p.block = at?.block ?? null; if (!at) { this.v += p.vCount; this.i += p.iCount; }
    const next = this.parts.findIndex(q => q.iStart > p.iStart); if (next < 0) this.parts.push(p); else this.parts.splice(next, 0, p); p.batch = this;
  }

  remove(p) { const k = this.parts.indexOf(p); if (k < 0) return; this.parts.splice(k, 1); if (this.parts.length) this.gaps.push({ v: p.vStart, nv: p.vCount, i: p.iStart, ni: p.iCount, block: p.block }); else { this.v = this.i = 0; this.gaps.length = 0; } }

  send(p) {
    const gl = this.renderer.getContext(), src = pack(p), at = this.geometry.attributes;
    for (const [k, n, size] of this.layout) { gl.bindBuffer(gl.ARRAY_BUFFER, at[k].buffer); gl.bufferSubData(gl.ARRAY_BUFFER, p.vStart * n * size, src[k], 0, p.vCount * n); }
    this._faces(p); this._light([p]); p.ready = true;
  }
  // Takes the lighter lists of several parts, [part, levels] each. New ones go to the end of the buffer in one piece.
  lighten(list) {
    const all = L => L.reduce((s, l) => s + l.F.length, 0), fresh = list.filter(([p, L]) => !p.block || p.block.n < all(L)), old = list.filter(e => !fresh.includes(e)); this.reserve(0, fresh.reduce((s, [, L]) => s + all(L), 0));
    for (const [p, L] of fresh) { p.block = { at: this.i, n: all(L) }; this.i += p.block.n; } for (const [p, L] of list) { let o = 0; for (const l of L) { l.at = o; o += l.F.length; } p.levels = L; }
    this._light(fresh.map(e => e[0])); for (const [p] of old) this._light([p]);
  }
  // Writes the lighter lists of parts whose blocks follow one another.
  _light(parts) { if (!parts.length || !parts[0].levels?.length) return; const gl = this.renderer.getContext(); let n = 0; for (const p of parts) n += p.block.n; const o = room('index', Uint32Array, n); let k = 0; for (const p of parts) { const v = p.vStart; let j = k; for (const { F } of p.levels) for (let t = 0; t < F.length; t++) o[j++] = F[t] + v; k += p.block.n; } gl.bindBuffer(gl.COPY_WRITE_BUFFER, this.geometry.index.buffer); gl.bufferSubData(gl.COPY_WRITE_BUFFER, parts[0].block.at * 4, o, 0, n); }
  _faces(p) { const gl = this.renderer.getContext(), F = p.F, n = p.iCount, v = p.vStart, o = room('index', Uint32Array, n); for (let t = 0; t < n; t++) o[t] = F[t] + v; gl.bindBuffer(gl.COPY_WRITE_BUFFER, this.geometry.index.buffer); gl.bufferSubData(gl.COPY_WRITE_BUFFER, p.iStart * 4, o, 0, n); }
}

// Working space that is used over and over, so sending parts leaves nothing to clean up.
const rooms = {}, room = (k, T, n) => (rooms[k]?.length >= n ? rooms[k] : (rooms[k] = new T(Math.ceil(n * 1.25))));

// A part in the form the shaders read. The result is overwritten by the next call.
function pack(p) {
  const n = p.vCount, { P, F, D } = p, at = p.geometry.attributes, N = floats(at.normal, 3, n) || normalsOf(P, F), fib = floats(at.aFibre, 3, n), cav = floats(at.aCavity, 1, n), { A, T } = p;
  const aNrm = room('nrm', Int16Array, n * 2), aFib = room('fib', Int8Array, n * 4), aMisc = room('misc', Uint8Array, n * 4), lo = p.index & 255, hi = p.index >> 8, mask = p.overlay ? floats(at.aMask, 1, n) || softEdge(P, F, n) : cav; packOct(N, n, aNrm);
  for (let i = 0, k = 0, j = 0; i < n; i++, k += 4, j += 3) {
    if (fib) { aFib[k] = Math.round(clamp(fib[j], -1, 1) * 127); aFib[k + 1] = Math.round(clamp(fib[j + 1], -1, 1) * 127); aFib[k + 2] = Math.round(clamp(fib[j + 2], -1, 1) * 127); } else aFib[k] = aFib[k + 1] = aFib[k + 2] = 0;
    aFib[k + 3] = T ? Math.round(clamp(T[i], 0, 1) * 127) : 0; aMisc[k] = mask ? Math.round(clamp(mask[i], 0, 1) * 255) : 0; aMisc[k + 1] = A ? Math.round(clamp(A[i], 0, 1) * 255) : 0; aMisc[k + 2] = lo; aMisc[k + 3] = hi;
  }
  const src = { position: P, aNrm, aFib, aMisc }; if (!p.batch.moving) return src;
  let M = floats(at.aDeltaNormal, 3, n); if (D && !M) { const Q = new Float32Array(n * 3); for (let i = 0; i < Q.length; i++) Q[i] = P[i] + D[i]; const a = normalsOf(Q, F), b = at.normal ? normalsOf(P, F) : N; M = new Float32Array(n * 3); for (let i = 0; i < Q.length; i++) M[i] = a[i] - b[i]; }
  const aDelN = room('delN', Int8Array, n * 4); for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) aDelN[i * 4 + k] = M ? Math.round(clamp(M[i * 3 + k] / 2, -1, 1) * 127) : 0; aDelN[i * 4 + 3] = 0; } if (D) { const m = markOf(p); for (let i = 0; i < n; i++) aDelN[i * 4 + 3] = Math.round(m[i] * 127); }
  src.aDel = D || room('del', Float32Array, n * 3).fill(0); src.aDelN = aDelN; return src;
}

const S = 32767;
function packOct(N, n, o) {
  for (let i = 0; i < n; i++) {
    let x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2]; const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1; x /= s; y /= s; z /= s;
    if (z < 0) { const a = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1), b = (1 - Math.abs(x)) * (y >= 0 ? 1 : -1); x = a; y = b; }
    o[i * 2] = Math.round(x * S); o[i * 2 + 1] = Math.round(y * S);
  }
}

// Plain numbers from any three.js attribute, including packed and interleaved ones.
function floats(a, size, n) {
  if (!a) return null;
  if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute && a.itemSize === size) return a.array;
  const o = new Float32Array(n * size), get = ['getX', 'getY', 'getZ', 'getW'];
  for (let i = 0; i < n; i++) for (let k = 0; k < Math.min(size, a.itemSize); k++) o[i * size + k] = a[get[k]](i);
  return o;
}

// The normals of a part as plain numbers, kept for the next time.
export const normalsFor = p => p.N ??= floats(p.geometry.attributes.normal, 3, p.geometry.attributes.position.count) || normalsOf(p.P, p.F);

// How far the finding pushes each point of a part outwards, in cm, and the most of it.
export const pushOf = p => { if (p.push) return p.push; const { D, vCount: n } = p, S = new Float32Array(n); let most = 0; if (D) { const N = normalsFor(p); for (let i = 0, j = 0; i < n; i++, j += 3) { S[i] = Math.max(0, D[j] * N[j] + D[j + 1] * N[j + 1] + D[j + 2] * N[j + 2]); if (S[i] > most) most = S[i]; } } return p.push = { S, most }; };

// How strongly a mark of the finding colours each point, 0 to 1. The push is evened over some millimetres of surface first, whatever
// the size of the triangles, and small pushes count for more than their share. So a rim reads as one soft band and not as spots.
const REACH = 0.28, FULL = 0.028;   // cm: how far a point is felt, and the push that gives the full colour
function markOf(p) {
  const { S, most } = pushOf(p), { P, F, vCount: n } = p, m = new Float32Array(n); if (most <= 0.04) return m;
  const at = (x, y, z) => (Math.floor(x / REACH) + 512) * 1048576 + (Math.floor(y / REACH) + 512) * 1024 + Math.floor(z / REACH) + 512, hot = new Set(), A = new Float32Array(n), near = new Map(), fine = new Map(), c = 0.045;
  for (let i = 0; i < n; i++) if (S[i] > 0.002) for (let q = 0; q < 27; q++) hot.add(at(P[i * 3] + (q % 3 - 1) * REACH, P[i * 3 + 1] + (Math.floor(q / 3) % 3 - 1) * REACH, P[i * 3 + 2] + (Math.floor(q / 9) - 1) * REACH));
  for (let t = 0; t < F.length; t += 3) { const [a, b, d] = [F[t] * 3, F[t + 1] * 3, F[t + 2] * 3], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2], s = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx); for (let k = 0; k < 3; k++) A[F[t + k]] += s; }
  for (let i = 0; i < n; i++) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (!hot.has(at(x, y, z))) continue; const k = `${Math.floor(x / c)},${Math.floor(y / c)},${Math.floor(z / c)}`, a = A[i] + 1e-9; let e = fine.get(k); if (!e) { fine.set(k, e = [0, 0, 0, 0, 0]); } e[0] += a; e[1] += a * S[i]; e[2] += a * x; e[3] += a * y; e[4] += a * z; } // points that lie close together count as one
  for (const [a, s, x, y, z] of fine.values()) { const k = at(x / a, y / a, z / a); (near.get(k) ?? near.set(k, []).get(k)).push(x / a, y / a, z / a, a, s); }
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (!hot.has(at(x, y, z))) continue; let w = 0, s = 0;
    for (let q = 0; q < 27; q++) { const l = near.get(at(x + (q % 3 - 1) * REACH, y + (Math.floor(q / 3) % 3 - 1) * REACH, z + (Math.floor(q / 9) - 1) * REACH)); if (l) for (let j = 0; j < l.length; j += 5) { const dx = l[j] - x, dy = l[j + 1] - y, dz = l[j + 2] - z, r = 1 - (dx * dx + dy * dy + dz * dz) / (REACH * REACH); if (r > 0) { w += r * r * l[j + 3]; s += r * r * l[j + 4]; } } }
    const t = clamp(((w ? s / w : S[i]) - 0.0015) / FULL, 0, 1); m[i] = t * (2 - t);
  }
  return m;
}

function normalsOf(P, F) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < F.length; t += 3) {
    const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; N[a] += x; N[a + 1] += y; N[a + 2] += z; N[b] += x; N[b + 1] += y; N[b + 2] += z; N[c] += x; N[c + 1] += y; N[c + 2] += z;
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}

// Long, middle and short axes of a part, and its half-size along each.
function axesOf(P, n) {
  let mx = 0, my = 0, mz = 0; for (let i = 0; i < n; i++) { mx += P[i * 3]; my += P[i * 3 + 1]; mz += P[i * 3 + 2]; } mx /= n; my /= n; mz /= n;
  const C = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < n; i++) { const x = P[i * 3] - mx, y = P[i * 3 + 1] - my, z = P[i * 3 + 2] - mz; C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z; }
  const A = [[C[0], C[1], C[2]], [C[1], C[3], C[4]], [C[2], C[4], C[5]]], V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 24; it++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) { // Jacobi rotations
    if (Math.abs(A[p][q]) < 1e-12) continue; const th = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]), c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = c * a - s * b; A[q][k] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
  }
  const axes = [0, 1, 2].map(k => [V[0][k], V[1][k], V[2][k]]), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const d = P[i * 3] * axes[k][0] + P[i * 3 + 1] * axes[k][1] + P[i * 3 + 2] * axes[k][2]; if (d < lo[k]) lo[k] = d; if (d > hi[k]) hi[k] = d; }
  const list = axes.map((a, k) => ({ a, half: (hi[k] - lo[k]) / 2, mid: (hi[k] + lo[k]) / 2 })).sort((p, q) => q.half - p.half);
  const c = [0, 1, 2].map(i => list.reduce((s, e) => s + e.a[i] * e.mid, 0));
  return { list, centre: c };
}

// For overlays without aMask: 1 inside, falling to 0 at the edge of the patch.
function softEdge(P, F, n) {
  const seen = new Map(), key = (a, b) => (a < b ? a * n + b : b * n + a), near = Array.from({ length: n }, () => []), d = new Float32Array(n).fill(Infinity), m = new Float32Array(n).fill(1);
  for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) { const a = F[t + k], b = F[t + (k + 1) % 3], q = key(a, b); seen.set(q, (seen.get(q) || 0) + 1); near[a].push(b); near[b].push(a); }
  const todo = []; for (const [q, c] of seen) if (c === 1) for (const v of [Math.floor(q / n), q % n]) if (d[v]) { d[v] = 0; todo.push(v); } if (!todo.length) return m;
  let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < n * 3; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); } const size = [0, 1, 2].map(k => hi[k] - lo[k]).sort((a, b) => a - b), R = clamp(size[1] * 0.18, 0.05, 0.45);
  for (let i = 0; i < todo.length; i++) { const a = todo[i]; for (const b of near[a]) { const e = d[a] + Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]); if (e < d[b] - 1e-6 && e < R * 1.5) { d[b] = e; todo.push(b); } } }
  for (let i = 0; i < n; i++) m[i] = clamp(d[i] / R, 0, 1); return m;
}

export class PartStore {
  constructor(renderer) {
    this.renderer = renderer; this.waiting = []; this.byId = new Map(); this.slots = new Array(MAX_PARTS).fill(null); this.batches = new Map(); this.onBatch = null; this.lighter = null; this.triangles = 0; this.version = 0;
    this.data = new Float32Array(ROWS * PER_ROW * TEXELS * 4);
    this.tex = new THREE.DataTexture(this.data, PER_ROW * TEXELS, ROWS, THREE.RGBAFormat, THREE.FloatType); this.tex.needsUpdate = true;
    this.ends = new Float32Array(ROWS * PER_ROW * ENDS * 8); this.endTex = new THREE.DataTexture(this.ends, PER_ROW * ENDS * 2, ROWS, THREE.RGBAFormat, THREE.FloatType); this.endTex.needsUpdate = true;
  }

  // Places where a part ends in the open: over length cm from there it goes from nothing to its full self. With normal, which points into
  // the part, everything behind the plane is gone, as far as radius cm from the point; without it, a ball round the point.
  fade(p, list) {
    const L = list ?? [], o = p.index * ENDS * 8, d = this.ends; if (L.length > ENDS) throw new Error(`fades of ${p.id}: at most ${ENDS}`); if (!L.length && !p.ends) return;
    d.fill(0, o, o + ENDS * 8); L.forEach(({ point, length = 1, normal = null, radius = 1e3 }, k) => { const at = Array.isArray(point) ? point : point?.toArray?.() ?? [], n = normal && (Array.isArray(normal) ? normal : normal.toArray()), l = n ? Math.hypot(...n) : 1; if (at.length < 3 || !at.every(Number.isFinite) || !(length > 0) || !(l > 1e-6)) throw new Error(`fades of ${p.id}: each needs a point and a length above 0`); d.set([at[0], at[1], at[2], length, ...(n ? [n[0] / l, n[1] / l, n[2] / l, radius] : [0, 0, 0, 0])], o + k * 8); });
    p.ends = L.length; this.endTex.needsUpdate = true;
  }

  put(p, texel, x, y, z, w) { const o = (p.index * TEXELS + texel) * 4, d = this.data; if (d[o] === x && d[o + 1] === y && d[o + 2] === z && d[o + 3] === w) return; d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = w; this.tex.needsUpdate = true; }
  putAt(p, texel, k, v) { const o = (p.index * TEXELS + texel) * 4 + k; if (this.data[o] !== v) { this.data[o] = v; this.tex.needsUpdate = true; } }

  // The colour that soaks into a part. If it goes only where the finding pushes the surface out (p.moved), the strength is stored
  // below zero, on top of how far that is at most, in hundredths of a millimetre. Less than 0.4 mm is nothing to point at.
  tint(p) { const [r, g, b, s] = p.tint, far = p.moved && !p.overlay ? pushOf(p).most : 0; this.put(p, 1, r, g, b, !p.moved || p.overlay ? s : far > 0.04 ? -s : 0); }

  add({ id, geometry, tissue, closed = false, group = null, overlay = false }) {
    if (id === undefined || id === null) throw new Error('addPart needs an id');
    const ti = TISSUES.indexOf(tissue); if (ti < 0 && !(overlay && tissue == null)) throw new Error(`addPart ${id}: unknown tissue "${tissue}"`);
    const pa = geometry?.attributes?.position; if (!pa) throw new Error(`addPart ${id}: geometry has no position attribute`);
    if (this.byId.has(id)) this.remove(id);
    const index = this.slots.indexOf(null); if (index < 0) throw new Error(`addPart ${id}: more than ${MAX_PARTS} parts`);
    const at = geometry.attributes, n = pa.count, P = floats(pa, 3, n), F = geometry.index ? geometry.index.array : Uint32Array.from({ length: n - n % 3 }, (_, i) => i), D = floats(at.aDelta, 3, n), fib = floats(at.aFibre, 3, n), moving = !!(D || at.aDeltaNormal);
    // the arrays stay where they are: they are read again for cuts, and to refill the buffers if the browser loses them
    const p = { id, index, geometry, P, F, D, A: floats(at.aAffected, 1, n), T: floats(at.aTendon, 1, n), tissue: tissue ?? null, ti, group, overlay: !!overlay, closed: !!closed, vCount: n, iCount: F.length, opacity: 1, finding: 0, tint: null, tintAmount: 0, ready: false, levels: null, block: null, now: -1, ends: 0 };

    let reach = 0; if (D) for (let i = 0; i < n * 3; i += 3) reach = Math.max(reach, D[i] * D[i] + D[i + 1] * D[i + 1] + D[i + 2] * D[i + 2]); reach = Math.sqrt(reach);
    const box = new THREE.Box3().setFromArray(P.length > n * 3 ? P.subarray(0, n * 3) : P); if (reach) box.expandByScalar(reach);
    p.box = box; p.sphere = box.getBoundingSphere(new THREE.Sphere()); p.reach = reach;
    const ax = axesOf(P, n); p.axes = ax;
    // mean fibre direction, used inside cut faces; fibres have no sign, so line them up before averaging
    let f = ax.list[0].a; if (fib) { const m = [0, 0, 0]; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 2000))) { const s = Math.sign(fib[i * 3] * f[0] + fib[i * 3 + 1] * f[1] + fib[i * 3 + 2] * f[2]) || 1; for (let k = 0; k < 3; k++) m[k] += fib[i * 3 + k] * s; } const l = Math.hypot(...m); if (l > 1e-3) f = m.map(x => x / l); }
    p.fibre = f;

    const kind = overlay ? 'overlay' : tissue, key = kind + (moving ? '+' : ''); let b = this.batches.get(key);
    if (!b) { b = new Batch(this.renderer, kind, moving); b.key = key; b.ti = ti; b.reserve(n, F.length); this.batches.set(key, b); this.onBatch?.(b); }
    b.add(p); if (!overlay) this.lighter?.want(p); this.waiting.push(p); this.slots[index] = p; this.byId.set(id, p); this.triangles += F.length / 3; this.version++;
    this.put(p, 0, 1, 0, ((index * 0.61803398875) % 1 + 1) % 1, 0); this.put(p, 1, 0, 0, 0, 0);
    ax.list.forEach((e, k) => this.put(p, 2 + k, ...e.a, e.half)); this.put(p, 5, ...ax.centre, p.sphere.radius); this.put(p, 6, ...f, STEPS[index & 7]); this.put(p, 7, 0, ti < 0 ? 255 : ti, 0, tissue === 'bone' ? marrowOf(id) : 0);
    return p;
  }

  remove(id) {
    const p = this.byId.get(id); if (!p) return false;
    p.batch.remove(p); p.gone = true; this.slots[p.index] = null; this.byId.delete(id); this.triangles -= p.iCount / 3; this.version++; return true;
  }

  *each() { for (const p of this.byId.values()) yield p; }

  // Sends waiting parts to the graphics chip for about ms milliseconds. True when none are left. A part is drawn once it is there.
  flow(ms = Infinity) {
    const w = this.waiting; if (!w.length) return true; const t = performance.now(); let k = 0, n = 0; if (w.some(p => p.swap)) w.sort((a, b) => !!b.swap - !!a.swap); // replacements first
    while (k < w.length && (!n || performance.now() - t < ms)) { const p = w[k++]; if (p.gone || p.ready) continue; p.batch.send(p); n++; }
    w.splice(0, k); if (n) this.version++; return !w.length;
  }

  // After the browser has taken the buffers away: new ones of the same size, and every part waits to be sent again.
  restore() { this.tex.needsUpdate = this.endTex.needsUpdate = true; for (const b of this.batches.values()) { b.geometry = b._make(b.capV, b.capI); for (const m of b.users) m.geometry = b.geometry; } this.waiting = [...this.byId.values()]; for (const p of this.waiting) p.ready = false; }
  dispose() { for (const b of this.batches.values()) b.free(); this.tex.dispose(); this.endTex.dispose(); }
}
