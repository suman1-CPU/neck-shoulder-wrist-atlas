// The only file that talks to the engine. It turns the page's state into cameras, layers, cuts and marks.
import { SITES, CANAL_MM, STATUS_LABEL, item as ledgerItem, itemsFor } from '../findings/ledger.js';
import { HOLDS, LACKS, LAYERS, amountShown, hasChange, layerOf, stepsAside } from './words.js';
import { faceLine, faceOf } from './crossing.js';
import { add, axes, clamp, distance, dot, fitBox, fitView, pixelsPerCm, same, size, sub, triple, unit } from './frame.js';
import { placesIn } from './places.js';
import { createSight, surface } from './sight.js';

const GROUPS = ['neck', 'shoulder', 'wrist'];
// On the model violet always means a finding: it lies only on a part that a report describes as changed, and only while the changed shape is shown. Anything else
// that is chosen, clicked or followed gets the light neutral tone, the same one as a nerve that is being followed (src/route/mark.js). The lines and rings of the names
// keep to the same rule. A mark flares up on arrival and then stays, faint enough for the tissue to be seen. The neutral one all but goes: a healthy artery has to stay
// red, and its name says which one it is.
const violet = { dark: '#b9a2ff', light: '#5b35c8' };
const PUSHED = { ...violet, flare: 0.85, stay: 0.55, moved: true }, LOOKED = { ...violet, flare: 0.5, stay: 0.14 };   // a finding that changes the shape, marked only where it does, and one that changes how the tissue looks, which has to stay to be seen
const NEUTRAL = { dark: '#ecf2f5', light: '#cdd8dd', flare: 0.5, stay: 0.1 };
/** The tissue that each site is about. Its names come first where there is no room for all. */
const ABOUT = { neck: ['disc', 'nerve', 'cord'], shoulder: ['tendon', 'capsule', 'bursa'], wrist: ['nerve', 'retinaculum'], arteries: ['artery'], hand: ['nerve'] };
const LOOKS = ['discs_dry'];   // findings that change the look of a tissue, and not its shape
const SEEN = 0.04;            // cm: a shape that moves less than this from normal to this case counts as the same
const EDGE = 0.03;            // cm: how close to the edge of the model a part has to come to end there
const FOV = 24;
const NEARBY = 0.8;   // cm: a name that means one place on a part may move this far on it
const FAT = 'fat_under_skin';
/** Parts that go with the skin: the fat that fills the space under it, so that cuts show no gaps, and the muscles behind its flat edge on the left. */
const goesWithSkin = part => part.with === 'skin' || part.id === FAT;
const WAITS = ['setOpacity', 'setTint', 'setFinding', 'setSection', 'setGrey', 'flyTo'];   // calls that make no sense before their body is on the stage

/** `lens` gives the view of the whole arm the height angle that suits the stage as it is. */
export function createScene({ engine, store, room, lens, calm }) {
  const { state } = store;
  const ms = time => calm() ? 0 : time;
  // `body` is the one on the stage; src/main.js says what it holds. For its parts: what the mesh packs say about them, and the opacity they were last given.
  const parts = new Map(), sent = new Map(), tinted = new Set(), dyedUnder = new Set();
  let body = null, places = null, asked = null, pulse = 0, filling = 0, bent = false;
  const know = part => parts.set(part.id, { region: [], ...body.metas.get(part.id), id: part.id, sys: part.tissue, overlay: Boolean(part.overlay) });

  /** The model ends in a straight line above the neck and across the chest. What would go on from there dissolves softly, so that it does not look sawn off.
      The arm hangs down past the edge of the chest, so what counts there is where a part ends. */
  function soft(part, { planes }) {
    if (!planes || part.overlay) return part;
    const { geometry } = part, fades = [...part.fades ?? []];
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    if (max.y > planes.top - 2) fades.push({ point: [0, planes.top, 0], normal: [0, -1, 0], length: 2 });   // also what ends a little lower: it would stand out hard among the rest
    if (Math.abs(min.y - planes.chest) < EDGE) fades.push({ point: [0, planes.chest, 0], normal: [0, 1, 0], length: 5 });
    return fades.length ? { ...part, fades } : part;
  }

  /** Put a body on the stage, in the place of the one that is there. */
  function wear(next) {
    clearTimeout(pulse); clearTimeout(filling);
    if (body) { drop(body); for (const id of body.made.keys()) engine.removePart(id); }
    parts.clear(); sent.clear(); tinted.clear(); dyedUnder.clear();
    body = next;
    for (const part of body.made.values()) try { engine.addPart(soft(part, body)); know(part); } catch (error) { console.warn(error); }
    for (const [name, args] of body.calls.splice(0)) engine[name](...args);
    for (const ear of body.ears) ear.stop = engine.on(ear.event, ear.run);
    places = placesIn(body.boxes ?? parts);
  }
  /** A body that is no longer needed: its pieces stop listening, and anything they still ask for is ignored. */
  function drop(old) {
    old.gone = true;
    for (const ear of old.ears) ear.stop?.();
    for (const piece of old.pieces) try { piece?.dispose?.(); } catch (error) { console.warn(error); }
  }

  /** The engine as one of the later pieces of a body sees it. On the stage, a part it adds takes the place of the old one without a flash, or
      waits unseen until the piece is complete. While the body is still being built out of sight, its parts are only collected, and everything
      else it asks for waits until it comes on. A part that `stays` is left as it is. If the piece fails, undo() puts everything back, except what
      another piece has replaced since. */
  function guest(own, stays = () => false) {
    const was = new Map(), now = new Map(), note = (id, part) => { if (!was.has(id)) was.set(id, own.made.get(id)); now.set(id, part); };
    function put(part) {
      own.made.set(part.id, part);
      if (own !== body) return part.id;
      const done = engine.addPart(soft(part, own)), level = sent.get(part.id) ?? 0;
      know(part); engine.setOpacity(part.id, level, 0); if (!goesWithSkin(parts.get(part.id))) sent.set(part.id, level);
      return done;
    }
    function take(id) { const had = own.made.delete(id); if (own === body) { parts.delete(id); engine.removePart(id); } return had; }
    function listen(event, run) {
      const ear = { event, run, stop: own === body ? engine.on(event, run) : null };
      own.ears.push(ear);
      return () => { ear.stop?.(); own.ears = own.ears.filter(other => other !== ear); };
    }
    const mine = { addPart(part) { if (stays(part.id)) return part.id; note(part.id, part); return put(part); }, removePart(id) { if (stays(id)) return false; note(id); return take(id); }, on: listen };
    return {
      engine: new Proxy(engine, { get(_, name) {
        const value = engine[name];
        return typeof value !== 'function' ? value : (...args) => {
          if (own.gone) return undefined;
          if (mine[name]) return mine[name](...args);
          if (own !== body && WAITS.includes(name)) { own.calls.push([name, args]); return Promise.resolve(false); }
          return value.apply(engine, args);
        };
      } }),
      touched: () => was.keys(),
      undo() { if (!own.gone) for (const [id, part] of was) if (own.made.get(id) === now.get(id)) part ? put(part) : take(id); }
    };
  }
  /** The rest of the base anatomy has come. It joins the few parts the page opened with, and takes their place unless they are finished ones already. */
  function fill(own, more) {
    const { engine: into } = guest(own);
    for (const part of more) if ((own.made.get(part.id)?.from ?? 'model') === 'model') into.addPart(part);
  }
  /** A piece is complete, or gone: give every part the place this view has for it. */
  function refresh() { for (const part of body.made.values()) know(part); layers(400); marks(); }

  const site = () => body.sites[state.site], place = () => places[state.site];
  /** The view whose camera and layers are used. One that comes with a cut of its own is made for looking into it, so without the cut it is the main one. */
  const shownView = () => site().views[state.view]?.cut && !state.cut ? 'main' : state.view;
  /** A scan shows everything that lies in its slice, so in that look the layers are those of the view that the cut was made for. */
  const show = () => site() ? site().show?.[cutNow() && state.look === 'mri' ? cutNow().view : shownView()] ?? site().show?.main ?? {} : place().show;
  const cutOf = id => site()?.cuts?.find(cut => cut.id === id), cutNow = () => cutOf(state.cut), leaves = cut => Boolean(cut?.spare?.length);
  /** The site's own words for what is shown. A view with a cut of its own is made for that cut, so its words go when no cut is open. Where a cut leaves
      parts whole, the words of its view say so: they belong to the cut, and are there while it is open, whichever view that is in. */
  function notesNow() {
    const { views = {}, notes = {} } = site() ?? {}, own = views[state.view]?.cut, cut = cutNow();
    if (own && !cut) return [];
    return [own !== state.cut && leaves(cutOf(own)) ? null : notes[state.view], leaves(cut) ? notes[cut.view] : null].filter(Boolean);
  }
  /** What the cut that is open leaves whole. The scan look cuts everything. */
  const wholeNow = () => state.look === 'tissue' ? (cutNow()?.spare ?? []).map(id => parts.get(id)).filter(Boolean) : [];

  // ---- camera
  /** The view of this place, or of the movement that is open. `still` leaves the movement aside. */
  function ready(still) {
    if (state.move && !still) return fitView(state.move.view, room());
    if (site()) return fitView(framed(shownView()), room());
    const { box, target, from, far, extent } = place();
    if (far) return { position: add(target, unit(from), far), target, fov: lens() };
    return box ? fitBox(box, from, FOV, room()) : fitView({ position: add(target, from), target, fov: FOV, extent }, room());
  }
  /** A view of the site. Where the changed parts that it is about do not quite fit into its own frame, it moves over and makes a little more room, so that they are clear of the controls. */
  function framed(id) {
    const view = site().views[id] ?? site().views.main, own = view.extent;
    const about = own && id === state.view ? new Set((site().anchors ?? []).filter(({ item, part, mark }) => item === id && mark !== false && body.made.has(part)).map(({ part }) => part)) : [];
    const { right, up, back } = axes(view), target = triple(view.target), far = distance(view), low = own?.map(v => -v), high = own?.slice();
    for (const part of about) for (const point of surface(body.made.get(part).geometry, 1, 400)) {
      const c = sub(point, target), k = far / (far - dot(c, back));
      [right, up].forEach((way, i) => { const v = dot(c, way) * k; low[i] = Math.min(low[i], v); high[i] = Math.max(high[i], v); });
    }
    if (!about.size) return view;
    const extent = own.map((v, i) => Math.min((high[i] - low[i]) / 2, v * 1.15)), by = own.map((v, i) => clamp((high[i] + low[i]) / 2, -v * 0.15, v * 0.15)), over = add(right.map(v => v * by[0]), up, by[1]);
    return { ...view, extent, target: add(target, over), position: add(triple(view.position), over) };
  }
  /** The view the page itself would show now. Any other one counts as turned by hand. */
  const expect = () => asked = state.camera ? { ...ready(), ...state.camera, focus: undefined } : ready();
  function fly(time) { engine.flyTo(expect(), ms(time)); return ms(time); }
  const moved = () => !asked || !same(engine.getView(), asked);
  /** Asked before a change of body: how a view of the old body is taken over to the new one, so that it shows the same place just as large.
      It goes by where the two bodies' own views of this place are, and how far away. */
  function carrying(still) {
    const before = ready(still);
    return view => {
      const after = ready(still), k = distance(after) / distance(before), move = point => add(after.target, sub(triple(point), before.target), k);
      return { position: move(view.position), target: move(view.target), up: view.up };
    };
  }

  // ---- layers. A part's own id decides first; otherwise the lower of its tissue and its region.
  // A part in several regions is as visible as the most visible one. The organs of the neck lie among its muscles: a view that says nothing about them shows them like those.
  const ORGANS = 'organs', organs = () => show()[`region:${ORGANS}`] ?? show()['sys:muscle'] ?? 1;
  const levelOf = layer => layer.region === ORGANS ? organs() : layer.id === 'skin' ? show()['sys:skin'] ?? 1 : Math.max(...layer.sys.map(sys => show()[`sys:${sys}`] ?? 1));   // the fat inside a nerve or a palm says nothing about the skin
  const lone = part => state.alone && part.id === state.part;
  function plain(part) {
    if (state.alone && state.part) return lone(part) ? 1 : 0;
    return HOLDS[state.site]?.includes(part.id) ? Math.max(ruled(part), held() * (state.layers[layerOf(part)?.id] ?? 1)) : ruled(part);
  }
  /** How far the muscles have been brought in beyond what the view itself shows of them. */
  function held() {
    const muscle = LAYERS.find(({ id }) => id === 'muscle'), usual = levelOf(muscle), set = state.layers.muscle ?? usual;
    return set > usual ? (set - usual) / (1 - usual) : 0;
  }
  function ruled(part) {
    const rules = show(), own = rules[part.id], places = part.region.filter(name => name !== ORGANS), byRegion = places.length ? Math.max(...places.map(name => rules[`region:${name}`] ?? 1)) : 1;
    const base = own ?? Math.min(rules[`sys:${part.sys}`] ?? 1, byRegion, part.region.includes(ORGANS) ? organs() : 1), layer = layerOf(part), set = layer && state.layers[layer.id];
    if (set === undefined) return base;
    if (set === 0) return 0;
    const usual = levelOf(layer), top = Math.max(base, own === undefined ? byRegion : 1);
    return set <= usual ? base * set / usual : base + (top - base) * (set - usual) / (1 - usual);
  }
  /** A branch of a vessel that a view leaves out is as visible as the vessel that it opens into: without it, the opening in the wall would look like a hole. */
  function opacity(part, been = new Set()) {
    const own = plain(part);
    if (own > 0.02 || !part.mothers || state.alone && state.part) return own;
    been.add(part.id);
    return Math.max(own, ...part.mothers.filter(id => parts.has(id) && !been.has(id)).map(id => opacity(parts.get(id), been)));
  }
  function layers(time) {
    const steps = new Map();
    for (const part of parts.values()) {
      const value = Math.round(opacity(part) * 100) / 100;
      if (goesWithSkin(part) && !lone(part) || sent.get(part.id) === value) continue;
      sent.set(part.id, value);
      steps.set(value, [...steps.get(value) ?? [], part.id]);
    }
    for (const [value, ids] of steps) engine.setOpacity(ids, value, ms(time));
    underSkin(time);
    areas();   // a site switches its own skin areas, so they get the last word
  }
  /** What goes with the skin would show through anything but solid skin. So it goes at once, and comes back only when the skin is solid again.
      The fat does not bend with a joint, so it is also gone while a movement is open. */
  function underSkin(time) {
    clearTimeout(filling);
    const own = [...parts.values()].filter(part => goesWithSkin(part) && !lone(part));
    if (!own.length) return;
    for (const { id } of own) sent.delete(id);
    const skins = [...parts.values()].filter(part => part.sys === 'skin' && !part.overlay && !goesWithSkin(part)), solid = skins.length > 0 && skins.every(({ id }) => sent.get(id) === 1);
    const on = solid && !state.alone ? own.filter(part => part.id === FAT ? !state.move : opacity(part) === 1).map(({ id }) => id) : [];
    engine.setOpacity(own.map(({ id }) => id).filter(id => !on.includes(id)), 0, 0);
    if (!on.length) return;
    if (!ms(time)) return void engine.setOpacity(on, 1, 0);
    filling = setTimeout(() => { if (!state.route) engine.setOpacity(on, 1, 0); }, time + 60);
  }
  /** What the layers list shows: the level of each layer, and whether any of it can be seen. */
  const levels = () => LAYERS.map(layer => {
    const own = [...parts.values()].filter(part => !goesWithSkin(part) && layerOf(part) === layer), lacks = Object.entries(LACKS).filter(([name, [id]]) => id === layer.id && body.failed.includes(name)).map(([, [, text]]) => text);
    return { ...layer, present: own.length > 0, lacks, level: state.layers[layer.id] ?? levelOf(layer), seen: own.some(part => (layer.id !== 'skin' || part.sys === 'skin') && opacity(part) > 0.02) };
  });

  // ---- shape, cut, skin areas, marks
  const amount = () => { for (const group of GROUPS) engine.setFinding(group, amountShown(state), 0); };
  const plane = ({ from, to, normal }) => ({ point: add(from, sub(to, from), state.at), normal });
  const cut = () => { const now = cutNow(); engine.setSection(now ? plane(now) : null, { style: state.look, spare: now?.spare }); };
  // An area named after a ledger item is the marked symptom, which stays on beside whichever nerve area is chosen.
  // Areas are painted on the skin, so they go when the skin does, and while a joint is moved.
  function areas() {
    if (Boolean(state.move) !== bent) { bent = Boolean(state.move); underSkin(0); }
    const skin = LAYERS[0], bare = (state.layers[skin.id] ?? levelOf(skin)) < 0.02;
    for (const [id, { zones = [] }] of Object.entries(body.sites)) for (const zone of zones) zone.set(id === state.site && !bare && !state.move && (zone.id === state.area || Boolean(ledgerItem(zone.id))));
  }

  /** A name can be kept to some views of its site. */
  const inView = views => !views || views.includes(state.view);
  /** Whether something on the model stands for a finding. `mark: false` is a part that is named only as a neighbour. */
  const isFinding = (item, mark) => ledgerItem(item)?.status === 'finding' && mark !== false && amountShown(state) > 0;
  /** The parts to mark now, each with its tone: those of the chosen item, in a picture that is about no single item, such as the first one of a site, every finding that changes a shape, and the part that was clicked.
      A finding has no mark while its shape is the normal one. */
  function marked() {
    const now = new Map(), first = state.view === 'main' || !ledgerItem(state.view);
    if (state.part) now.set(state.part, NEUTRAL);
    if (!state.route && !stepsAside(state, ledgerItem(state.view)?.status)) for (const { item, part, also = [], mark } of site()?.anchors ?? []) {
      if (item !== state.view && !first) continue;
      const finding = isFinding(item, mark), own = [part, ...also].filter(id => parts.has(id)), pushed = finding && !LOOKS.includes(item) && own.some(changes);
      if (first ? !pushed : !finding && mark !== false && ledgerItem(item)?.status === 'finding') continue;
      for (const id of own) now.set(id, pushed ? PUSHED : finding ? LOOKED : NEUTRAL);
    }
    return [...now].filter(([id]) => parts.has(id) && !parts.get(id).overlay);   // an area painted on the skin has its own colour
  }
  /** Whether anything on the stage is violet, so that the page can say what that means. */
  const violetNow = () => marked().some(([, tone]) => tone !== NEUTRAL);
  /** Whether the shape of a part changes enough from normal to this case to be seen. */
  const changing = new WeakMap(), changes = id => {
    const { geometry } = body.made.get(id);
    if (!changing.has(geometry)) { const D = geometry.getAttribute('aDelta')?.array ?? []; let far = 0; for (let i = 0; i < D.length; i += 3) far = Math.max(far, D[i] ** 2 + D[i + 1] ** 2 + D[i + 2] ** 2); changing.set(geometry, far > SEEN ** 2); }
    return changing.get(geometry);
  };
  /** The colours that a view asks for, such as bright vessels in the angiogram look: by part, tissue or region, as in `show`, each with its strength. */
  function dyed(except) {
    const now = new Map();
    for (const { id } of parts.values()) { const dye = !except.has(id) && dyeOf(id), key = dye && dye.join(); if (dye) now.set(key, { dye, ids: [...now.get(key)?.ids ?? [], id] }); }
    return [...now.values()];
  }
  const dyeOf = part => {
    const rules = state.route ? null : site()?.tints?.[shownView()], { id, sys, region, overlay } = parts.get(part);
    return rules && !overlay ? rules[id] ?? rules[`sys:${sys}`] ?? region.map(name => rules[`region:${name}`]).find(Boolean) ?? null : null;
  };
  /** `pulsing` is for a view that is only just being flown to: its marks flare up on arrival. One that is new in the view that is there, such as a part that was clicked, does so at once. */
  function marks({ pulsing = false } = {}) {
    clearTimeout(pulse);
    const now = marked(), fresh = now.filter(([id]) => pulsing || !tinted.has(id)), dyes = dyed(new Map(now)), all = new Set([...now.map(([id]) => id), ...dyes.flatMap(({ ids }) => ids)]), old = [...tinted].filter(id => !all.has(id));
    if (old.length) engine.setTint(old, null, 0, ms(250));
    tinted.clear(); all.forEach(id => tinted.add(id));
    // a marked part keeps the colour of the view under its mark
    const beneath = now.map(([id]) => [id, dyeOf(id)]).filter(([, dye]) => dye), bare = [...dyedUnder].filter(id => !beneath.some(([other]) => other === id));
    if (bare.length) engine.setDye(bare.filter(id => parts.has(id)), null, 0, ms(250));
    dyedUnder.clear(); for (const [id, [colour, strength]] of beneath) { dyedUnder.add(id); engine.setDye([id], colour, strength, ms(250)); }
    for (const { ids, dye: [colour, strength] } of dyes) engine.setTint(ids, colour, strength, ms(250));
    const paint = (some, strength, time) => { for (const [id, tone] of some) engine.setTint(id, tone[state.ground], calm() && tone === NEUTRAL ? 0.2 : tone[strength], ms(time), { moved: Boolean(tone.moved) }); };
    if (calm() || !fresh.length) return paint(now, 'stay', 250);
    paint(now.filter(one => !fresh.includes(one)), 'stay', 250);
    pulse = setTimeout(() => { paint(fresh, 'flare', 350); pulse = setTimeout(() => paint(fresh, 'stay', 800), 750); }, pulsing ? 900 : 0);
  }

  // ---- what the labels should say
  /** Whether a name is true anywhere on its part, and not only at one place of it. */
  const roams = ({ part, mark, name, clinical }) => mark !== false || shorn(name) === shorn(parts.get(part)?.name) || shorn(clinical) === shorn(parts.get(part)?.clinical);
  /** How far a name may move on its part, in cm. `near` is a finding at one end of a large bone, such as the acromion: it must not end up on the rest of that bone. */
  const reach = anchor => anchor.near ?? (roams(anchor) ? Infinity : NEARBY);
  const shorn = name => (name ?? '').toLowerCase().replace(/\b(right|left|the|of|muscle)\b/g, ' ').replace(/\s+/g, ' ').trim();
  /** Where the open cut goes through the parts of these names, for a name whose own point is gone or lies behind the cut. Many names say which place on a part they mean,
      such as an artery between two muscles. Such a name goes no further than the part's nearest face; anywhere else on it the part has its own name. */
  function faces(anchors, wording) {
    const open = cutNow(), found = new Map(), taken = [];
    if (!open) return found;
    const whole = new Set(wholeNow().map(({ id }) => id)), rows = anchors.filter(({ part }) => !whole.has(part)).map(anchor => {
      const own = triple(anchor.point), geometry = body.made.get(anchor.part)?.geometry, point = geometry && (parts.get(anchor.part).overlay ? nearest(faceLine(geometry, amountShown(state), plane(open)), own) : faceOf(geometry, amountShown(state), plane(open), own));
      const part = parts.get(anchor.part), far = point ? size(sub(point, own)) : Infinity;
      return { anchor, part, point, far, fits: far < reach(anchor) || roams(anchor) && !anchor.near };
    }).filter(({ anchor, point, fits }) => point && (fits || !anchor.near)).sort((a, b) => b.fits - a.fits || a.far - b.far);
    for (const { anchor, part, point, fits } of rows) {
      if (taken.some(other => other.part === part && (!fits || size(sub(other.point, point)) < NEARBY / 2))) continue;
      taken.push({ part, point }); found.set(anchor, { point, name: fits ? null : wording(part), roam: fits ? reach(anchor) : Infinity });
    }
    return found;
  }
  const nearest = (points, to) => points.reduce((best, point) => !best || size(sub(point, to)) < size(sub(best, to)) ? point : best, null);
  function labels(choose) {
    if (state.site === 'whole') return SITES.map(({ id, title }) => ({
      key: `site-${id}`, name: title, point: places[id].mark, part: places[id].on, to: places[id].side, always: true, quiet: itemsFor(id).every(({ status }) => status === 'normal'), finding: itemsFor(id).some(item => isFinding(item.id)), go: () => choose.site(id)
    }));
    if (!site()) return [];
    const lines = state.view !== 'canal' || amountShown(state) < 0.5 ? [] : (site().measures ?? []).filter(({ label }) => label in CANAL_MM).map(({ label, a, b }) => ({
      key: `mm-${label}`, name: `${label}, ${CANAL_MM[label]} mm`, a: triple(a), b: triple(b), point: add(triple(a), triple(b)).map(v => v / 2), always: true, strong: true
    }));
    // on the normal shape a name may not say what only the case shows: there a part has its own name, and a mark of the change has none
    // where there is little room, a much shorter name of the part itself will do, and the word "Illustration" stands on the stage once instead of at every name
    const wording = names => state.words === 'clinical' ? names?.clinical ?? names?.name : names?.name, normal = hasChange(state) && amountShown(state) <= 0, tight = room().width < 500 || room().height < 420;
    const nameOf = anchor => { const said = wording(anchor), own = wording(parts.get(anchor.part)); return own && (normal && (own.length < said.length || anchor.mark !== false) || tight && own.length < said.length * 0.65 && anchor.mark === false) ? own : said; };
    // nothing is named that this view does not show
    const canBeSeen = id => !id || parts.has(id) && opacity(parts.get(id)) > 0.15;
    // nor what another finding is about, while one is chosen
    const chosen = ledgerItem(state.view), itsOwn = item => !chosen || item === state.view || !lines.length && ['normal', 'unstated'].includes(ledgerItem(item)?.status);
    const all = site().anchors ?? [], could = !state.labels ? [] : all.filter(({ item, part, views }) => (views ? inView(views) : itsOwn(item)) && canBeSeen(part) && !(normal && parts.get(part)?.overlay) && !stepsAside(state, ledgerItem(item)?.status)), cutFaces = faces(could, wording);
    // a cut is about what it goes through, and what it leaves whole. Something far behind it has no name there, unless the site asks for it.
    const whole = new Set(wholeNow().map(({ id }) => id)), named = could.filter(anchor => anchor.views || !cutNow() || anchor.item === state.view || whole.has(anchor.part) || cutFaces.has(anchor));
    const names = named.map(anchor => {
      const status = ledgerItem(anchor.item)?.status, strong = anchor.item === state.view, name = nameOf(anchor), face = cutFaces.get(anchor), weight = (anchor.views ? 1 : 0) + (ABOUT[state.site]?.includes(parts.get(anchor.part)?.sys) ? 0.5 : 0);
      return {
        key: `${state.site}-${anchor.item}-${all.indexOf(anchor)}`, name, face: face ? { ...face, name: face.name ?? name } : null,
        note: anchor.illustration && !tight && (state.site === 'hand' || amountShown(state) > 0) ? STATUS_LABEL.illustration : '',
        point: triple(anchor.point), part: anchor.part, roam: reach(anchor), weight, asked: Boolean(anchor.views), strong, quiet: !strong && (!status || status === 'normal' || status === 'unstated'), finding: isFinding(anchor.item, anchor.mark),
        go: anchor.item && site().views[anchor.item] ? () => choose.item(anchor.item) : null
      };
    });
    return [...lines, ...names];
  }

  // ---- what is where on the stage, for the names
  /** A part as it is now: its mesh, its state, and the cut that goes through it. */
  function shapeOf(id) {
    const made = body.made.get(id), open = cutNow();
    return made && { geometry: made.geometry, amount: amountShown(state), plane: open && !wholeNow().some(part => part.id === id) ? plane(open) : null };
  }
  /** What the view is about: the marked parts, or the findings where nothing is chosen. */
  function subject() {
    const chosen = marked().map(([id]) => id);
    return chosen.length ? chosen : [...new Set((site()?.anchors ?? []).filter(({ item, mark, part, views }) => inView(views) && isFinding(item, mark) && parts.has(part) && opacity(parts.get(part)) > 0.15).map(({ part }) => part))];
  }
  const sight = createSight({ engine, parts, room, shapeOf, subject, bent: () => Boolean(state.move) });

  return {
    engine, parts, site, sight, wear, drop, guest, fill, refresh, carrying, cutNow, notesNow, wholeNow, violetNow, levels, layers, amount, cut, areas, marks, labels, expect, fly, moved, ready,
    get body() { return body; },
    get places() { return places; },
    get sites() { return body.sites; },
    /** Sites that failed to load, as opposed to those still on their way. */
    get pieces() { return Object.fromEntries(SITES.map(({ id }) => [id, body.sites[id] ? 'here' : body.failed.includes(id) ? 'lost' : 'coming'])); },
    get missing() { return SITES.map(({ id }) => id).filter(id => body.failed.includes(id)); },
    /** A whole body as it stands, every replacement included. */
    finished: ({ made, metas }) => new Map([...made].map(([id, { geometry, tissue }]) => [id, { meta: { region: [], ...metas.get(id), id, sys: tissue }, geometry }])),
    /** Keep the picture on the screen while a lot changes behind it. Returns what fades over to the new one. */
    hold: () => { const release = engine.hold?.(); return async time => release?.(ms(time)); },
    ground: () => engine.setBackground(state.ground),
    /** After something else has used the engine, set every part, shape, cut and mark again. */
    retake(time = 400) { sent.clear(); engine.setTint([...parts.keys()], null, 0, 0); tinted.clear(); layers(time); amount(); cut(); marks(); },
    turnTo: (view, time) => { engine.flyTo(view, ms(time)); return ms(time); },
    getView: () => { const view = engine.getView(); return { ...view, position: triple(view.position), target: triple(view.target), up: view.up && triple(view.up) }; },
    project: point => engine.project(point),
    /** How far the picture has come: null while it moves or parts are on their way, else 0 to 1. */
    settled() { const { phase = 'done', samples = 1 } = engine.stats?.() ?? {}; return phase === 'done' ? 1 : phase === 'still' ? Math.min(1, samples / 20) : null; },
    pick: (x, y) => engine.pick(x, y),
    snapshot: (width, height) => engine.snapshot(width, height),
    resize() { const still = !moved() && !state.route; engine.resize(); if (still && !state.camera) fly(0); },
    onFrame: run => engine.on('frame', run),
    onStill: run => engine.on('still', run),
    scale: height => pixelsPerCm(engine.getView(), height)
  };
}
