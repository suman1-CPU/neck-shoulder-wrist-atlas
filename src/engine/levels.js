// levels.js: lighter versions of a part for while the model moves. Only the list of triangles gets shorter. The vertices and
// everything that belongs to them are shared with the full version, so a level costs little memory and nothing can jump.
import { MeshoptSimplifier as M } from './lib/meshopt_simplifier.js';

export const ready = M.ready;
// A surface normal or a fibre direction that is off by its whole length counts as so many cm.
const NORMAL = 0.03, FIBRE = 0.02;

// Side of a square as large as the triangles round one vertex, on average, in cm.
function areaRound(P, F, n) { let a = 0; for (let t = 0; t < F.length; t += 3) { const i = F[t] * 3, j = F[t + 1] * 3, k = F[t + 2] * 3, ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2]; a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; } return Math.sqrt(3 * a / n); }

// Whether 99 of 100 points of the whole surface lie within reach cm of the lighter one.
function near(P, F, n, step, reach) {
  const cells = new Map(), big = []; let size = 0; for (let t = 0; t < F.length; t += 3) size += Math.abs(P[F[t] * 3] - P[F[t + 1] * 3]) + Math.abs(P[F[t] * 3 + 1] - P[F[t + 1] * 3 + 1]) + Math.abs(P[F[t] * 3 + 2] - P[F[t + 1] * 3 + 2]); size = Math.max(size / F.length * 3, reach * 2); const cell = x => Math.floor(x / size) + 4096;
  for (let t = 0; t < F.length; t += 3) { const i = F[t] * 3, j = F[t + 1] * 3, k = F[t + 2] * 3, lo = [0, 0, 0], hi = [0, 0, 0]; for (let q = 0; q < 3; q++) { lo[q] = cell(Math.min(P[i + q], P[j + q], P[k + q]) - reach); hi[q] = cell(Math.max(P[i + q], P[j + q], P[k + q]) + reach); }
    if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 500) { big.push(t); continue; } for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const h = (x * 8192 + y) * 8192 + z, l = cells.get(h); if (l) l.push(t); else cells.set(h, [t]); } }
  let all = 0, off = 0; for (let v = 0; v < n; v += step) { const p = v * 3, l = cells.get((cell(P[p]) * 8192 + cell(P[p + 1])) * 8192 + cell(P[p + 2])); all++; if (!(l && l.some(t => within(P, p, F, t, reach)) || big.some(t => within(P, p, F, t, reach)))) off++; } return off <= all * 0.01;
}
// Whether point p lies within reach of triangle t.
function within(P, p, F, t, reach) {
  const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2], wx = P[p] - P[a], wy = P[p + 1] - P[a + 1], wz = P[p + 2] - P[a + 2], uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz, wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz, d = uu * vv - uv * uv, r = reach * reach;
  const at = (s, q) => { const x = wx - ux * s - vx * q, y = wy - uy * s - vy * q, z = wz - uz * s - vz * q; return x * x + y * y + z * z <= r; }, clip = x => (x < 0 ? 0 : x > 1 ? 1 : x);
  if (d > 1e-18) { const s = (vv * wu - uv * wv) / d, q = (uu * wv - uv * wu) / d; if (s >= 0 && q >= 0 && s + q <= 1) return at(s, q); } const e = uu + vv - 2 * uv, k = e > 0 ? clip((wv - wu + uu - uv) / e) : 0; return at(uu > 0 ? clip(wu / uu) : 0, 0) || at(0, vv > 0 ? clip(wv / vv) : 0) || at(1 - k, k);
}

// P positions, F triangles, N normals or null, D change vectors or null, B fibre directions or null, n number of vertices, errors: how far each version may
// stray in cm, counting the affected shape as well as the normal one. Gives [{ F, error }], each a good deal shorter than the one before.
export function makeLevels({ P, F, N, D, B, n, errors }) {
  // The simplifier multiplies what belongs to a vertex by the area round it, measured with the part's size as 1. Dividing by the
  // usual area round a vertex turns such errors back into plain cm; where the mesh is already coarser they count for more, never for less.
  const size = M.getScale(P, 3), round = areaRound(P, F, n) / size, one = 1 / (size * Math.max(round, 1e-6)), per = (N ? 3 : 0) + (D ? 3 : 0) + (B ? 3 : 0), A = new Float32Array(n * per), weights = [], out = []; if (!(size > 0) || F.length < 600) return out;
  let at = 0; for (const [a, w] of [[N, NORMAL * one], [D, one], [B, FIBRE * one]]) { if (!a) continue; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) A[i * per + at + k] = a[i * 3 + k]; at += 3; weights.push(w, w, w); }
  let from = F instanceof Uint32Array ? F : new Uint32Array(F), spent = 0; const moved = D ? P.map((x, i) => x + D[i]) : null, step = Math.max(1, Math.floor(n / 500)), run = limit => (per ? M.simplifyWithAttributes(from, P, 3, A, per, weights, null, 0, limit, ['ErrorAbsolute']) : M.simplify(from, P, 3, 0, limit, ['ErrorAbsolute']))[0];
  for (const error of errors) {
    // the simplifier judges by planes and does not notice when a thin tip or edge shrinks, so every list is measured before it is used
    let G = null; for (const part of [1, 0.5, 0.25]) { const g = run((error - spent) * part); if (!g.length || g.length > from.length * 0.7) break; if (near(P, g, n, step, error * 1.15) && (!moved || near(moved, g, n, step, error * 1.15))) { G = g; break; } }
    if (!G) continue; out.push({ F: n < 65536 ? new Uint16Array(G) : G, error }); from = G; spent = error; // a list that is hardly shorter is not worth its memory
  }
  return out;
}
