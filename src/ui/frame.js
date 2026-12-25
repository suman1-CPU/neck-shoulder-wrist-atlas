// Camera sums, in centimetres, with +Y up. A view is { position, target, fov }, fov being the height angle in degrees.
// It may bring its own `up`, a direction. Without one, +Y is up on screen.
export const triple = v => Array.isArray(v) ? v : [v.x, v.y, v.z];
export const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const size = a => Math.hypot(...a);
export const unit = a => { const l = size(a) || 1; return a.map(v => v / l); };
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const tan = fov => Math.tan(fov * Math.PI / 360);

/** right, up and towards-the-viewer directions of a view */
export function axes(view) {
  const back = unit(sub(triple(view.position), triple(view.target)));
  const right = unit(cross(triple(view.up ?? [0, 1, 0]), back));
  return { right, up: cross(back, right), back };
}
export const distance = view => size(sub(triple(view.position), triple(view.target)));

/** What the controls leave free, as a share of the stage's half height, less a little air. `lift` and `slide` are how far its middle lies above the stage's, and to the right of it.
    Where a corner is taken as well, the subject goes under that corner or beside it. */
const usable = ({ width, height, left, right, top, bottom, nook, note }) => {
  const half = height / 2, free = (from, high) => ({ x: Math.max(0.2, 0.96 * (width - from - right) / 2 / half), y: Math.max(0.2, 0.96 * (height - high - bottom) / 2 / half), lift: (bottom - high) / 2 / half, slide: (from - right) / 2 / half });
  return note ? [free(left, Math.max(note.bottom, nook?.bottom ?? 0)), free(note.right, Math.max(top, nook?.bottom ?? 0))] : [free(left, top)];
};
/** Where the subject can come closest: the free place, and how far away the camera has to stay for it. */
const best = (room, need) => usable(room).map(free => ({ free, need: need(free) })).reduce((one, two) => two.need < 0.97 * one.need ? two : one);
/** Move a view the other way, so that its subject comes to the middle of what is free. */
const lifted = (view, free) => {
  const { right, up } = axes(view), far = distance(view) * tan(view.fov), by = right.map((v, i) => -(v * free.slide + up[i] * free.lift) * far);
  return { ...view, position: add(view.position, by), target: add(view.target, by) };
};

/** Move a ready-made view back just enough for its subject to clear the controls on this screen. */
export function fitView(view, room) {
  const position = triple(view.position), target = triple(view.target), d = size(sub(position, target)), t = tan(view.fov);
  const [x, y] = view.extent ?? [0.78 * d * t, 0.78 * d * t];   // half width and half height of the subject
  const { free, need } = best(room, free => Math.max(view.extent ? 0 : d, x / (free.x * t), y / (free.y * t)));
  return lifted({ ...view, position: add(target, unit(sub(position, target)), need), target }, free);
}

/** A view of a whole box from one direction, filling the usable middle of the stage. */
export function fitBox([lo, hi], direction, fov, room) {
  const target = lo.map((v, i) => (v + hi[i]) / 2), back = unit(direction), t = tan(fov);
  const { right, up } = axes({ position: add(target, back), target });
  const { free, need } = best(room, free => {
    let far = 1;
    for (let i = 0; i < 8; i++) {
      const c = sub([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]], target), depth = dot(c, back);
      far = Math.max(far, Math.abs(dot(c, right)) / (free.x * t) + depth, Math.abs(dot(c, up)) / (free.y * t) + depth);
    }
    return far;
  });
  return lifted({ position: add(target, back, need), target, fov }, free);
}

/** Turn around the target: sideways round the view's up direction, and towards it or away from it, in radians, stopping short of straight up and down. */
export function turned(view, side, lift) {
  const target = triple(view.target), top = pole(view), v = sub(triple(view.position), target), r = size(v);
  const back = unit(v), high = Math.asin(clamp(dot(back, top), -1, 1)), next = clamp(high + lift, -1.5, 1.5);
  const rest = sub(back, top.map(c => c * dot(back, top))), flat = unit(size(rest) > 1e-6 ? rest : cross([1, 0, 0], top));
  const away = add(flat.map(c => c * Math.cos(side)), cross(top, flat), Math.sin(side));
  return { ...view, target, position: add(target, add(away.map(c => c * Math.cos(next)), top, Math.sin(next)), r) };
}
export const closer = (view, k) => ({ ...view, position: add(triple(view.target), sub(triple(view.position), triple(view.target)), k) });
export const from = (view, direction) => ({ ...view, up: undefined, position: add(triple(view.target), unit(direction), distance(view)) });

const pole = ({ up }) => unit(triple(up ?? [0, 1, 0]));
/** Whether two views show the same, their `up` included. */
export const same = (a, b) => size(sub(triple(a.position), triple(b.position))) + size(sub(triple(a.target), triple(b.target))) < 0.004 * distance(b) + 0.02 && size(sub(pole(a), pole(b))) < 0.02;
/** How many screen pixels one centimetre covers at the target. */
export const pixelsPerCm = (view, height) => height / (2 * distance(view) * tan(view.fov));
