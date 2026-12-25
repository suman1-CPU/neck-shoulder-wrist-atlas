// Puts the page together: what each control does, the keyboard, the link, and what has to change when something is chosen.
import { BODIES, BODY_NOTE, item as ledgerItem } from '../findings/ledger.js';
import { OPENING } from './places.js';
import { createAreaStrip, createBodies, createCutStrip, createDeck, createSites, createTools } from './controls.js';
import { el, icon } from './dom.js';
import { closer, fitView, from, turned } from './frame.js';
import { createGauge } from './gauge.js';
import { createLabels } from './labels.js';
import { createMoves } from './moves.js';
import { readLink, writeLink } from './link.js';
import { createPanel } from './panel.js';
import { makePicture, saveBlob } from './picture.js';
import { createRoutes } from './route.js';
import { createScene } from './scene.js';
import { createSheets } from './sheets.js';
import { createSlicePanel } from './slices.js';
import { FIRST, createStore } from './store.js';
import { LACKS, amountShown, bodyName, brief, caption, hasChange, illustrates, siteTitle, tags } from './words.js';

const FLIGHT = 1300, TURN = 7 * Math.PI / 180;
const SHOWS_CHANGE = ['finding', 'measurement', 'illustration'];
const AGAIN = 'Load the page again to try once more.';
const byId = id => document.getElementById(id);
const mb = bytes => (bytes / 1e6).toFixed(1);
const wait = ms => new Promise(done => setTimeout(done, ms));

/** `change` is what the switch between bodies asks for, if there is one; src/main.js fetches them. */
export function createApp({ change }) {
  const root = byId('app'), stage = byId('stage'), canvas = byId('view'), side = byId('panel');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => reduced.matches;
  const small = matchMedia('(max-width: 899px), (max-height: 500px)'), low = matchMedia('(min-width: 640px) and (max-height: 500px)');   // as in style.css
  const store = createStore({ ...FIRST, ...readLink(location.hash) }), { state } = store;

  const nav = el('nav', { class: 'sites words', 'aria-label': 'What to look at' }), bodiesNode = el('div', { class: 'bodies', role: 'group', 'aria-label': 'Body shown', title: BODY_NOTE }), tools = el('div', { class: 'tools', role: 'group', 'aria-label': 'Tools' });
  const strips = el('div', { class: 'strips' }), deckNode = el('section', { class: 'deck', 'aria-label': 'Model without or with findings' });
  const decks = el('div', { class: 'decks' }, strips, deckNode), gaugeNode = el('div', { class: 'gauge' }), tagNode = el('div', { class: 'tags' });
  const slicesNode = el('section', { class: 'slices', 'aria-label': 'Simulated MRI slices' }), sheet = el('section', { class: 'sheet', hidden: true });
  const hint = el('div', { class: 'label hint is-off' }), notice = el('p', { class: 'notice is-off', role: 'status' });
  const adding = el('p', { class: 'notice is-off', role: 'status' }, el('span'), el('span', { 'aria-hidden': 'true' }));
  stage.before(nav, bodiesNode);
  stage.append(el('i', { class: 'aim' }), hint, el('div', { class: 'notices' }, adding, notice));
  stage.after(tagNode, decks, tools, gaugeNode, slicesNode);
  side.after(sheet);

  const gauge = createGauge(gaugeNode), start = byId('start'), still = byId('still');
  let opened = null;
  const shown = new Promise(done => { opened = done; });   // the live model is on the stage
  let scene = null, labels = null, deck = null, cutStrip = null, slices = null, routes = null, moves = null, room = null, tray = null;
  let landing = 0, flying = false, heading = null, writing = 0, stepping = false;
  const has = { slices: false, move: false, route: false };   // the extras there are. The first two have a button among the tools, the route offers itself at its own site.
  const offer = (id, yes) => { has[id] = Boolean(yes); if (id === 'route') routes.offer(yes); else tray.offer(id, yes); };

  // ---- choosing
  function visit(patch) {
    deck?.stop(); routes?.end(); moves?.end();
    store.set({ camera: null, layers: {}, sheet: null, part: null, alone: false, visit: state.visit + 1, ...patch });
  }
  const cutOf = (id, site = state.site) => scene?.sites[site]?.cuts?.find(cut => cut.id === id);
  /** The cut that a view names, at its start. Most views name none. */
  function ownCut(site, view) { const cut = cutOf(scene?.sites[site]?.views[view]?.cut, site); return cut ? { cut: cut.id, at: cut.start ?? 0.5, look: lookFor(cut) } : { cut: null }; }
  /** A cut that leaves parts whole is a dissection. The scan look belongs to a flat slice through everything. */
  const leaves = cut => Boolean(cut?.spare?.length), lookFor = cut => leaves(cut) ? 'tissue' : state.look;
  /** The cut that comes with a view that is picked: one of its own that is open already stays as it is. */
  const cutFor = (site, view) => site === state.site && cutOf(state.cut)?.view === view ? {} : ownCut(site, view);
  const choose = {
    site(id) { visit({ site: id, view: 'main', ...ownCut(id, 'main'), area: 'none', amount: 1, slices: state.slices && id !== 'whole' }); },
    item(id) {
      const { site, status } = ledgerItem(id);
      visit({ site, view: id, ...cutFor(site, id), area: site === state.site ? state.area : 'none', amount: SHOWS_CHANGE.includes(status) ? 1 : state.amount });
      panel.mark(true);
    },
    view(id) { const view = state.view === id ? 'main' : id; visit({ view, ...cutFor(state.site, view) }); },
    cut(id) {
      const cut = cutOf(id);
      // a view that was made for a cut is of no use without it, so closing the cut steps back to the whole site
      if (!cut) return scene.site()?.views[state.view]?.cut && !state.route ? visit({ cut: null }) : store.set({ cut: null });
      visit({ cut: id, at: cut.start ?? 0.5, look: lookFor(cut), view: scene.site().views[cut.view] ? cut.view : state.view });
      panel.mark(true);
    },
    sheet(id) { store.set({ sheet: id, part: null, alone: false }); }
  };
  const toggle = {
    cut() {
      const cuts = scene?.site()?.cuts ?? [];
      if (state.cut) return choose.cut(null);
      if (!cuts.length) return tell(state.site === 'whole' ? 'Choose a place first, such as the neck or the wrist. Each place has its own cuts.' : scene?.site() ? 'There are no ready-made cuts here.' : scene?.missing.includes(state.site) ? `The cuts did not load. ${AGAIN}` : 'The cuts are still loading.');
      choose.cut((cuts.find(cut => cut.view === state.view) ?? cuts.find(({ id }) => id === 'midline') ?? cuts[0]).id);
    },
    slices() {
      if (!state.slices && state.site === 'whole') return tell('Choose a place first, such as the neck or the wrist. The slices show one place at a time.');
      if (!state.slices) { routes.leave(); moves.leave(); }
      store.set({ slices: !state.slices, sheet: null, part: null, alone: false });
    },
    move() { if (state.move) return moves.leave(); coming('Loading the movements'); moves.open().finally(() => coming(null)); },
    sheet(id) { choose.sheet(state.sheet === id ? null : id); },
    panel() { store.set({ panel: !state.panel }); }
  };

  // ---- messages over the 3D view. Both kinds go away by themselves.
  let quiet = 0, soon = 0, named = null, slow = 0;
  const SLOW = 12000;   // ms without a sign of life before the page says so
  function tell(text) {
    notice.textContent = text; notice.classList.remove('is-off');
    clearTimeout(quiet); quiet = setTimeout(() => notice.classList.add('is-off'), Math.max(4500, 75 * text.length));   // long enough to read it
  }
  /** What is being added behind the open page, or null when that is over. Quick ones pass without a word. */
  function coming(text, got, bytes) {
    clearTimeout(slow);
    if (text !== named) {
      clearTimeout(soon); named = text; adding.classList.add('is-off');
      if (text) { adding.firstChild.textContent = text; soon = setTimeout(() => adding.classList.remove('is-off'), 600); }
    }
    const size = adding.lastChild.textContent = bytes ? `, ${mb(got)} of ${mb(bytes)} MB` : '';
    if (text) slow = setTimeout(() => { adding.lastChild.textContent = `${size}. The connection is slow.`; adding.classList.remove('is-off'); }, SLOW);
  }

  // ---- reading panel and settings: these work before the 3D is there, and without it
  createSites(nav, store, choose);
  const bodies = createBodies(bodiesNode, store, change);
  const panel = createPanel({ root: side, store, choose });
  let onlyText = false;
  const read = () => onlyText ? panel.renderAll() : panel.render();
  const settings = () => { document.documentElement.dataset.ground = state.ground; root.dataset.panel = state.panel ? 'on' : 'off'; root.dataset.slices = state.slices ? 'on' : 'off'; root.dataset.site = state.site; root.dataset.view = state.view; };
  store.watch(['site', 'route', 'move'], () => { read(); panel.top(); });
  store.watch(['words'], read);
  store.watch(['view', 'cut'], () => panel.mark());
  store.watch(['ground', 'panel', 'slices', 'site', 'view'], settings);
  settings(); read();

  /** Words that must stay with the picture: "Illustration", and the notes for this view. The one with that word explains itself when pressed.
      On a small screen long notes are folded into one, of two lines or three. */
  let tagged = '', folded = null;
  function tag() {
    root.dataset.violet = scene?.violetNow() ? 'on' : 'off';
    const now = tags(state, scene?.notesNow(), scene?.wholeNow()), key = [low.matches, small.matches, ...now].join('|');
    if (key === tagged) return;
    tagged = key; folded = null;
    tagNode.replaceChildren(...now.map(text => illustrates(text) ? el('button', { type: 'button', class: 'label', onclick: () => toggle.sheet('about') }, text, el('span', { class: 'seen-by-reader' }, ' About this model')) : el('p', { class: 'label' }, text)));
    const most = low.matches ? 2 : 3;
    if (small.matches && tagNode.offsetHeight > lineHigh * most + 14) fold(now, most);
  }
  const lineHigh = 16.25;   // px, a line of a note on a small screen
  function fold(now, most) {
    const { must, rest } = folded = brief(now), first = must.map(text => `${text}. `).join('');
    let open = false;
    const words = el('span', {}), button = el('button', { type: 'button', class: 'label fold', onclick: () => { open = !open; show(); } }, words, icon('open'));
    const show = () => { button.setAttribute('aria-expanded', open); words.replaceChildren(...(open ? now.map(text => el('span', {}, text)) : [el('b', {}, first), rest.join(' ')])); };
    words.append(el('b', {}, first)); tagNode.replaceChildren(button);
    words.style.setProperty('--lines', Math.max(most, Math.round(words.offsetHeight / lineHigh)));   // the first words are never cut short
    show();
  }
  for (const size of [small, low]) size.addEventListener('change', tag);

  // ---- the still of the opening view, which index.html has already asked for. It stays on top until the live picture under it is just as good,
  // or until somebody turns the model. The words that belong to the picture come with it.
  /** The height angle that makes the live opening view fit the stage just as the still does: see .still in style.css. */
  const lens = () => 2 * Math.atan(stage.clientHeight / 2 / still.getBoundingClientRect().height) * 180 / Math.PI;
  still.firstElementChild?.decode().then(() => {
    if (root.dataset.stage !== 'loading') return;
    root.dataset.still = '';
    tag(); gauge({ position: OPENING.from, target: [0, 0, 0] }, state.words, null, stage.clientWidth);
  }).catch(() => {});

  // ---- the space the controls leave free on the stage
  function measure() {
    const area = stage.getBoundingClientRect(), over = node => {
      const box = node.getBoundingClientRect();
      return box.width && box.height && box.left < area.right - 1 && box.right > area.left + 1 && box.top < area.bottom - 1 && box.bottom > area.top + 1 ? box : null;
    };
    // on a low screen the tools stand at the foot of the page, and the notes are only a corner
    const flat = low.matches, right = flat ? null : over(tools), ends = (list, side) => list.map(over).filter(Boolean).map(box => box[side]);
    const high = Math.max(area.top, ...ends(flat ? [nav] : [nav, tagNode], 'bottom')), foot = Math.min(area.bottom, ...ends([...decks.children], 'top')), floor = flat ? Math.min(foot, ...ends([tools], 'top')) : foot;
    root.style.setProperty('--decks', `${Math.round(area.bottom - foot)}px`);
    // corners that names keep clear of: the directions and scale at the lower left (on a phone at the lower right beside a palm: end), the bodies at the upper right where they do not fit beside the sites, and those notes
    const corner = over(gaugeNode), nook = over(bodiesNode), note = flat && over(tagNode);
    room = {
      width: area.width, height: area.height, left: 0, right: right ? area.right - right.left : 0, top: high - area.top, bottom: area.bottom - floor,
      corner: corner && { left: corner.left - area.left, right: corner.right - area.left, top: corner.top - area.top, end: corner.left - area.left > area.width / 2 },
      nook: nook && nook.bottom > high + 1 ? { left: nook.left - area.left, bottom: nook.bottom - area.top } : null, note: note ? { right: note.right - area.left, bottom: note.bottom - area.top } : null
    };
    return room;
  }

  // ---- moving the camera. Names are hidden on the way and come back on arrival.
  function travel(move) {
    clearTimeout(landing); flying = true; labels.hide(); point(null);
    const time = move();
    if (time) landing = setTimeout(land, time + 60); else land();
  }
  function land() { clearTimeout(landing); if (flying) { flying = false; labels.show(); remember(); } }
  const go = time => travel(() => scene.fly(time));

  // A nerve that is followed and a movement borrow the stage: what was on it is kept, and put back afterwards. `turned` is the view if it
  // was turned by hand; the page's own view needs no keeping, and is framed again for the room there is then.
  const before = () => {
    const was = routes.end() ?? moves.end();
    if (was) return was;
    const now = flying ? scene.expect() : scene.getView(), own = state.camera || !flying && scene.moved();
    return { turned: own ? now : null, at: now.target, area: state.area, cut: state.cut, show: state.view };
  };
  function home({ turned, area, cut, show }) {
    store.set({ area, cut, view: show, camera: null });
    travel(() => { const time = scene.fly(1000); return turned ? scene.turnTo(turned, 1000) : time; });
  }

  function turn(change) {
    routes.pause();
    heading = change(heading ?? scene.getView());
    land(); scene.turnTo({ ...heading, focus: undefined }, 160);
    clearTimeout(turn.over); turn.over = setTimeout(() => { heading = null; remember(); }, 400);
  }

  const act = {
    lookFrom: direction => travel(() => scene.turnTo({ ...from(scene.getView(), direction), focus: undefined }, 900)),
    again: () => visit({}),
    caption: withSlices => caption(state, withSlices, folded?.rest),
    link: () => new URL(address(), location.href).href,
    copyLink: () => navigator.clipboard.writeText(act.link()),
    async picture(withSlices) {
      deck.stop(); routes.pause(); moves.pause();   // the picture and its caption have to be of the same moment
      while (flying) await wait(100);
      const amount = amountShown(state), when = !hasChange(state) ? '' : amount === 0 ? '-without-findings' : amount === 1 ? '-with-findings' : '-between';
      const blob = await makePicture({ scene, stage, labels: labels.drawing(), gauge: gauge.drawing(stage), tags: [...tagNode.children], must: folded?.must, caption: act.caption(withSlices), slices: withSlices ? await slices.snapshot() : null });
      saveBlob(blob, `${siteTitle(state.site).toLowerCase().replace(/[^a-z]+/g, '-')}${when}.png`);   // the body stands in the caption only, where it is said to be the model's
    }
  };

  // ---- the address of this view
  const OWN = { own: true };   // marks the addresses written here, as opposed to one typed or pasted into an open page
  const address = () => `${location.pathname}${location.search}${writeLink(state, scene && !flying && scene.moved() ? scene.getView() : state.camera, Boolean(ownCut(state.site, state.view).cut))}`;
  function remember() { clearTimeout(writing); writing = setTimeout(() => { if (!state.playing && !state.route && !state.move) history.replaceState(OWN, '', address()); }, 350); }
  /** Keep only what the site can show. A link into a site that is still on its way is left as it is until the site is there. */
  function known(asked) {
    const now = scene.sites[asked.site];
    if (!now && !scene.missing.includes(asked.site) && asked.site !== 'whole') return asked;
    const keep = { ...asked }, has = (list, id) => Boolean(list?.some(entry => entry.id === id));
    if (keep.view !== 'main' && !now?.views[keep.view] && !has(now?.extra, keep.view)) keep.view = 'main';
    if (keep.cut === 'own') Object.assign(keep, ownCut(keep.site, keep.view), { look: keep.look });
    if (keep.cut && !has(now?.cuts, keep.cut)) keep.cut = null;
    if (keep.cut) keep.at ??= cutOf(keep.cut, keep.site).start ?? 0.5;   // a link may leave out how far the cut is
    if (leaves(cutOf(keep.cut, keep.site))) keep.look = 'tissue';
    if (keep.area !== 'none' && !has(now?.zones, keep.area)) keep.area = 'none';
    return keep;
  }
  addEventListener('popstate', event => {
    const { body, words, ground, labels: names, panel: text, pieces, arrived } = state;   // the reader's own settings, and what has loaded, are no part of a link
    stepping = true;
    const link = readLink(location.hash), asked = { ...FIRST, words, ground, labels: names, panel: text, pieces, arrived, ...link, body, visit: state.visit + 1 };
    visit(scene ? known(asked) : asked);
    stepping = false;
    // going back does not undo a change of body, but a link pasted into the open page can ask for one
    if (scene && !event.state?.own) change(link.body ?? FIRST.body);
  });
  store.watch(['site', 'view'], (_, changed) => { if (!stepping && (changed.includes('site') || state.site === 'whole')) { clearTimeout(writing); history.pushState(OWN, '', address()); } });

  // ---- pointing and clicking
  let press = null, resting = 0;
  const spot = event => { const box = canvas.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };
  const partAt = (x, y) => { const hit = scene?.pick(x, y); return hit && scene.parts.get(hit.id); };
  function pickAt(x, y) {
    const part = partAt(x, y);
    if (part) store.set({ part: part.id, alone: false, sheet: 'part' }); else if (state.sheet === 'part') choose.sheet(null);
    return part;
  }
  /** The name of what the mouse rests on. */
  function point(event) {
    clearTimeout(resting); hint.classList.add('is-off'); canvas.classList.remove('on-part');
    if (!event || event.pointerType !== 'mouse' || event.buttons || flying) return;
    resting = setTimeout(() => {
      const [x, y] = spot(event), part = partAt(x, y);
      if (!part) return;
      canvas.classList.add('on-part');
      hint.textContent = (state.words === 'clinical' ? part.clinical : part.name) ?? part.name ?? '';
      if (!hint.textContent) return;
      const left = Math.min(x + 14, stage.clientWidth - hint.offsetWidth - 8), top = y + 22 + hint.offsetHeight > stage.clientHeight ? y - hint.offsetHeight - 10 : y + 22;
      hint.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`; hint.classList.remove('is-off');
    }, 160);
  }
  const byHand = () => { if (!scene) return; land(); routes.pause(); point(null); };
  canvas.addEventListener('pointerdown', event => { press = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY, at: performance.now() } : null; byHand(); });
  canvas.addEventListener('pointerup', event => { if (press && event.isPrimary && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 6 && performance.now() - press.at < 600) pickAt(...spot(event)); press = null; });
  canvas.addEventListener('pointermove', event => { if (!event.isPrimary) press = null; point(event); });
  canvas.addEventListener('pointerleave', () => point(null));
  canvas.addEventListener('wheel', byHand, { passive: true });

  // ---- keyboard
  const order = ['whole', 'neck', 'shoulder', 'wrist', 'arteries', 'hand'];
  const step = way => state.route ? routes.jump(way) : state.move ? moves.nudge(way * 0.04) : cutStrip.nudge(way * 0.04);
  const keys = {
    n: () => deck.go(0), c: () => deck.go(1), p: () => state.move ? moves.toggle() : state.site === 'hand' ? routes.toggle() : deck.play(),
    m: () => bodies.swap(), x: toggle.cut, '[': () => step(-1), ']': () => step(1), s: () => { if (has.slices) toggle.slices(); }, v: () => { if (has.move) toggle.move(); }, y: () => toggle.sheet('layers'), l: () => store.set({ labels: !state.labels }),
    t: () => store.set({ words: state.words === 'plain' ? 'clinical' : 'plain' }), b: () => store.set({ ground: state.ground === 'dark' ? 'light' : 'dark' }), f: toggle.panel,
    r: act.again, '?': () => toggle.sheet('help'),
    '+': () => turn(view => closer(view, 0.85)), '=': () => turn(view => closer(view, 0.85)), '-': () => turn(view => closer(view, 1.18)),
    Escape() { if (state.sheet) choose.sheet(null); else if (state.route) routes.leave(); else if (state.move) moves.leave(); else if (state.slices) toggle.slices(); else if (state.cut) choose.cut(null); else if (!state.panel) toggle.panel(); }
  };
  const arrows = { ArrowLeft: [-TURN, 0], ArrowRight: [TURN, 0], ArrowUp: [0, TURN], ArrowDown: [0, -TURN] };
  addEventListener('keydown', event => {
    if (!scene || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const { target, key } = event, kind = target.matches?.('select, .address') ? 'text' : target.matches?.('input') ? 'input' : '';
    if (kind === 'text' && key !== 'Escape') return;
    if (key in arrows) {   // arrow keys belong to a slider, a row of choices, a slice or a scrolling text while it has the focus
      if (kind || [side, sheet, slicesNode].some(node => node.contains(target))) return;
      event.preventDefault(); return turn(view => turned(view, ...arrows[key]));
    }
    if (key === 'Enter' && target === canvas) { if (!pickAt(room.width / 2, room.height / 2)) tell('There is no part in the middle of the view.'); return; }
    const run = /^[0-5]$/.test(key) ? () => choose.site(order[key]) : keys[key.length === 1 ? key.toLowerCase() : key];
    if (run) { event.preventDefault(); run(); }
  });

  // ---- the 3D is ready
  function open({ engine, body, ...extras }) {
    scene = createScene({ engine, store, room: () => room ?? measure(), lens, calm });
    scene.wear(body);
    store.set({ ...known(state), body: body.id });
    tray = createTools(tools, store, toggle);
    deck = createDeck(deckNode, store, calm);
    cutStrip = createCutStrip(strips, store, scene, choose);
    createAreaStrip(strips, store, scene, id => Boolean(ledgerItem(id)));
    routes = createRoutes({ strips, deck: deckNode, decks, store, scene, load: own => extras.route(own ?? scene.body), calm, fit: view => fitView(view, room ?? measure()), before, home, failed: () => { offer('route', false); tell(`The path of the nerve did not load. ${AGAIN}`); } });
    moves = createMoves({ strips, store, scene, load: extras.moves, before, home, go: () => go(FLIGHT), calm, failed: () => { offer('move', false); tell(`The movements did not load. ${AGAIN}`); } });
    slices = createSlicePanel({ root: slicesNode, store, scene, load: extras.slices, moved: () => rename(), failed: () => { offer('slices', false); tell(`The slices did not load. ${AGAIN}`); } });
    createSheets({ root: sheet, store, scene, choose, act, has });
    labels = createLabels({ lines: byId('lines'), layer: byId('labels'), project: (point, part) => scene.project(moves.follow(point, part)), sight: scene.sight, room: () => room });
    panel.open(scene, () => routes.page() ?? moves.page());

    const rename = () => labels.set(state.route ? [] : [...scene.labels(choose).filter(({ part }) => !state.alone || part === state.part), ...slices.labels()], { loose: state.site === 'whole' });
    const stageOf = () => { const amount = amountShown(state); return amount <= 0 ? 0 : amount < 0.5 ? 1 : 2; };
    let stageNow = stageOf();

    // sliders act at once; choosing something new fades over
    store.watch(['amount', 'site', 'route', 'pieces'], () => { scene.amount(); if (stageOf() !== stageNow) { stageNow = stageOf(); rename(); if (!state.route) scene.marks(); } });
    store.watch(['cut', 'at', 'look', 'site', 'arrived'], scene.cut);
    store.watch(['area', 'site', 'move'], scene.areas);
    store.watch(['alone'], () => { if (!state.route) scene.layers(300); });
    store.watch(['layers', 'visit', 'view', 'look', 'cut'], (_, changed) => scene.layers(changed.some(key => ['visit', 'view'].includes(key)) ? 700 : 0));
    store.watch(['part', 'visit', 'ground', 'view'], (_, changed) => scene.marks({ pulsing: changed.includes('visit') }));
    store.watch(['ground'], scene.ground);
    store.watch(['site', 'view', 'amount', 'cut', 'look', 'area', 'route', 'stop', 'move', 'words', 'arrived'], tag);
    store.watch(['arrived'], read);
    store.watch(['visit', 'view', 'labels', 'words', 'cut', 'slices', 'route', 'move', 'alone', 'arrived'], rename);
    // where a cut goes through a part, and which parts can be seen, changes with these sliders: the names follow when they come to rest
    let resting = 0;
    store.watch(['at', 'amount', 'look', 'layers'], () => { clearTimeout(resting); resting = setTimeout(rename, 120); });
    store.watch(['visit'], () => { measure(); go(FLIGHT); });
    store.watch(['cut', 'sheet', 'route', 'move', 'arrived'], () => { measure(); labels.place(); });
    store.watch(['amount', 'cut', 'at', 'look', 'layers', 'area', 'view', 'route'], remember);

    tag(); measure();
    scene.ground(); scene.amount(); scene.cut(); scene.areas(); scene.layers(0); scene.marks(); rename();
    scene.fly(0);

    const redraw = () => { labels.place(); gauge(scene.getView(), state.words, scene.scale(room.height), room.width); };
    scene.onFrame(redraw); scene.onStill(remember);
    store.watch(['words'], redraw);
    const settle = () => {
      const old = room; measure();
      if (old.width !== room.width || old.height !== room.height) { scene.resize(); if (flying && !state.route) go(0); }
      if (old.top !== room.top || old.bottom !== room.bottom || old.right !== room.right) routes.refit();
      labels.measure(); redraw();
    };
    const watcher = new ResizeObserver(settle);
    for (const node of [stage, tagNode, decks, ...decks.children, nav, bodiesNode]) watcher.observe(node);

    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', '3D model. Arrow keys turn it, plus and minus move closer or further away, Enter names the part in the middle.');
    let lost = 0, live = false;
    canvas.addEventListener('webglcontextlost', () => { root.dataset.stage = 'loading'; say('The 3D view stopped. Bringing it back.'); lost = setTimeout(() => say('The 3D view stopped.', true), 6000); });
    canvas.addEventListener('webglcontextrestored', () => { clearTimeout(lost); root.dataset.stage = 'ready'; });
    const covered = 'still' in root.dataset;
    function show(now) {
      if (live) return;
      if (covered && now !== true && !scene.moved() && (scene.settled() ?? 0) < 0.5) return start.classList.add('is-through');
      live = true; root.dataset.stage = 'ready'; bodies.ready(true); redraw(); remember(); opened();
    }
    scene.onFrame(() => show()); setTimeout(() => show(true), covered ? 5000 : 1500);
  }

  // ---- the other body
  /** What has to be there before it can take over: the nerve that is being followed or the movement that is open, and a moment without a flight. */
  async function prepare(body) { await routes.prepare(body); await moves.prepare(body); while (flying) await wait(60); }
  /** The other body takes the place of the one on the stage, and everything the page was showing stays as it was: a view the page made goes to
      the same view of the other body, and one that was turned by hand is taken over to the same place. It happens in one step, so that no
      picture ever holds something of both: names and slices of the old body go first, and those of the new one, its scale and the word
      underlined on the switch come with its first picture. */
  function wear(body) {
    const own = !state.route && (Boolean(state.camera) || scene.moved()), from = scene.getView(), carry = scene.carrying(), follow = routes.change(carry), bend = moves.change(scene.carrying(true));
    stage.classList.add('is-changing');
    labels.hide(); point(null); slices.clear();
    const release = scene.hold();
    try {
      scene.wear(body);
      bend?.();
      store.set({ ...known(state), pieces: scene.pieces, camera: own ? carry(from) : null, arrived: state.arrived + 1 });
      scene.retake(0);
      if (follow) { scene.turnTo({ ...from, ...carry(from), focus: undefined }, 0); follow(); } else scene.fly(0);
    } finally {
      release(0).then(() => {
        store.set({ body: scene.body.id });
        if (!flying) labels.show();
        setTimeout(() => stage.classList.remove('is-changing'), 150);   // the names of the new body are there at once, without fading in
        slices.renew(); remember();
        lacking(body.failed.find(name => LACKS[name]));
      });
    }
  }

  // ---- pieces that are added to the open page
  /** One line about a finer piece that did not come. In Layers it stays readable, at the layer that it belongs to. */
  const lacking = name => { if (LACKS[name]) tell(LACKS[name][1]); };
  /** All of these are missing, because the base they are built on did not come. */
  function short(body, names) {
    body.failed.push(...names.filter(name => !body.failed.includes(name)));
    if (body !== scene.body) return;
    store.set({ pieces: scene.pieces, arrived: state.arrived + 1 });
    tell('Only a part of the 3D model loaded. The findings are still listed.');
  }
  /** A piece of a body is in place, or known to be missing: then `lost` is its name. `site` is its name if it is one of the sites. */
  function joined(body, site, lost) {
    if (body !== scene.body) return;
    lacking(lost);
    const here = site === state.site, still = flying || !scene.moved();
    if (!state.route) scene.refresh();   // a nerve that is being followed has its own layers, until it is left
    // what a link asked for can be shown now; the camera goes there unless it has been moved by hand
    store.set({ ...here ? known(state) : {}, pieces: scene.pieces, arrived: state.arrived + 1, visit: state.visit + (here && still && !state.route ? 1 : 0) });
  }

  /** The base anatomy is complete, behind the few parts that the page opened with. */
  function fill(body, parts) { scene.fill(body, parts); if (body === scene.body && !state.route) scene.refresh(); }

  /** Everything is in place, or known to be missing. The slices and the route are built for the finished model, so they are offered now. */
  function complete({ slices: some, route, move }) { offer('slices', some); offer('move', move); offer('route', route); }

  // ---- before and without the 3D
  function say(words, again) {
    byId('start-words').textContent = words;
    byId('start-size').textContent = '';
    byId('start-bar').hidden = true;
    byId('start').querySelector('button')?.remove();
    if (again) retry();
  }
  function retry() { byId('start').append(el('button', { type: 'button', class: 'button', onclick: () => location.reload() }, 'Try again')); }
  return {
    canvas, state, bodies: BODIES.map(({ id }) => id), open, shown, fill, joined, short, prepare, wear, coming, complete,
    /** Whether the page opens on the opening view. Any other link needs more than the first few parts. */
    plain: state.site === 'whole' && !state.camera,
    places: () => scene.places, guest: (body, stays) => scene.guest(body, stays), finished: body => scene.finished(body), drop: body => scene.drop(body),
    /** The body that is on its way, and how much of it is there. None, or null, when that is over. */
    fetching: (id, share) => bodies.show(id, share),
    refused: id => tell(`The ${bodyName(id)} model did not load. The page shows the ${bodyName(state.body)} one. Choose ${BODIES.find(body => body.id === id).label} again to try once more.`),
    loading(text, done, got, bytes) {
      const line = byId('start-words');
      if (line.textContent !== text) line.textContent = text;
      byId('start-bar').style.setProperty('--done', done);
      const size = byId('start-size').textContent = bytes ? `${mb(got)} of ${mb(bytes)} MB` : '';
      clearTimeout(slow); byId('start').querySelector('button')?.remove();
      slow = setTimeout(() => { if (root.dataset.stage !== 'loading') return; byId('start-size').textContent = `${size ? `${size}. ` : ''}The connection is slow. The findings can be read meanwhile.`; retry(); }, SLOW);
    },
    textOnly(words, again) { clearTimeout(slow); onlyText = true; root.dataset.stage = 'none'; say(words, again); read(); }
  };
}
