// index.js: follows a nerve from its opening in the neck to a fingertip.
//
//   const tour = await createRoute({ engine, parts, THREE, dataUrl });
//
//   parts      Map of id -> { meta, geometry }, the finished model as it is on screen, every replacement included
//   dataUrl    the folder of the body on screen, such as './data/female/'. After a change of body: dispose() of the old one, then create a new one
//
//   tour.list()          [{ id, label, clinical, stops: [{ t, name, clinical, item, point }] }]    item: a ledger id, or null where no report looked
//   tour.start(id)       goes to the start of a route, gently from the present view. Skin and fat are hidden, and what lies in front of the nerve fades as the camera passes.
//                        The nerve carries one light, neutral tone over its whole length. Violet shows only at a stop that has a finding: see mark.js
//   tour.start(id, at)   is at once at a place on it, 0 to 1. For a change of body behind engine.hold()
//   tour.set(t)          goes to a place, 0 to 1. Small steps follow the finger, a jump glides there along the nerve
//   tour.play() / tour.pause()     plays on from here, resting at every stop
//   tour.stop()          leaves the route and takes its colours off the model. The page has to set its own layers again: the engine cannot tell what they were
//   tour.on('move', ({ t, id, playing, stop }) => {})      the place has changed
//   tour.on('stop', (stop) => {})                          a stop was reached ({ index, t, name, clinical, item }) or left (null)
//   tour.dispose()       leaves the route and stops listening, for good
//   tour.fit(fn)         fn(view) may move a view to clear the page's controls. It gets { position, target, fov, extent } and returns a view.
//                        Call tour.fit() again when the controls have changed size while nothing is playing
//
// If the user turns the model, the route lets go, and takes the camera back gently on the next play or set.
// With reduced motion the camera goes from stop to stop without travelling.
import { clamp, clock, direction, levelAt, nerveAt, viewAt } from './path.js';
import { createMark } from './mark.js';

const HIDDEN = ['skin', 'fat'];         // and every part that says it goes with the skin, such as the muscles behind the skin's edge on the left
const SHORT = ['palmar_carpal_ligament_r', 'palmaris_longus_r', 'median_antebrachial_vein_r'];   // away as well: they end at the wrist, in front of the nerve
const NEAR = 0.004;                      // how close to a stop counts as being there
const LENS = 0.05;                       // radius of the lens in cm, for a soft background once the picture has settled
const TRAIL = 0.3, EVEN = [-0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8];   // on a fast way the camera is evened out over this many seconds before and after
const ease = (x) => { const u = clamp(x, 0, 1); return u * u * u * (u * (6 * u - 15) + 10); };

export async function createRoute({ engine, parts, THREE, dataUrl }) {
  if (!dataUrl) throw new Error('createRoute needs dataUrl, the folder of the body on screen');
  const file = await fetch(`${dataUrl}route.json`).then((answer) => { if (!answer.ok) throw new Error(`route.json: ${answer.status}`); return answer.json(); });
  if (file.format !== 'nerve-route' || file.version !== 1) throw new Error('route.json is not a version 1 nerve route');

  // the shapes of a route's nerves, with the finding each one moves with
  function meshes(ids) {
    const groups = new Map(); engine.setOpacity(({ id, group }) => { groups.set(id, group); return false; }, 1, 0); const lost = ids.filter((id) => !parts.get(id)?.geometry?.index); if (lost.length) console.warn(`Route: no tone on ${lost.join(', ')}, because the model does not hold them.`);
    return ids.filter((id) => !lost.includes(id)).map((id) => ({ id, geometry: parts.get(id).geometry, group: groups.get(id) ?? null }));
  }

  // one part, and for a mark that lies on a stretch of another part, that part
  function find(id) { const part = parts.get(id); return part?.geometry ? { geometry: part.geometry, on: part.meta?.overlay ? part.meta.on : null } : null; }

  const calm = matchMedia('(prefers-reduced-motion: reduce)'), heard = { move: new Set(), stop: new Set() }, tell = (name, value) => { for (const run of heard[name]) run(value); };
  const routes = file.routes.map((route) => ({ ...route, clock: clock(route), stops: route.stops.map((stop, index) => ({ ...stop, index, t: Math.round(stop.s / route.length * 1e5) / 1e5, point: nerveAt(route, stop.s) })) }));
  const pack = ({ index, t, name, clinical, item }) => ({ index, t, name, clinical, item });

  let now = null, s = 0, want = 0, here = null;                                   // the route, the place shown, the place asked for, the stop there
  let playing = false, time = 0, rate = 0, glide = null, speed = 0, step = 0;     // what moves the place: the clock, or a glide to somewhere else
  let lead = false, sent = null, entry = null, wide = 1, trail = 0;               // the camera: whether the route leads it, the last view sent, the way in from another view, how far it stands back, and over how much of the way it is evened out
  let raf = 0, last = 0, screen = 0, ground = '';
  let fitted = null, fix = [1, 0, 0];   // how the page wants the picture moved: distance, then sideways and up as shares of the distance
  const levels = new Map();   // part -> how solid it is now

  // ---- the picture at one place
  const shape = () => { const { width, height } = engine.stats(); return width / height || 1.6; };
  /** The change that makes a view clear the page's controls, or on its own the change that a narrow picture needs. Never closer than planned. */
  function wanted(v) {
    if (!fitted) return [Math.max(1, 0.7 / shape()), 0, 0]; const reach = 0.36 * v.height, ready = fitted({ position: v.position, target: v.target, fov: v.fov, extent: [reach, reach] }), { away, side, up, far } = frame(v), by = ready.target.map((x, i) => x - v.target[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return [Math.max(1, dot(ready.position.map((x, i) => x - ready.target[i]), away) / far), dot(by, side) / far, dot(by, up) / far];
  }
  function frame(v) { const back = v.position.map((x, i) => x - v.target[i]), far = Math.hypot(...back), away = back.map((x) => x / far), flat = Math.hypot(away[0], away[2]), side = [away[2] / flat, 0, -away[0] / flat]; return { far, away, side, up: [away[1] * side[2], away[2] * side[0] - away[0] * side[2], -away[1] * side[0]] }; }
  /** The stretch of the way round a place that a fast camera is evened out over. */
  function about(at) { const middle = now.clock.effort(at), all = EVEN.reduce((sum, k) => sum + 1 + Math.cos(Math.PI * k), 0); return EVEN.map((k) => [placeOf(middle + k * trail), (1 + Math.cos(Math.PI * k)) / all]); }
  function view(at = s, back = wide) {
    const v = viewAt(now, trail ? about(at) : at), { far, away, side, up } = frame(v), [k, x, y] = fix, target = v.target.map((c, i) => c + (side[i] * x + up[i] * y) * far * back);
    return { target, position: target.map((c, i) => c + away[i] * far * k * back), fov: v.fov, focus: nerveAt(now, at), aperture: LENS };
  }
  /** Let the picture settle into the room the page leaves, softly. True while it is still moving. */
  function refit(dt) { const goal = wanted(viewAt(now, s)); let busy = false; fix = fix.map((v, i) => { const d = goal[i] - v; if (dt === null || Math.abs(d) < 5e-4) return goal[i]; busy = true; return v + d * (1 - Math.exp(-dt / 0.25)); }); return busy; }
  const key = ({ position, target, fov }) => [...position, ...target, fov].map((x) => Math.round(x * 100)).join();
  function send(v) { engine.flyTo(v, 0); sent = key(engine.getView()); }
  /** Whether the user, or anyone else, has moved the camera since the route last did. */
  const taken = () => sent !== null && key(engine.getView()) !== sent;

  function layers(dt) {   // returns true while something is still changing
    let busy = false; const steps = new Map();
    for (const [id, keys] of Object.entries(now.levels)) {
      if (SHORT.includes(id)) continue;
      const goal = levelAt(keys, s), old = levels.get(id) ?? 1, next = dt === null || Math.abs(goal - old) < 0.004 ? goal : old + (goal - old) * (1 - Math.exp(-dt / 0.2)); if (next !== goal) busy = true;
      if (Math.round(next * 100) !== Math.round(old * 100) || dt === null) { const v = Math.round(next * 100) / 100; steps.set(v, [...steps.get(v) ?? [], id]); } levels.set(id, next);
    }
    for (const [value, ids] of steps) engine.setOpacity(ids, value, 0); return busy;
  }

  // ---- saying where we are
  function report() {
    const t = clamp(want / now.length, 0, 1), stop = now.stops.find((x) => Math.abs(x.t - t) < NEAR) ?? null; tell('move', { id: now.id, t, playing, stop: stop && pack(stop) });
    if (stop !== here) { here = stop; tell('stop', stop && pack(stop)); }
  }

  // ---- coming in from another view: round the nerve and, on a long way, back far enough to see where it goes
  const UNTIL = 100;   // the rest of the body lies on this side of the nerve, in degrees of turn, so the camera never swings through there
  const angles = ({ position, target }) => { const v = position.map((x, i) => x - target[i]), r = Math.hypot(...v), turn = Math.atan2(v[0], v[2]) * 180 / Math.PI; return { r, turn: turn > UNTIL ? turn - 360 : turn, lift: Math.asin(clamp(v[1] / r, -1, 1)) * 180 / Math.PI }; };
  function blend(from, to, k) {
    const e = ease(k), mix = (a, b) => a + (b - a) * e, a = angles(from), b = angles(to), way = Math.hypot(...to.target.map((x, i) => x - from.target[i])), round = Math.abs(b.turn - a.turn);
    const dir = direction(mix(a.turn, b.turn), mix(a.lift, b.lift)), r = Math.exp(mix(Math.log(a.r), Math.log(b.r))) + 4 * e * (1 - e) * (0.45 * way + b.r * (round - 60 + Math.hypot(round - 60, 25)) / 300), target = from.target.map((x, i) => mix(x, to.target[i]));
    return { ...to, target, position: target.map((v, i) => v + dir[i] * r), fov: mix(from.fov, to.fov), aperture: 0 };
  }
  /** Lead the camera, taking it back gently from wherever it is. */
  function take() {
    if (lead && !taken()) return; const from = engine.getView(), to = view(), way = Math.hypot(...to.position.map((x, i) => x - from.position[i])); lead = true; sent = null;
    entry = way < 0.2 ? null : { from, k: 0, lasts: clamp(Math.max(0.8 + way / 40, Math.abs(angles(to).turn - angles(from).turn) / 70), 0.9, 3.4) };
  }

  // ---- moving. A glide goes from the present place, speed and all, to a new one, and stops there softly.
  function plan(to) {
    const { effort } = now.clock, a = effort(s), b = effort(to), lasts = clamp(0.3 + 0.52 * Math.sqrt(Math.abs(b - a)), 0.3, 3.6); glide = { a, b, v: speed, lasts, k: 0, to };
  }
  const placeOf = (effort) => { let lo = 0, hi = now.length; for (let i = 0; i < 34; i++) { const m = (lo + hi) / 2; if (now.clock.effort(m) < effort) lo = m; else hi = m; } return (lo + hi) / 2; };
  function run(at) {
    raf = 0; if (!now) return; const dt = last ? clamp((at - last) / 1000, 0, 0.05) : 1 / 60; last = at; let busy = false;
    if (lead && taken()) { lead = false; entry = null; if (playing) { playing = false; report(); } }   // the model is the user's now. The place still arrives where it was going.
    if (glide) {
      glide.k += dt / glide.lasts; const k = Math.min(1, glide.k), way = glide.b - glide.a, v = glide.v * glide.lasts, old = now.clock.effort(s), x = glide.a + v * k + (10 * way - 6 * v) * k ** 3 + (-15 * way + 8 * v) * k ** 4 + (6 * way - 3 * v) * k ** 5;
      s = k >= 1 ? glide.to : clamp(placeOf(x), 0, now.length); speed = (now.clock.effort(s) - old) / dt; if (k >= 1) glide = null; busy = true;
    } else {
      rate = playing && !entry ? Math.min(1, rate + dt / 0.5) : Math.max(0, rate - dt / 0.35); speed = 0;   // starting and pausing are both soft
      if (rate > 0) { time += dt * rate; const old = s; s = want = now.clock.at(time); busy = true; speed = (now.clock.effort(s) - now.clock.effort(old)) / dt; if (time >= now.clock.total) { rate = speed = 0; playing = false; } if (s !== old || !playing) report(); }
    }
    const goal = 1 + clamp((Math.abs(speed) - 2.5) * 0.14, 0, 1.3); wide += (goal - wide) * (1 - Math.exp(-dt / 0.22)); if (Math.abs(goal - wide) < 0.002) wide = goal; else busy = true;   // stand back on a fast way
    const even = TRAIL * Math.max(0, Math.abs(speed) - 1.2); trail += (even - trail) * (1 - Math.exp(-dt / 0.1)); if (Math.abs(even - trail) < 0.002) trail = even; else busy = true;
    busy = refit(dt) || busy;
    if (entry) { entry.k += dt / entry.lasts; send(entry.k >= 1 ? view() : blend(entry.from, view(), entry.k)); if (entry.k >= 1) entry = null; busy = true; }
    else if (lead) { const next = view(), code = [...next.position, ...next.target].join(); if (sent === null || code !== shown) { shown = code; send(next); } }   // an unchanged view is not sent again, so that the engine can finish its picture
    busy = layers(dt) || busy; mark().show(s, engine.background); if (busy) go(); else last = 0;
  }
  const go = () => { if (!raf) raf = requestAnimationFrame(run); };
  const mark = () => now?.mark; let shown = '';

  // ---- reduced motion: each place is simply there
  function cut(to) { glide = entry = null; s = want = to; speed = trail = 0; wide = 1; lead = true; refit(null); send(view()); layers(null); mark().show(s, engine.background); }
  function hop() {
    clearTimeout(step); if (!playing || !now) return; const next = now.stops.find((stop) => stop.s > s + NEAR * now.length);
    step = setTimeout(() => { if (!playing || !now) return; cut(next ? next.s : now.length); report(); if (next) hop(); else { playing = false; report(); } }, 1000 * (here ? now.stops[here.index].rest : 1.5));
  }

  // ---- the picture follows the page: another size, another backdrop
  const listen = engine.on('frame', () => {
    if (!now) return; if (engine.background !== ground) { ground = engine.background; mark().show(s, engine.background); }
    const size = Math.round(100 * shape()); if (size !== screen) { screen = size; settle(); }
  });

  /** After the page has changed: move over if the camera is still the route's own. */
  function settle() { if (!now || !lead || taken()) return; if (calm.matches) { refit(null); send(view()); } else go(); }

  function halt() { cancelAnimationFrame(raf); clearTimeout(step); raf = 0; last = 0; glide = entry = null; playing = false; rate = speed = trail = 0; wide = 1; }
  return {
    list: () => routes.map(({ id, label, clinical = label, stops }) => ({ id, label, clinical, stops: stops.map(({ t, name, clinical, item, point }) => ({ t, name, clinical, item, point })) })),
    start(id, at = null) {
      const next = routes.find((route) => route.id === id); if (!next) throw new Error(`there is no route called ${id}`); halt(); mark()?.remove(); now = next; s = want = clamp(+at || 0, 0, 1) * now.length; time = want ? now.clock.when(want) : 0; here = null; lead = false; sent = null; ground = engine.background; screen = Math.round(100 * shape()); refit(null);
      now.mark ??= createMark({ engine, THREE, route: now, meshes, find, height: (at) => viewAt(now, at).height }); now.mark.add();
      const once = calm.matches || at !== null, soft = once ? 0 : 900, away = ({ id: part, tissue }) => HIDDEN.includes(tissue) || SHORT.includes(part) || parts.get(part)?.meta?.with === 'skin'; engine.setOpacity(away, 0, soft); engine.setOpacity((part) => !away(part) && !(part.id in now.levels), 1, soft);
      levels.clear(); if (once) cut(s); else { for (const [part, keys] of Object.entries(now.levels)) { if (SHORT.includes(part)) continue; levels.set(part, levelAt(keys, 0)); engine.setOpacity(part, levels.get(part), soft); } take(); go(); } report();
    },
    set(t) {
      if (!now) return; want = clamp(+t || 0, 0, 1) * now.length; if (calm.matches) cut(want); else { take(); plan(want); go(); } rate = 0; time = now.clock.when(want); report(); if (playing && calm.matches) hop();
    },
    play() {
      if (!now || playing) return; playing = true; if (want >= now.length - 1e-6) want = 0; time = want ? now.clock.when(want) : 0;
      if (calm.matches) { if (!lead || taken() || s !== want) cut(want); report(); hop(); return; } take(); if (!glide && Math.abs(s - want) > 1e-3) plan(want); go(); report();
    },
    pause() { if (!now || !playing) return; playing = false; clearTimeout(step); if (!calm.matches) go(); report(); },
    stop() { if (!now) return; halt(); mark().remove(); now = null; lead = false; if (here) { here = null; tell('stop', null); } },
    on(name, run) { if (!heard[name]) throw new Error(`unknown event "${name}"`); heard[name].add(run); return () => heard[name].delete(run); },
    fit(run = fitted) { fitted = run; settle(); },
    dispose() { this.stop(); listen(); heard.move.clear(); heard.stop.clear(); routes.length = 0; }
  };
}
