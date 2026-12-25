// mark.js: sets the nerve that is being followed apart from its neighbours.
//
// The nerve carries one light, neutral tone from its first point to its last. It is equally strong everywhere and does not change on the way,
// so nothing on the nerve can be read as a finding. Violet on the model always means a finding. At a stop whose ledger item is one, the part
// that the report describes turns violet while the view is there: the edge that the disc pushes out in the neck, the nerve itself in the carpal tunnel.
// Which part that is comes from the site's own label points, by way of the build. Colour, strength and place are the page's own (src/ui/scene.js),
// so that a finding looks the same wherever it is met: a changed shape is marked only where it is pushed outwards, a changed tissue as a whole.
// A disc is the exception. Seen from the side, the edge that it pushes out lies behind the nerve, so along a nerve the whole disc is marked.
// Where a finding lies on the nerve, the tone makes way at that place and nowhere else, because it would cover the violet.
//
// The tone is an overlay made from the nerve's own surface, so branches that leave the route stay as they are.
const TONE = { dark: '#ecf2f5', light: '#cdd8dd' }, STRENGTH = 0.86;   // a little deeper on the light backdrop, where the nerve is often seen against it
const VIOLET = { dark: '#b9a2ff', light: '#5b35c8' }, PUSHED = 0.55, LOOKED = 0.14, SEEN = 0.04;   // strengths for a finding that changes a shape, and for one that changes the look. A shape that moves less than SEEN, in cm, counts as the same
const GONE = 0.36, NEXT = 0.7, FULL = 0.35;   // violet is gone this share of the picture's height away from its stop, and always well before the next stop, which has words of its own. It is full over the inner third
const clamp = (x) => Math.min(1, Math.max(0, x)), smooth = (a, b, x) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };

/** How far each corner of a mesh belongs to the nerve around a line, 0 to 1. */
function belongs(geometry, line, radius) {
  const { position: P, normal: N, aDelta: D } = geometry.attributes, n = P.count, mine = new Float32Array(n), m = line.length / 3 - 1;
  for (let i = 0; i < n; i++) {
    const x = P.getX(i) + (D ? D.getX(i) : 0), y = P.getY(i) + (D ? D.getY(i) : 0), z = P.getZ(i) + (D ? D.getZ(i) : 0); let best = Infinity, at = 0, qx = 0, qy = 0, qz = 0;
    for (let k = 0; k < m; k++) {
      const a = k * 3, ax = line[a], ay = line[a + 1], az = line[a + 2], ux = line[a + 3] - ax, uy = line[a + 4] - ay, uz = line[a + 5] - az, f = clamp(((x - ax) * ux + (y - ay) * uy + (z - az) * uz) / (ux * ux + uy * uy + uz * uz || 1));
      const px = ax + ux * f, py = ay + uy * f, pz = az + uz * f, d = (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2; if (d < best) { best = d; at = k + f; qx = px; qy = py; qz = pz; }
    }
    const d = Math.sqrt(best), k = Math.min(radius.length - 2, Math.floor(at)), r = radius[k] + (radius[k + 1] - radius[k]) * (at - k);
    // a neighbour that touches this nerve turns its near side towards the line, so its surface faces the other way
    const out = d > 1e-6 ? ((x - qx) * N.getX(i) + (y - qy) * N.getY(i) + (z - qz) * N.getZ(i)) / d : 1; mine[i] = smooth(-0.05, 0.12, out) * (1 - smooth(1.8 * r + 0.05, 2.4 * r + 0.1, d));
  }
  return mine;
}

/** The part of a mesh that carries a mask, as the geometry of an overlay, or null. */
function patch(THREE, geometry, mask) {
  const F = geometry.index.array, seat = new Map(), from = [], index = [], put = (v) => { if (!seat.has(v)) { seat.set(v, from.length); from.push(v); } index.push(seat.get(v)); };
  for (let t = 0; t < F.length; t += 3) if (mask[F[t]] + mask[F[t + 1]] + mask[F[t + 2]] > 0.02) { put(F[t]); put(F[t + 1]); put(F[t + 2]); }
  if (!index.length) return null; const piece = new THREE.BufferGeometry(); piece.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));
  for (const key of ['position', 'normal', 'aDelta', 'aDeltaNormal']) { const a = geometry.attributes[key]; if (!a) continue; const v = new Float32Array(from.length * 3); from.forEach((s, i) => { v[i * 3] = a.getX(s); v[i * 3 + 1] = a.getY(s); v[i * 3 + 2] = a.getZ(s); }); piece.setAttribute(key, new THREE.BufferAttribute(v, 3)); }
  piece.setAttribute('aMask', new THREE.BufferAttribute(Float32Array.from(from, (s) => mask[s]), 1)); return piece;
}

/** Whether a finding changes a shape enough to be seen. */
const moves = ({ attributes: { aDelta: D } }) => { if (D) for (let i = 0; i < D.count; i++) if (D.getX(i) ** 2 + D.getY(i) ** 2 + D.getZ(i) ** 2 > SEEN ** 2) return true; return false; };
/** Where a finding pushes a mesh outwards, 0 to 1 at each corner. It is the place that the engine colours with { moved: true }: from a tenth of the largest push on, full at three tenths. */
function pushed({ attributes: { normal: N, aDelta: D, position: { count } } }) {
  const out = new Float32Array(count); let most = 0; if (!D) return out; for (let i = 0; i < count; i++) { out[i] = Math.max(0, D.getX(i) * N.getX(i) + D.getY(i) * N.getY(i) + D.getZ(i) * N.getZ(i)); if (out[i] > most) most = out[i]; }
  return most > SEEN ? out.map((v) => smooth(0.1, 0.3, v / most)) : out.fill(0);
}
/** How strong a mark is at each corner of the mesh that it lies on. A mark is a copy of some of that mesh's own triangles, so its corners are in the same places. */
function covered(geometry, mark) {
  const { position: P } = geometry.attributes, { position: Q, aMask: M } = mark.attributes, out = new Float32Array(P.count), near = 0.002; mark.computeBoundingBox(); const { min, max } = mark.boundingBox;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (x < min.x - near || x > max.x + near || y < min.y - near || y > max.y + near || z < min.z - near || z > max.z + near) continue;
    for (let k = 0; k < Q.count; k++) if (Math.abs(Q.getX(k) - x) < near && Math.abs(Q.getY(k) - y) < near && Math.abs(Q.getZ(k) - z) < near) { out[i] = Math.max(out[i], M ? M.getX(k) : 1); break; }
  }
  return out;
}

/** meshes(ids) gives [{ id, geometry, group }] for the nerves of a route. find(id) gives { geometry, on } for any part, or null; `on` is the part that a mark lies on. height(s) is how much the picture takes in there. */
export function createMark({ engine, THREE, route, meshes, find, height }) {
  const found = route.stops.filter((stop) => stop.found?.length).map((stop) => { const shape = stop.found.some((id) => { const part = find(id); return part && moves(part.geometry); }), moved = shape && !stop.found.some((id) => id.startsWith('disc_')); return { ...stop, moved, strength: shape ? PUSHED : LOOKED }; });
  const under = (id) => find(id)?.on ?? id;   // the part that a finding is seen on
  const whole = [...route.start, ...route.branches.flatMap(({ start }) => start)], lines = [route, ...route.branches.map(({ line }) => ({ line, radius: new Array(line.length / 3).fill(route.radius[0]) }))], pieces = [];   // `whole`: the ganglia
  for (const { id, geometry, group } of meshes([...whole, ...route.parts.filter((part) => !whole.includes(part))])) {
    const mask = new Float32Array(geometry.attributes.position.count).fill(whole.includes(id) ? 1 : 0); if (!whole.includes(id)) for (const { line, radius } of lines) belongs(geometry, line, radius).forEach((v, i) => { if (v > mask[i]) mask[i] = v; });
    const put = (own, gives) => { const shape = patch(THREE, geometry, own); if (shape) pieces.push({ id: `route_${route.id}_${pieces.length}`, geometry: shape, group, gives }); };
    // the tone as a whole gives way to a finding on this nerve. Beside it lies the same tone without the place that the finding covers, and that one always stays
    const gives = found.map((stop, i) => (stop.found.some((part) => under(part) === id) ? i : -1)).filter((i) => i >= 0); put(mask, gives); if (!gives.length) continue; const rest = Float32Array.from(mask);
    for (const { found: ids, moved } of gives.map((i) => found[i])) for (const part of ids) if (under(part) === id) { const over = part !== id ? covered(geometry, find(part).geometry) : moved ? pushed(geometry) : null; rest.forEach((v, i) => { rest[i] = Math.min(v, mask[i] * (1 - (over ? over[i] : 1))); }); }
    put(rest, []);
  }
  const reach = found.map((stop) => Math.min(GONE * height(stop.s), ...route.stops.filter((other) => other.s !== stop.s).map((other) => NEXT * Math.abs(other.s - stop.s)))); let shown = false, now = '';
  return {
    add() { if (shown) return; shown = true; now = ''; for (const { id, geometry, group } of pieces) engine.addPart({ id, geometry, tissue: 'nerve', overlay: true, group }); },
    remove() { if (!shown) return; shown = false; for (const { id } of pieces) engine.removePart(id); for (const stop of found) engine.setTint(stop.found, null, 0, 0); },
    /** The view is at s, on this backdrop. */
    show(s, ground) {
      if (!shown) return; const near = found.map((stop, i) => Math.round(50 * (1 - smooth(FULL, 1, Math.abs(s - stop.s) / reach[i]))) / 50), key = `${ground} ${near}`; if (key === now) return; now = key;
      found.forEach((stop, i) => engine.setTint(stop.found, near[i] ? VIOLET[ground] : null, stop.strength * near[i], 0, { moved: stop.moved }));
      for (const { id, gives } of pieces) engine.setTint(id, TONE[ground], STRENGTH * (1 - Math.max(0, ...gives.map((i) => near[i]))), 0);
    }
  };
}
