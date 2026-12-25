// Names beside the model, joined to it by thin lines. They sit in two columns, left and right of what they name, so they cannot cover each other, and look for
// free ground beside the model, or at least keep off the part that the view is about. While the model turns, every name keeps its side, no new one comes, and one
// that gets in the way of another is left out. As soon as the model rests, each ring is checked on the picture itself: if its place does not show the part that it
// names, it goes to the middle of what can be seen of that part, and a name with nothing to show goes away. Then the names are put in order again.
import { el, svg, RING } from './dom.js';
import { clamp, size as long, sub } from './frame.js';
import { isClear } from './sight.js';

const GAP = 8, SETTLE = 110, REST = 200;   // px between names, ms: until a point counts as seen or hidden, and until the model counts as resting
const WORK = 8, LATEST = 900;              // ms for looking at rings in one go, and until the names come even if not every ring has been looked at
const CLOSE = 22;                          // px between two rings, at least
const FINE = 0.3, CALM = 0.2;              // costs: one that needs no better plan, and how much better a plan has to be than the names as they stand
const OUT = [0, 40, 80, 130, 190, 260], SHIFT = [0, -50, 50, -100, 100, -160, 160];   // px: how far out a column may stand, and how far up or down

/** Move a column of labels, already in order, apart by as little as possible, all of them `by` px lower than they would like. False if they do not fit. */
function spread(column, top, bottom, by) {
  const blocks = []; let offset = 0;
  column.forEach((label, i) => {
    if (i) offset += (column[i - 1].h + label.h) / 2 + GAP;
    label.offset = offset;
    let block = { sum: label.at + by - offset, n: 1 };
    while (blocks.length && blocks.at(-1).sum / blocks.at(-1).n > block.sum / block.n) { const last = blocks.pop(); block = { sum: last.sum + block.sum, n: last.n + block.n }; }
    blocks.push(block);
  });
  if (!column.length) return true;
  const low = top + column[0].h / 2, high = bottom - column.at(-1).h / 2 - offset;
  if (high < low) return false;
  let i = 0;
  for (const { sum, n } of blocks) for (let k = 0; k < n; k++, i++) column[i].ly = clamp(sum / n, low, high) + column[i].offset;
  // a name that has stepped above or below a ring stays there, and the others make room
  const apart = (a, b) => (a.h + b.h) / 2 + GAP;
  for (let i = column.length - 1; i >= 0; i--) column[i].ly = Math.min(column[i].ly, column[i].cap, i < column.length - 1 ? column[i + 1].ly - apart(column[i], column[i + 1]) : Infinity);
  for (let i = 0; i < column.length; i++) column[i].ly = Math.max(column[i].ly, column[i].floor, i ? column[i - 1].ly + apart(column[i - 1], column[i]) : -Infinity);
  return column.every((label, i) => label.ly <= label.cap + 0.5 && label.ly - label.h / 2 >= top - 0.5 && label.ly + label.h / 2 <= bottom + 0.5 && (!i || label.ly - column[i - 1].ly >= apart(column[i - 1], label) - 1));
}

/** What a name points at: its ring, or a measured bar. */
const rings = ({ x, y, ends }) => ends ? [{ x, y }, ...ends] : [{ x, y }];
/** Where the line of a name ends: at its ring, or at the nearer end of its bar. */
function aim(label) {
  const { side, ends } = label, end = ends ? ends.reduce((a, b) => (side === 'left' ? b.x < a.x : b.x > a.x) ? b : a) : label;
  label.tx = end.x; label.ty = end.y;
}
/** Whether a name lies on somebody's ring or bar. One that has stepped aside for a ring keeps a wider berth, so that it does not step to and fro. */
function covers({ side, lx, ly, w, h, stepped }, other) {
  const near = stepped ? 20 : 9, left = side === 'left' ? lx - w : lx;
  return rings(other).some(({ x, y }) => x > left - near && x < left + w + near && Math.abs(y - ly) < h / 2 + near);
}

/** The line of a name: it leaves the name level, then runs straight to the edge of the ring. If the point is above or below the name itself, it leaves from that edge. */
function pathOf({ tx: x, ty: y, w, h, lx, ly, side, a }) {
  const out = side === 'left' ? -1 : 1, left = out < 0 ? lx - w : lx, bend = lx - out * 12, over = out * (x - bend) > 0 && Math.abs(ly - y) > h / 2;
  const from = over ? [clamp(x, left + 12, left + w - 12), ly + Math.sign(y - ly) * h / 2] : [bend, ly], dx = from[0] - x, dy = from[1] - y, far = Math.hypot(dx, dy) || 1, start = a ? 0 : Math.min(8, far);
  return [...over ? [] : [[lx, ly]], from, [x + dx / far * start, y + dy / far * start]];
}
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Whether a line runs behind a name. */
const behind = (path, { side, lx, ly, w, h }) => path.some((b, i) => {
  if (!i) return false;
  const a = path[i - 1], left = side === 'left' ? lx - w : lx;
  for (let k = 0; k <= 8; k++) { const x = a[0] + (b[0] - a[0]) * k / 8, y = a[1] + (b[1] - a[1]) * k / 8; if (x > left - 2 && x < left + w + 2 && Math.abs(y - ly) < h / 2 + 2) return true; }
  return false;
});
/** Whether two lines cross, or one runs through the ring of the other or behind its name. */
function tangled(one, two) {
  const p = pathOf(one), q = pathOf(two);
  const near = (path, { x, y }) => path.some((b, i) => { if (!i) return false; const a = path[i - 1], far = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1, t = clamp(((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / far, 0, 1); return Math.hypot(a[0] + t * (b[0] - a[0]) - x, a[1] + t * (b[1] - a[1]) - y) < 9; });
  const through = (path, other) => rings(other).some(ring => near(path, ring));
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) if (turn(p[i - 1], p[i], q[j - 1]) * turn(p[i - 1], p[i], q[j]) < 0 && turn(q[j - 1], q[j], p[i - 1]) * turn(q[j - 1], q[j], p[i]) < 0) return true;
  return through(p, two) || through(q, one) || behind(p, two) || behind(q, one);
}
/** Whether two names lie on each other. */
function overlap(one, two) {
  const left = ({ side, lx, w }) => side === 'left' ? lx - w : lx;
  return left(one) < left(two) + two.w + GAP && left(two) < left(one) + one.w + GAP && Math.abs(one.ly - two.ly) < (one.h + two.h) / 2 + GAP / 2;
}
/** How much a name counts: measured bars and the names of what was chosen first, then findings, then the kind of part that the site is about. */
const rank = ({ strong, quiet, a, weight = 0 }) => (a ? 4 : 0) + (strong ? 2 : 0) + (quiet ? 0 : 1) + weight;

/** One more than usual, where the view itself is about that many. */
const most = (keen, usual) => usual + (keen.filter(({ strong }) => strong).length > usual ? 1 : 0);
/** Which of the names that could be shown are shown. The more important ones come first, and of equals those that are there already, then the one that stands furthest
    from the others. There are no more than can be taken in at a glance, never two whose rings lie on each other, and no second one for the same thing. */
function few(keen, most, twins) {
  const kept = [], gap = item => Math.min(1e3, ...kept.map(({ x, y }) => Math.hypot(x - item.x, y - item.y)));
  const twin = (one, two) => !((one.strong || one.asked) && (two.strong || two.asked)) && (one.name === two.name || Boolean(one.part && two.part) && twins(one.part, two.part));
  // of two names for the same thing, the one that the site lists first
  keen = keen.filter((item, i) => !keen.some((other, k) => k < i && rank(other) >= rank(item) && twin(other, item)));
  const again = item => kept.some(other => twin(other, item));
  for (const level of [...new Set(keen.map(rank))].sort((a, b) => b - a)) {
    const group = keen.filter(item => rank(item) === level), worth = item => (item.on ? 1e4 : 0) + gap(item);
    while (group.length && kept.length < most) {
      const next = group.reduce((a, b) => worth(b) > worth(a) ? b : a);
      group.splice(group.indexOf(next), 1);
      if (next.a || gap(next) > CLOSE && !again(next)) kept.push(next);
    }
  }
  return kept;
}

/** `project(point, part)` says where on the stage a point of a part is, and `sight` (src/ui/sight.js) what can be seen where. */
export function createLabels({ lines, layer, project, sight, room }) {
  let items = [], away = false, again = 0, loose = false, moved = -Infinity, rested = 0, told = '', done = '', stamp = 0;
  let stands = { out: [0, 0], shift: [0, 0] };   // of the left and the right column, as they stand now

  function build(want) {
    const node = el(want.go ? 'button' : 'div', { class: 'label', type: want.go && 'button', onclick: () => node.item.go?.() });
    const casing = svg('path', { class: 'casing' }), lead = svg('path', { class: 'lead' }), d = want.a ? '' : RING;
    const rim = svg('path', { class: 'casing', d }), dot = svg('path', { class: 'dot', pathLength: 1, d }), mark = svg('g', {}, casing, rim, lead, dot);   // dark edges, so that a pale line can be seen on pale tissue
    return { node, mark, casing, lead, rim, dot };
  }

  /** `roam` is how far (cm) a name may move on its part and still be true. `face` is where the open cut goes through the part, with the name and the `roam` it has there. */
  function set(list, options = {}) {
    stamp++; rested = performance.now();   // what can be seen may have changed, so every ring is looked at again
    const now = JSON.stringify([list, options, list.map(({ go }) => Boolean(go))]);
    if (now === told) return place();
    told = now;
    const old = new Map(items.map(item => [item.key, item]));
    loose = Boolean(options.loose);
    items = list.map(want => {
      const kept = old.get(want.key), same = kept && Boolean(kept.go) === Boolean(want.go);
      if (same) old.delete(want.key);
      const item = Object.assign(same ? kept : build(want), { note: '', part: undefined, strong: false, quiet: false, finding: false, face: null, weight: 0, asked: false, roam: Infinity }, want);
      // one that has gone to another place of its part stays there, as long as it would start from the same place again
      const start = [{ point: want.point, name: want.name, roam: item.roam }, item.face].filter(Boolean), was = same && start.find(({ point, name }) => name === item.spot.name && long(sub(point, item.spot.from)) < 0.01);
      item.starts = start.map(spot => ({ ...spot, from: spot.point }));
      item.spot = was ? { ...item.spot, roam: was.roam } : item.starts[0];
      item.node.item = item; item.name = item.spot.name;
      item.node.replaceChildren(item.name, ...want.note ? [el('small', {}, want.note)] : []);
      item.node.classList.toggle('is-strong', item.strong); item.node.classList.toggle('is-finding', item.finding);
      item.mark.setAttribute('class', [item.strong && 'is-strong', item.quiet && 'is-quiet', item.finding && 'is-finding', item.a && 'is-bar', !same && 'is-new'].filter(Boolean).join(' '));
      if (!same) { layer.append(item.node); lines.append(item.mark); }
      return item;
    });
    for (const { node, mark } of old.values()) { node.remove(); mark.remove(); }
    measure();
  }

  const size = item => { item.w = item.node.offsetWidth; item.h = item.node.offsetHeight; };
  function measure() { items.forEach(size); done = ''; place(); }

  const seen = ({ visible, occluded }) => visible && !occluded;
  function use(item, spot) {
    item.spot = spot;
    if (item.name !== spot.name) { item.name = spot.name; item.node.firstChild.textContent = spot.name; size(item); }
  }
  /** Where the point of a name is on the stage. If a cut has hidden it or taken it away, the name goes to the face of its part on the cut, as long as that can be seen. */
  function find(item) {
    const at = project(item.spot.point, item.part);
    if (!seen(at)) for (const other of item.starts) if (other.point !== item.spot.point) { const there = project(other.point, item.part); if (seen(there)) { use(item, other); return { ...there, swapped: true }; } }
    return at;
  }

  // ---- a closer look at the rings, once the model rests
  const proven = ({ proof, x, y }) => proof?.over && proof.stamp === stamp && Math.abs(proof.x - x) < 1.2 && Math.abs(proof.y - y) < 1.2;
  /** Is the part that a name means really there, on the picture itself? If not, the ring goes to the middle of what can be seen of it, as long as the name is still true
      there. False if the time is up before that is clear. */
  function prove(item, until) {
    if (item.proof?.stamp !== stamp || item.proof.over || Math.abs(item.proof.x - item.x) > 1 || Math.abs(item.proof.y - item.y) > 1) item.proof = { stamp, x: item.x, y: item.y, next: 0, places: null };
    const { proof, part } = item, over = real => { proof.over = true; item.real = real; return true; };
    const settle = (point, { name, roam, from }) => {
      if (long(sub(point, from)) > roam) return false;
      use(item, { point, name, roam, from });
      const at = project(point, part); Object.assign(item, { x: at.x, y: at.y, hid: false, inside: true }); Object.assign(proof, { x: at.x, y: at.y });
      return over(true);
    };
    const hollow = point => { const { x, y } = project(point, part); return sight.sunk(x, y, part, point); };
    if (!proof.places) {
      const point = item.inside ? sight.look(item.x, item.y, part) : null;
      if (point === undefined) return over(!item.hid);
      if (point === false) return false;   // not now: once more in a moment
      if (point && long(sub(point, item.spot.from)) <= item.spot.roam && !sight.sunk(item.x, item.y, part, point)) { if (item.hid) return settle(point, item.spot); return over(true); }
      const close = item.inside && sight.beside(item.x, item.y, part, item.spot.from);
      if (close && !hollow(close) && settle(close, item.spot)) return true;
      proof.places = item.starts.flatMap(start => sight.middle(part, start.from, start.roam).map(point => ({ ...start, point })));
    }
    while (proof.next < proof.places.length) {
      if (performance.now() > until) return false;
      const place = proof.places[proof.next++], { x, y } = project(place.point, part), point = isClear(room(), x, y) && sight.sure(x, y, part);
      if (point && !hollow(point) && settle(point, place)) return true;
    }
    return over(false);
  }

  /** The side that each name gets. 'held': the one it has. 'own': the same, but names whose points have passed each other trade places, and neither side
      gets many more than the other. 'left' and 'right': all on that side. A map gives each one its side. */
  function sides(shown, { reach, free, box }, plan) {
    const middle = shown.reduce((sum, { x }) => sum + x, 0) / shown.length, bars = shown.filter(({ a }) => a), on = side => shown.filter(label => label.side === side).sort((a, b) => a.x - b.x);
    const near = label => {   // few names, far apart: each stays next to its point
      if (!loose) return label.x < middle ? 'left' : 'right';
      const out = label.to ? label.to === 'left' : label.x < middle + 12, blocked = free && !free.end && label.x - reach - label.w < free.right && label.y + label.h / 2 > free.top;
      return out && !blocked ? 'left' : 'right';
    };
    for (const label of shown) label.side = plan === 'left' || plan === 'right' ? plan : plan instanceof Map ? plan.get(label) : plan === 'own' && loose ? near(label) : label.home ?? near(label);
    if (bars.length) {   // measured lines form one ladder, on the side with more room, and every other name goes to the other side
      const xs = bars.map(({ x }) => x), homes = [...new Set(bars.map(({ home }) => home))], ladder = plan === 'held' && homes.length === 1 && homes[0] || (Math.min(...xs) - box.left > box.right - Math.max(...xs) ? 'left' : 'right');
      for (const label of shown) label.side = (ladder === 'left') === Boolean(label.a) ? 'left' : 'right';
      return [on('left'), on('right')];
    }
    if (plan !== 'own' || loose) return [on('left'), on('right')];
    let left = on('left'), right = on('right');
    while (left.length && right.length && left.at(-1).x > right[0].x + 24) { left.at(-1).side = 'right'; right[0].side = 'left'; left = on('left'); right = on('right'); }
    while (left.length > right.length + 2) { left.at(-1).side = 'right'; left = on('left'); right = on('right'); }
    while (right.length > left.length + 2) { right[0].side = 'left'; left = on('left'); right = on('right'); }
    return [left, right];
  }

  function place() {
    clearTimeout(again);
    const { width, height, left, right, top, bottom, corner: free, nook, note } = room(), now = performance.now();
    const box = { left: left + 10, right: width - right - 10, top: top + 8, bottom: height - bottom - 8 };
    for (const item of items) {
      const at = find(item);
      if (!away && item.x !== undefined && !at.swapped && Math.hypot(at.x - item.x, at.y - item.y) > 0.5) moved = now;
      item.x = at.x; item.y = at.y; item.hid = at.occluded;
      if (item.a) item.ends = [project(item.a, item.part), project(item.b, item.part)];
      item.inside = at.visible && isClear(room(), at.x, at.y);
    }
    const turning = now - moved < REST, checked = item => !item.part || item.always || proven(item);
    if (turning) rested = now;
    const open = away || turning ? [] : items.filter(item => !checked(item)).sort((a, b) => rank(b) - rank(a) || a.hid - b.hid);
    for (const until = now + WORK; open.length && prove(open[0], until);) open.shift();
    const early = open.length > 0 && now - rested < LATEST;
    let unsettled = false;
    for (const item of items) {
      let want = !away && item.inside && (item.always || !item.hid);
      if (turning || early) want &&= Boolean(item.keen || item.always);
      else if (!item.always && item.part && proven(item)) want = item.inside && !away && item.real;
      if (item.keen === undefined || away || want && !turning && !item.keen && proven(item)) { item.keen = want; item.since = 0; }
      else if (want === item.keen) item.since = 0;
      else if (!item.since) { item.since = now; unsettled = true; }
      else if (now - item.since >= SETTLE) { item.keen = want; item.since = 0; if (!want) item.home = undefined; }
      else unsettled = true;
    }
    if (open.length || unsettled || turning) again = setTimeout(place, open.length ? (open[0].proof.places ? 4 : 60) : turning ? REST + 20 : SETTLE + 20);
    if (!turning) for (const item of items) item.out = false;

    const stage = { box, free, nook, note, reach: clamp(width * 0.06, 26, 76), wide: box.right - box.left, land: turning || loose ? null : sight.terrain() };
    const could = items.filter(item => item.keen && !item.out), keen = turning || loose ? could.filter(item => !turning || item.on || item.always) : few(could, most(could, height < 420 || width < 500 ? 5 : 6), sight.akin);
    const same = turning ? '' : JSON.stringify([box, free, nook, note, stage.land?.sketch, keen.map(({ key, x, y }) => [key, Math.round(x), Math.round(y)])]);
    if (same && same === done) return;
    done = same;
    let best = null, last = null;
    const weigh = plan => { const one = arrange(keen, last = plan, stage); if (!best || one.cost < best.cost - (best.plan.sides === 'held' ? CALM : 0.01)) best = { ...one, plan }; };
    if (turning) best = arrange(keen, { sides: 'held', out: stands.out, shift: [0, 0] }, stage, true);
    else {   // the names as they stand, if they all fit and none is in the way of anything. If not, what shows the most and changes the least
      const bars = keen.some(({ a }) => a), held = keen.some(({ home }) => home) && !loose, flat = { out: [0, 0], shift: [0, 0] };
      if (held) weigh({ ...stands, sides: 'held' });
      for (const way of ['own', !loose && !bars && 'left', !loose && !bars && 'right'].filter(Boolean)) if (!best || best.cost > FINE) weigh({ ...flat, sides: way });
      // then one name after the other goes to the other side, as long as that helps
      for (let round = 0; round < 3 && best.cost > FINE && !loose && !bars; round++) { const from = best; for (const label of keen) weigh({ ...from.plan, sides: new Map(from.sides).set(label, from.sides.get(label) === 'left' ? 'right' : 'left') }); if (best === from) break; }
      // and each column looks for a better place, further out or higher or lower
      for (let round = 0; round < 2 && best.cost > FINE && !loose; round++) {
        const from = best;
        for (const i of [0, 1]) for (const [key, all] of [['out', OUT], ['shift', SHIFT]]) if ([...best.sides.values()].includes(i ? 'right' : 'left')) for (const value of all) weigh({ ...best.plan, sides: best.sides, [key]: best.plan[key].map((had, k) => k === i ? value : had) });
        if (best === from) break;
      }
      if (last !== best.plan) best = { ...arrange(keen, best.plan, stage), plan: best.plan };
      stands = { out: best.plan.out, shift: best.plan.shift };
    }
    for (const item of items) {
      const was = item.on; item.on = best.shown.includes(item); item.stepped = item.on && item.tries > 0;
      if (item.on) { item.home = item.side; if (!turning || !was) item.hang = item.ly - item.ty; }
      draw(item);
    }
  }

  /** Place these names, and leave out the least important ones where there is not enough room. `cost` weighs what is wrong with it: names left out, lines that cross,
      names that change sides, long lines, names on the model, above all on what the view is about, and names that had to step aside. */
  function arrange(keen, { sides: plan, out, shift }, stage, turning) {
    const { box, free, nook, note, reach, wide, land } = stage, given = new Map(), swapped = new Set();
    // near an edge a name can end up on a ring: it steps above it, or else below
    const step = (label, ring) => { const up = !label.tries++, at = ring.y + (up ? -1 : 1) * (label.h / 2 + 21); Object.assign(label, { at, ring, cap: up ? at : Infinity, floor: up ? -Infinity : at }); };
    let shown = keen.slice(), lost = 0, afresh = true;
    while (shown.length) {
      const columns = sides(shown, stage, plan);
      for (const label of shown) { given.set(label, label.side); aim(label); if (afresh) Object.assign(label, { at: label.ty + (turning && label.on ? label.hang : 0), tries: 0, cap: Infinity, floor: -Infinity }); }
      if (afresh) { swapped.clear(); afresh = false; }
      const fits = columns.map((column, i) => {
        if (!column.length) return true;
        column.sort((a, b) => a.at - b.at);
        // while the model turns, neighbours change places only when their points have clearly passed each other
        if (turning) for (let k = 1; k < column.length; k++) for (let m = k; m > 0; m--) { const a = column[m - 1], b = column[m]; if (!(a.on && b.on && b.ly < a.ly && b.at - a.at < 14)) break; column[m - 1] = b; column[m] = a; }
        const xs = column.map(({ tx }) => tx), away = reach + out[i], edge = i ? Math.max(...xs) + away : Math.min(...xs) - away;
        for (const label of column) label.lx = i ? Math.min(loose ? label.x + reach : edge, box.right - label.w) : Math.max(loose ? label.x - reach : edge, box.left + label.w);
        const under = i ? nook && column.some(({ lx, w }) => lx + w > nook.left) && nook : note && column.some(({ lx, w }) => lx - w < note.right) && note;
        const high = under ? Math.max(box.top, under.bottom + 6) : box.top, low = free && Boolean(i) === free.end && column.some(({ lx, w }) => i ? lx + w > free.left : lx - w < free.right) ? Math.min(box.bottom, free.top - 6) : box.bottom;
        return spread(column, high, low, shift[i]);
      });
      let some = shown;
      if (fits.every(Boolean)) {
        let under = null; const over = shown.find(label => under = shown.find(other => covers(label, other)));
        if (!over) {
          const tangles = [];
          let pair = null;
          for (const column of columns) for (let i = 1; i < column.length; i++) for (let k = 0; k < i; k++) if (tangled(column[i], column[k])) { tangles.push([column[i], column[k]]); if (!swapped.has(column[i].key + ' ' + column[k].key)) pair ??= tangles.at(-1); }
          // two names of a column whose lines are tangled change places, once
          if (pair && !turning) {
            const [one, two] = pair;
            swapped.add(one.key + ' ' + two.key).add(two.key + ' ' + one.key);
            [one.at, two.at] = [two.at, one.at + (one.at === two.at ? 1 : 0)];
            continue;
          }
          const across = columns[0].flatMap(one => columns[1].filter(two => (!turning || one.x > two.x + 24) && tangled(one, two)).map(two => [one, two])), knots = turning ? across : [...tangles, ...across];
          // of two names that lie on each other one goes, and of two with tangled lines one that is not the chosen one
          some = columns[0].flatMap(one => columns[1].filter(two => overlap(one, two)).map(two => [one, two]))[0] ?? knots.find(knot => turning || Math.min(...knot.map(rank)) < 2);
          if (!some) return { shown, sides: given, cost: lost + 5 * knots.length + shown.reduce((sum, label) => sum + (label.on && label.home && label.home !== label.side ? 0.4 : 0) + (label.tries ? 0.15 : 0) + (loose ? 0 : line(label) + covering(label) + ground(label)), 0) };
        } else {
          if (over.tries < 2 && !turning) { step(over, under); continue; }
          const least = Math.min(...shown.map(rank)) < Math.min(rank(over), rank(under));   // a lesser name makes room first
          some = least ? shown : [over, under];
        }
      } else {
        const above = shown.find(({ tries }) => tries === 1);
        if (above) { step(above, above.ring); continue; }   // no room above the ring, so below it
      }
      const drop = some.reduce((worst, item) => rank(item) <= rank(worst) ? item : worst);
      if (turning) drop.out = true;
      lost += 2 + 2 * rank(drop); shown = shown.filter(item => item !== drop);
      afresh = true;
    }
    return { shown, sides: given, cost: lost };

    function line({ tx, ty, lx, ly, h }) { const far = Math.max(0, Math.hypot(lx - tx, ly - ty) - reach) / wide, off = Math.max(0, Math.abs(ly - ty) - h) / wide; return 0.7 * far + 3 * Math.max(0, far - 0.2) + 2 * off; }
    /** How far its line runs over what the view is about. */
    function covering(label) {
      if (!land) return 0;
      const path = pathOf(label); let over = 0;
      for (let i = 1; i < path.length; i++) { const [a, b] = [path[i - 1], path[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12); for (let k = 0; k < n; k++) if (land(a[0] + (b[0] - a[0]) * (k + 0.5) / n, a[1] + (b[1] - a[1]) * (k + 0.5) / n) > 1) over += 12; }
      return 1.2 * over / wide;
    }
    function ground({ side, lx, ly, w, h }) {
      if (!land) return 0;
      const left = side === 'left' ? lx - w : lx, n = Math.max(3, Math.round(w / 26));
      let on = 0, core = 0;
      for (let i = 0; i < n; i++) for (const y of [ly - h / 2 + 3, ly, ly + h / 2 - 3]) { const what = land(left + (i + 0.5) * w / n, y); if (what) on++; if (what > 1) core++; }
      return (0.5 * on + 2 * core) / (3 * n);
    }
  }

  function draw(item) {
    const { node, mark, on } = item;
    node.classList.toggle('is-off', !on); mark.classList.toggle('is-off', !on);
    if (!on) return void (item.drawn = null);
    const { x, y, w, h, lx, ly, side } = item, out = side === 'left' ? -1 : 1, was = item.drawn;
    item.px = Math.round(out < 0 ? lx - w : lx); item.py = Math.round(ly - h / 2); item.drawn = { side, from: item.py - y, off: item.px - x };
    // one that goes to another place beside its point fades in there
    if (was && (was.side !== side || Math.abs(was.from - item.drawn.from) > 20 || Math.abs(was.off - item.drawn.off) > 60)) for (const one of [node, mark]) one.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: 'ease-out' });
    node.style.transform = `translate(${item.px}px, ${item.py}px)`;
    item.path = pathOf(item);
    const d = `M${item.path.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}`;
    item.casing.setAttribute('d', d); item.lead.setAttribute('d', d);
    if (!item.a) { for (const ring of [item.rim, item.dot]) ring.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(.78)`); return; }
    const [a, b] = item.ends, far = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = (a.y - b.y) / far * 6, ny = (b.x - a.x) / far * 6;
    item.bar = [[[a.x - nx, a.y - ny], [a.x + nx, a.y + ny]], [[a.x, a.y], [b.x, b.y]], [[b.x - nx, b.y - ny], [b.x + nx, b.y + ny]]];
    const drawn = item.bar.map(line => `M${line.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}`).join('');
    item.rim.setAttribute('d', drawn); item.dot.setAttribute('d', drawn);
  }

  return {
    set, place, measure,
    /** Hide every name while the camera flies, then bring them back where they belong, once it is sure which points can be seen. */
    hide() { away = true; place(); },
    show() {
      away = false; moved = -Infinity; rested = performance.now(); done = ''; stamp++; stands = { out: [0, 0], shift: [0, 0] };
      for (const item of items) { Object.assign(item, { keen: false, since: 0, home: undefined, x: undefined, out: false }); use(item, item.starts[0]); }
      place();
    },
    /** What is on screen now, for the saved picture. */
    drawing: () => items.filter(({ on }) => on).map(({ name, note, strong, quiet, finding, px, py, w, h, path, x, y, bar }) => ({ name, note, strong, tone: finding ? 'mark' : quiet ? 'quiet' : 'text', px, py, w, h, path, x, y, bar }))
  };
}
