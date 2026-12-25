// path.js: the sums behind a route, with no 3D library and no page, so the build and the checks run the very same code.
//
// A route is described along `s`, the distance in cm from its start. Its camera is six smooth curves over s: where it looks (x, y, z),
// from which side (`turn`, 0 = from the front, positive = towards the body's left), from how high (`lift`), and how much it takes in
// (`height`, the height of the picture in cm at the nerve). Each curve is a cubic B-spline, so speed and acceleration never jump.
export const FOV = 28;
const RAD = Math.PI / 180;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** How far back the camera stands for a picture this high. */
export const distanceFor = (height, fov = FOV) => height / (2 * Math.tan(fov * RAD / 2));
export const direction = (turn, lift) => { const c = Math.cos(lift * RAD); return [Math.sin(turn * RAD) * c, Math.sin(lift * RAD), Math.cos(turn * RAD) * c]; };

/** Value of a uniform cubic B-spline with control values `c`, at u from 0 to 1. The first and last control values lie outside the curve. */
export function spline(c, u) {
  const n = c.length - 3, x = clamp(u, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i, g = 1 - f;
  return (g * g * g * c[i] + (3 * f * f * f - 6 * f * f + 4) * c[i + 1] + (3 * g * g * g - 6 * g * g + 4) * c[i + 2] + f * f * f * c[i + 3]) / 6;
}
/**
 * The camera at a place along the route: { target, turn, lift, height, position, fov }. Given several places, [s, weight] with weights that
 * add up to 1, it is the mean of them: on a fast way every small bend of the path would be a jolt.
 */
export function viewAt(route, s, wide = 1) {
  const places = Array.isArray(s) ? s : [[s, 1]], [x, y, z, turn, lift, height] = route.camera.map((c) => places.reduce((sum, [at, weight]) => sum + weight * spline(c, at / route.length), 0)), target = [x, y, z], d = distanceFor(height) * wide, dir = direction(turn, lift);
  return { target, turn, lift, height, fov: FOV, position: target.map((v, k) => v + dir[k] * d) };
}
/** The nerve itself at a place along the route. */
export function nerveAt(route, s) {
  const { line } = route, n = line.length / 3 - 1, x = clamp(s / route.length, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), f = x - i; return [0, 1, 2].map((k) => line[i * 3 + k] + (line[i * 3 + 3 + k] - line[i * 3 + k]) * f);
}
/** How solid a part is at a place along the route. `keys` are [s, value] pairs; between two of them the change eases in and out. */
export function levelAt(keys, s) {
  if (s <= keys[0][0]) return keys[0][1]; if (s >= keys.at(-1)[0]) return keys.at(-1)[1];
  let i = 1; while (keys[i][0] < s) i++; const [a, va] = keys[i - 1], [b, vb] = keys[i], f = (s - a) / (b - a); return va + (vb - va) * f * f * (3 - 2 * f);
}

// ---- time. The camera keeps an even pace as the eye sees it: so many tenths of the picture per second, and slower where it has to turn.
const PACE = 0.2;       // of the picture's height, per second
const SWING = 21;       // degrees per second
const EASE = 1.1;       // seconds to start or to stop
/**
 * The clock of a route: { total, at(time) -> s, when(s) -> time, legs }.
 * It rests at every stop for the stop's own `rest`, and starts and ends gently.
 */
export function clock(route, step = 0.05) {
  const n = Math.max(2, Math.round(route.length / step)), effort = new Float64Array(n + 1); let old = viewAt(route, 0);
  for (let i = 1; i <= n; i++) {   // effort = seconds at an even pace
    const now = viewAt(route, route.length * i / n), move = Math.hypot(...now.target.map((v, k) => v - old.target[k])) / ((now.height + old.height) / 2) / PACE, a = direction(now.turn, now.lift), b = direction(old.turn, old.lift), swing = Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)) / RAD / SWING, zoom = Math.abs(Math.log(now.height / old.height)) / 0.3;
    effort[i] = effort[i - 1] + Math.sqrt(move * move + swing * swing + zoom * zoom); old = now;
  }
  const effortAt = (s) => { const x = clamp(s / route.length, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)); return effort[i] + (effort[i + 1] - effort[i]) * (x - i); };
  const placeAt = (e) => { let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (effort[m] <= e) lo = m; else hi = m; } const d = effort[hi] - effort[lo]; return route.length * (lo + (d > 0 ? clamp((e - effort[lo]) / d, 0, 1) : 0)) / n; };
  // one leg from each stop to the next, and from the last stop to the end
  const marks = [...new Set([0, ...route.stops.map((stop) => stop.s), route.length])], rest = (s) => route.stops.find((stop) => stop.s === s)?.rest ?? 0, legs = []; let time = 0;
  marks.forEach((s, i) => {
    const pause = rest(s); if (pause) { legs.push({ from: time, to: time + pause, s }); time += pause; } if (i === marks.length - 1) return;
    const a = effortAt(s), b = effortAt(marks[i + 1]), way = b - a, ease = Math.min(EASE, way), length = way + ease;   // even pace between two soft ramps
    legs.push({ from: time, to: time + length, a, way, ease }); time += length;
  });
  const ramp = (x) => (x - Math.sin(Math.PI * x) / Math.PI) / 2;   // distance covered while speeding up from 0 to 1 in unit time
  const covered = ({ way, ease, from, to }, now) => { const t = now - from, all = to - from; if (t <= ease) return ease * ramp(t / ease); if (t >= all - ease) return way - ease * ramp((all - t) / ease); return ease / 2 + (t - ease); };
  const at = (now) => { if (now <= 0) return 0; const leg = legs.find((l) => now < l.to); if (!leg) return route.length; return leg.way === undefined ? leg.s : placeAt(leg.a + covered(leg, now)); };
  /** The moment the route reaches s. At a stop this is the end of the rest, so that play moves on at once. */
  const when = (s) => { const stop = legs.find((l) => l.way === undefined && Math.abs(l.s - s) < 1e-6); if (stop) return stop.to; let lo = 0, hi = time; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (at(m) < s) lo = m; else hi = m; } return hi; };
  return { total: time, at, when, legs, effort: effortAt };
}
