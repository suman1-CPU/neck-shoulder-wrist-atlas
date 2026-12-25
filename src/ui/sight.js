// What is where on the stage, as the picture shows it: which part can be seen at a place, where the middle of a part's visible piece is, and where there is free
// ground. The names go by this, so that a ring never sits on a neighbour of the part that it names.
import { faceLine, faceSpots } from './crossing.js';
import { axes, clamp, size, sub, triple } from './frame.js';

const FAR = 900, CELL = 14, WIDE = 30;   // cm: behind everything there is. px: the squares in which names look for free ground, and those for the part that a view is about
const ON = 0.05;                         // cm: a patch counts as seen where the part that it lies on is seen this close to it
const RIM = 3, STEPS = 12;               // px: how far round a place has to belong to the part as well; and how many squares deep the inside of a part is measured
const BESIDE = [7, 13], CLOSE = 0.35;     // px and cm: how far beside its place a part may lie and still be meant there
const HOLE = 22, DEEP = 0.5;              // px and cm: a part that is covered this far round a place, by things this much nearer, is seen there only through a hole
const EIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];

/** Whether a place on the stage is clear of the controls. */
export function isClear({ width, height, left, right, top, bottom, corner, nook, note }, x, y) {
  return x > left + 10 && x < width - right - 10 && y > top + 4 && y < height - bottom - 4 && !(corner && x < corner.right && !(corner.end && x < corner.left) && y > corner.top) && !(nook && x > nook.left && y < nook.bottom) && !(note && x < note.right && y < note.bottom);
}

/** Points spread over the surface of a part, no more than about `most`. Of a patch, only what it paints. */
export function surface(geometry, amount, most) {
  const P = geometry.getAttribute('position').array, D = geometry.getAttribute('aDelta')?.array, M = geometry.getAttribute('aMask')?.array, step = Math.ceil(P.length / 3 / most), all = [];
  for (let i = 0; i < P.length / 3; i += step) if (!M || M[i] > 0.4) all.push([0, 1, 2].map(k => P[i * 3 + k] + (D ? D[i * 3 + k] * amount : 0)));
  return all;
}

/** Whether a point lies on what a patch paints. */
function liesOn({ geometry, amount }, [x, y, z]) {
  const P = geometry.getAttribute('position').array, D = geometry.getAttribute('aDelta')?.array, M = geometry.getAttribute('aMask')?.array, index = geometry.index.array;
  const at = i => [0, 1, 2].map(k => P[i * 3 + k] + (D ? D[i * 3 + k] * amount : 0) - [x, y, z][k]);
  for (let t = 0; t < index.length; t += 3) {
    const i = index[t]; if (M && M[i] <= 0.4 || Math.abs(P[i * 3] - x) > 0.6 || Math.abs(P[i * 3 + 1] - y) > 0.6 || Math.abs(P[i * 3 + 2] - z) > 0.6) continue;
    if (toTriangle(at(i), at(index[t + 1]), at(index[t + 2])) < ON) return true;
  }
  return false;
}
/** How far the origin is from a triangle, by way of a few places on it. Close enough for triangles of a millimetre or two. */
function toTriangle(a, b, c) {
  let least = Infinity;
  for (let u = 0; u <= 6; u++) for (let v = 0; v <= 6 - u; v++) { const w = 6 - u - v; least = Math.min(least, Math.hypot(...a.map((_, k) => (a[k] * u + b[k] * v + c[k] * w) / 6))); }
  return least;
}

/** `shapeOf(id)` gives the mesh of a part, its state from normal to this case, and the plane of the cut that goes through it, if there is one. `subject()` names the parts
    that the view is about, and `bent()` says whether a movement is open: then no part is where its mesh is. */
export function createSight({ engine, parts, room, shapeOf, subject, bent }) {
  /** Parts that count as one for a name: the pieces of a nerve, the ring and the core of a disc, and the white and the grey of the cord. */
  function akin(a, b) {
    const one = parts.get(a), two = parts.get(b), tail = id => id.match(/_([ctl]\d+(?:_[ctl]\d+)?(?:_[rl])?)$/)?.[1];
    return a === b || Boolean(one && two && one.sys === two.sys && (one.sys === 'cord' || ['nerve', 'disc'].includes(one.sys) && tail(a) && tail(a) === tail(b)));
  }
  /** The point of a part that can be seen at this place, or null if something else is there. Undefined while a movement is open, and false while the engine is busy with a
      saved picture or the other body. */
  function look(x, y, id) {
    if (bent()) return undefined;
    if (engine.busy || engine.held) return false;
    const hit = engine.pick(x, y);
    if (!hit) return null;
    const point = triple(hit.point), part = parts.get(id), under = parts.get(hit.id);
    return (part?.overlay ? (part.on ? part.on === hit.id : under?.sys === part.sys) && liesOn(shapeOf(id), point) : akin(hit.id, id)) ? point : null;
  }
  /** The same, but not for a place at the very edge of the part, or for a mere speck of it. */
  function sure(x, y, id) {
    const point = look(x, y, id); let round = 0;
    if (point) for (const [dx, dy] of EIGHT) if (look(x + dx * RIM, y + dy * RIM, id) && ++round === 2) return point;
    return point && null;
  }
  /** Is a part seen at this place only through a hole in what lies in front of it? Then its name would seem to belong to what is round the hole. */
  function sunk(x, y, id, point) {
    const eye = triple(engine.getView().position), far = size(sub(point, eye)); let ways = 0;   // ways out of the hole
    for (const [dx, dy] of EIGHT) { const hit = engine.pick(x + dx * HOLE, y + dy * HOLE); if ((!hit || akin(hit.id, id) || size(sub(triple(hit.point), eye)) > far - DEEP) && ++ways === 2) return false; }
    return true;
  }
  /** The part close beside a place on the stage where it should be, but does not quite show: at a point no further than a few millimetres from the one that is meant. */
  function beside(x, y, id, near) {
    for (const far of BESIDE) for (const [dx, dy] of EIGHT) { const point = look(x + dx * far, y + dy * far, id); if (point && size(sub(point, near)) < CLOSE) return sure(x + dx * (far + RIM), y + dy * (far + RIM), id) ?? sure(x + dx * far, y + dy * far, id) ?? point; }
    return null;
  }
  /** Places where a part can be seen now, the middle of its largest visible piece first. No further than `roam` cm from `near`, and then the nearer the better. Whether they
      are really seen has to be checked on the picture. */
  function middle(id, near, roam) {
    const shape = shapeOf(id);
    if (!shape || bent()) return [];
    const { geometry, amount, plane } = shape, patch = parts.get(id).overlay, free = room(), seen = [];
    const add = (points, face) => { for (const point of points) { const far = size(sub(point, near)); if (far > roam) continue; const { x, y, visible, occluded } = engine.project(point); if (visible && !occluded && isClear(free, x, y)) seen.push({ point, x, y, far, face }); } };
    if (plane) add(patch ? faceLine(geometry, amount, plane) : faceSpots(geometry, amount, plane, 14), true);
    add(surface(geometry, amount, 900), false);
    if (!seen.length) return [];
    const xs = seen.map(({ x }) => x), ys = seen.map(({ y }) => y), wide = Math.max(...xs) - Math.min(...xs) + 1, high = Math.max(...ys) - Math.min(...ys) + 1;
    const cell = clamp(Math.sqrt(wide * high / seen.length) * 1.7, 5, 40), key = (a, b) => a * 10000 + b, full = new Set(), centre = [xs, ys].map(all => all.reduce((a, b) => a + b, 0) / seen.length);
    for (const at of seen) { at.a = Math.floor(at.x / cell); at.b = Math.floor(at.y / cell); full.add(key(at.a, at.b)); }
    const deep = new Map(), depth = ({ a, b }) => {   // how many squares it is to the edge of what can be seen
      if (!deep.has(key(a, b))) { let k = 1; while (k < STEPS && EIGHT.every(([dx, dy]) => full.has(key(a + Math.round(dx * k), b + Math.round(dy * k))))) k++; deep.set(key(a, b), k); }
      return deep.get(key(a, b));
    };
    for (const at of seen) at.worth = depth(at) + (at.face ? 1.5 : 0) - (roam < Infinity ? 3 * at.far / roam : 1.5 * Math.hypot(at.x - centre[0], at.y - centre[1]) / Math.hypot(wide, high));
    const best = [], apart = (at, least) => best.every(({ x, y }) => Math.hypot(x - at.x, y - at.y) >= least);
    seen.sort((a, b) => b.worth - a.worth);
    // the best places, and then some all over the part: see-through parts may lie in front of the best ones
    for (const [least, most] of [[9, 14], [Math.max(9, Math.hypot(wide, high) / 8), 24]]) for (const at of seen) { if (best.length === most) break; if (apart(at, least)) best.push(at); }
    return best.map(({ point }) => point);
  }

  /** What there is at a place on the stage: 0 nothing, 1 the model, 2 what the view is about. It holds until something moves, and its `sketch` tells one state from another. */
  function terrain() {
    const view = engine.getView(), { right, up, back } = axes(view), { width, height } = room(), eye = triple(view.position), half = FAR * Math.tan(view.fov * Math.PI / 360), known = new Map();
    const covered = (x, y) => engine.project(eye.map((v, i) => v - back[i] * FAR + (right[i] * (2 * x - width) + up[i] * (height - 2 * y)) * half / height)).occluded;   // a point behind everything is hidden there
    const square = (x, y) => `${Math.floor(x / WIDE)} ${Math.floor(y / WIDE)}`;
    let about = null;
    const what = (x, y) => {
      about ??= new Set(core().map(point => engine.project(point)).filter(({ visible, occluded }) => visible && !occluded).map(({ x, y }) => square(x, y)));
      if (about.has(square(x, y))) return 2;
      const a = Math.floor(x / CELL), b = Math.floor(y / CELL), key = a * 1000 + b;
      if (!known.has(key)) known.set(key, covered((a + 0.5) * CELL, (b + 0.5) * CELL) ? 1 : 0);
      return known.get(key);
    };
    what.sketch = Array.from({ length: 48 }, (_, i) => covered((i % 8 + 0.5) * width / 8, (Math.floor(i / 8) + 0.5) * height / 6) ? 1 : 0).join('');
    return what;
  }
  /** Points on what the view is about: on the cut face, where a cut goes through it. */
  const core = () => subject().flatMap(id => {
    const { geometry, amount, plane } = shapeOf(id), face = plane && !parts.get(id).overlay ? faceSpots(geometry, amount, plane) : [];
    return face.length ? face : surface(geometry, amount, 200);
  });

  return { akin, look, sure, beside, sunk, middle, terrain };
}
