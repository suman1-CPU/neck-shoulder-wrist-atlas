// Where a cut goes through a part. A name whose own point the cut has taken away, or hidden, then points at the part's face on the cut instead, and names keep
// off the face of the part that a view is about.
import { dot, sub, unit } from './frame.js';

const DEEP = 0.25;   // cm: how far inside the edge of a large face the point lies. In anything thinner it lies in the middle
let away = new Float32Array(0);

/** The outline of a part on a cut, as edges in the plane, seen from the point of the plane that lies under `near`. Null where the cut misses the part.
    `amount` is the state of the finding, 0 to 1, and the side that the normal points to is the one taken away. */
function outline(geometry, amount, { point, normal }, near) {
  const P = geometry.getAttribute('position').array, D = amount && geometry.getAttribute('aDelta')?.array, index = geometry.index?.array, n = unit(normal), at = dot(point, n), count = P.length / 3;
  const place = i => D ? [P[i * 3] + D[i * 3] * amount, P[i * 3 + 1] + D[i * 3 + 1] * amount, P[i * 3 + 2] + D[i * 3 + 2] * amount] : [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  if (away.length < count) away = new Float32Array(count);
  let low = Infinity, high = -Infinity;
  for (let i = 0, k = 0; i < count; i++, k += 3) {
    const far = (D ? (P[k] + D[k] * amount) * n[0] + (P[k + 1] + D[k + 1] * amount) * n[1] + (P[k + 2] + D[k + 2] * amount) * n[2] : P[k] * n[0] + P[k + 1] * n[1] + P[k + 2] * n[2]) - at;
    away[i] = far; if (far < low) low = far; if (far > high) high = far;
  }
  if (!(low < 0 && high > 0)) return null;
  const u = unit(Math.abs(n[0]) < 0.8 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]]), v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const drop = dot(near, n) - at, foot = near.map((c, i) => c - drop * n[i]), flat = p => { const q = sub(p, foot); return [dot(q, u), dot(q, v)]; };
  const edges = [], cross = (i, k) => { const a = place(i), b = place(k), t = away[i] / (away[i] - away[k]); return flat(a.map((c, j) => c + (b[j] - c) * t)); };
  for (let t = 0, all = index ? index.length : count; t < all; t += 3) {
    const [a, b, c] = index ? [index[t], index[t + 1], index[t + 2]] : [t, t + 1, t + 2], A = away[a] > 0, B = away[b] > 0, C = away[c] > 0;
    if (A === B && B === C) continue;
    const [one, two, three] = B === C ? [a, b, c] : A === C ? [b, c, a] : [c, a, b], p = cross(one, two), q = cross(one, three);
    if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 > 1e-12) edges.push([p, q]);
  }
  /** Back into the body, a hair on the side that is kept. */
  return edges.length ? { edges, back: (x, y) => foot.map((c, i) => c + x * u[i] + y * v[i] - 0.01 * n[i]) } : null;
}

/** The point on the cut face of a part that is nearest to `near`, or null where the cut misses the part. */
export function faceOf(geometry, amount, plane, near) {
  const cut = outline(geometry, amount, plane, near);
  if (!cut) return null;
  const { edges, back } = cut;
  let best = null, least = Infinity;
  for (const [p, q] of edges) {
    const dx = q[0] - p[0], dy = q[1] - p[1], long = dx * dx + dy * dy, s = Math.min(1, Math.max(0, -(p[0] * dx + p[1] * dy) / long)), x = p[0] + s * dx, y = p[1] + s * dy, far = x * x + y * y;
    if (far < least) { least = far; best = { x, y, side: [dy, -dx].map(w => w / Math.sqrt(long)) }; }
  }
  /** The edges that a line from the best place meets in this direction, nearest first. An odd number of them means that it starts inside the part. */
  const meets = ([dx, dy]) => edges.flatMap(([p, q]) => {
    const ex = q[0] - p[0], ey = q[1] - p[1], turn = dx * ey - dy * ex; if (Math.abs(turn) < 1e-12) return [];
    const wx = p[0] - best.x, wy = p[1] - best.y, far = (wx * ey - wy * ex) / turn, s = (wx * dy - wy * dx) / turn;
    return far > 1e-4 && s >= 0 && s < 1 ? [far] : [];
  }).sort((a, b) => a - b);
  const other = best.side.map(w => -w), [here, there] = [meets(best.side), meets(other)], [way, hits] = here.length % 2 ? [best.side, here] : there.length % 2 ? [other, there] : [best.side, []];
  const deep = hits.length ? Math.min(hits[0] / 2, DEEP) : 0;
  return back(best.x + way[0] * deep, best.y + way[1] * deep);
}

/** Points spread over the cut face of a part, in rows. None where the cut misses it. */
export function faceSpots(geometry, amount, plane, rows = 9) {
  const cut = outline(geometry, amount, plane, plane.point);
  if (!cut) return [];
  const ys = cut.edges.flat().map(([, y]) => y), low = ys.reduce((a, b) => Math.min(a, b)), step = (ys.reduce((a, b) => Math.max(a, b)) - low) / rows, spots = [];
  for (let k = 0; k < rows; k++) {
    const y = low + (k + 0.5) * step, xs = cut.edges.flatMap(([p, q]) => (p[1] > y) !== (q[1] > y) ? [p[0] + (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1])] : []).sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = xs[i] + step / 4; x < xs[i + 1]; x += step) spots.push(cut.back(x, y));
  }
  return spots;
}
/** Points along the line where a cut goes through an open sheet, such as a patch that lies on another part. */
export function faceLine(geometry, amount, plane) {
  const cut = outline(geometry, amount, plane, plane.point);
  return cut ? cut.edges.map(([p, q]) => cut.back((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) : [];
}
