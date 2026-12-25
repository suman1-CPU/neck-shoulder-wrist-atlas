// Following a nerve from the neck to the hand, at the Tingling site. The route itself comes from src/route and is loaded when first used.
// While a nerve is followed it takes the place of the skin areas and of the slider, which has nothing to change at this site.
import { ITEMS, item as ledgerItem } from '../findings/ledger.js';
import { el, icon, prose, words } from './dom.js';
import { clamp } from './frame.js';
import { routeName, statusWords, stopName } from './words.js';

const NOT_COVERED = 'Not described in these reports';
const NEAR = 0.004;   // this close to a stop is at the stop
const CATCH = 0.08;   // and the slider goes to a stop by itself when it is this close, as a share of the stretch between two stops

/** What a report says about a stop. A stop is a place on the way, never a reason for the symptoms. */
function said(stop, wording) {
  const item = stop.item && ledgerItem(stop.item);
  return item ? { status: statusWords(item), text: item[wording] } : { status: NOT_COVERED };
}
/** Violet marks findings on this page, so on the line of stops only these stops have it. */
const isFinding = stop => Boolean(stop?.item) && ledgerItem(stop.item).status === 'finding';

/** `before` clears the stage and says what was on it, `home` puts that back, and `fit` moves a view clear of the controls. */
export function createRoutes({ strips, deck, decks, store, scene, load, calm, fit, before: clear, home, failed }) {
  const { state } = store;
  let routes = null, tour = null, spare = null, back = null, way = 0, running = false, offered = false, strip = null, rows = [], dots = [], list = null, line = [0, 1];

  // ---- the controls: first one button, then play, a slider with the stops marked on it, and the stops by name
  const start = el('button', { type: 'button', class: 'follow', onclick: enter }, icon('play'), el('span', {}, 'Follow a nerve'));
  const play = el('button', { type: 'button', class: 'play', onclick: () => running ? pause() : run() });
  const input = el('input', { type: 'range', min: 0, max: 100, step: 'any', 'aria-label': 'Along the nerve', oninput: () => { pause(); go(caught(input.value / 100 * (line.length - 1))); } });
  const slider = el('div', { class: 'slider' }, el('div', { class: 'stops' }), input);
  const before = el('button', { type: 'button', 'aria-label': 'Previous stop', onclick: () => jump(-1) }, 'Previous'), after = el('button', { type: 'button', 'aria-label': 'Next stop', onclick: () => jump(1) }, 'Next');
  const name = el('p', { class: 'aside', role: 'status' });
  const node = el('section', { class: 'deck route', 'aria-label': 'Follow a nerve', hidden: true });
  const said3D = el('div', { class: 'route-says' });
  decks.append(node);
  input.addEventListener('keydown', event => {
    const step = { ArrowRight: 0.02, ArrowUp: 0.02, ArrowLeft: -0.02, ArrowDown: -0.02, PageUp: 0.1, PageDown: -0.1 }[event.key];
    if (step) { event.preventDefault(); pause(); go(caught(onLine(way) + step * (line.length - 1))); }
  });

  const stops = () => state.route?.stops ?? [];
  const nearest = at => stops().reduce((best, stop) => !best || Math.abs(stop.t - at) < Math.abs(best.t - at) ? stop : best, null);

  // The line of stops, under the view and in the text. Every stretch between two stops is equally long on it, however far apart they are on the
  // nerve, so that the stops in the neck do not run into each other. A place on this line is a number of stretches.
  function put(route) {
    const own = route.stops.map(({ t }) => t);
    line = [...own[0] > NEAR ? [0] : [], ...own, ...own.at(-1) < 1 - NEAR ? [1] : []];
    store.set({ route, stop: route.stops[0], there: true });
  }
  const onLine = t => { const i = clamp(line.findLastIndex(from => from <= t), 0, line.length - 2); return i + (t - line[i]) / (line[i + 1] - line[i]); };
  const offLine = at => { const i = clamp(Math.floor(at), 0, line.length - 2); return line[i] + (line[i + 1] - line[i]) * (at - i); };
  const caught = at => stops().find(({ t }) => Math.abs(onLine(t) - at) < CATCH)?.t ?? offLine(clamp(at, 0, line.length - 1));

  function show() {
    if (!state.route) return;
    const at = onLine(way), share = at / (line.length - 1), stop = nearest(way), there = Math.abs(stop.t - way) < NEAR;
    input.value = share * 100; slider.style.setProperty('--at', share); list?.style.setProperty('--way', at);
    // stops behind, the one the view is at, and the ones still to come
    for (const { stop: own, node: mark } of [...dots, ...rows]) { const now = own === stop && there ? 'here' : own.t < way ? 'passed' : 'ahead'; if (mark.dataset.phase !== now) mark.dataset.phase = now; }
    node.classList.toggle('is-finding', there && isFinding(stop));
    store.set({ stop, there });
  }
  function go(to) { way = clamp(to, 0, 1); tour.set(way); show(); }
  function jump(by) {
    pause();
    const next = by > 0 ? stops().find(({ t }) => t > way + NEAR) : stops().findLast(({ t }) => t < way - NEAR);
    if (next) go(next.t);
  }

  function run() { if (state.route) { running = true; tour.play(); buttons(); } }
  function pause() { if (running) { running = false; tour.pause(); buttons(); } }
  function buttons() {
    if (play.dataset.running === String(running)) return;
    play.dataset.running = running;
    play.replaceChildren(icon(running ? 'pause' : 'play'), el('span', {}, running ? 'Pause' : 'Play'));
    play.setAttribute('aria-label', running ? 'Pause' : 'Play along the nerve');
  }

  // ---- coming in, choosing a nerve, leaving
  /** The routes of one body: the one on the stage, or another that is about to take its place. */
  async function get(body) {
    const made = await load(body);
    made.fit?.(fit);
    made.on('move', ({ t, playing }) => { if (made !== tour || !state.route) return; way = clamp(t, 0, 1); running = Boolean(playing); show(); buttons(); });
    return made;
  }
  async function enter() {
    if (!offered || start.disabled) return;
    start.disabled = true; start.lastChild.textContent = 'Loading';
    try {
      const { body } = scene, made = tour ?? await get();
      if (body !== scene.body) return void made.dispose?.();   // the body was changed meanwhile
      tour = made; routes = tour.list();
      if (state.site !== 'hand') return;
      back = clear();
      store.set({ area: 'none', cut: null, slices: false, sheet: null, part: null, alone: false });
      pick(routes[0]);
    } catch (error) {
      console.warn('The route did not load:', error);
      failed();
    } finally { start.disabled = false; start.lastChild.textContent = 'Follow a nerve'; }
  }
  function pick(route) {
    pause(); way = 0;
    if (state.route) tour.stop();
    put(route);
    tour.start(route.id); show();
  }
  /** Stop following. The rest of the page takes its own parts, layers and marks back. Returns what was on the stage before, or null. */
  function end() { if (!state.route) return null; pause(); tour.stop(); store.set({ route: null, stop: null }); scene.retake(); return back; }
  function leave() { const was = end(); if (was) home(was); }

  // ---- a change of body
  /** While a nerve is followed, the other body's routes have to be there before that body can take over. */
  async function prepare(body) {
    spare?.dispose?.(); spare = null;
    if (state.route) spare = await get(body).catch(error => { console.warn('The route of the other body did not load:', error); return null; });
  }
  /** The bodies are being exchanged: let go of the old routes. If a nerve is being followed, this returns what goes on from the same place on
      the new body. `carry` takes a view over to that body. */
  function change(carry) {
    const id = state.route?.id, at = way, went = running;
    if (id) { pause(); tour.stop(); }
    tour?.dispose?.(); tour = spare; spare = null; routes = tour?.list() ?? null;
    const route = id && routes?.find(own => own.id === id);
    if (!route) { if (id) store.set({ route: null, stop: null, area: back.area, cut: back.cut }); return null; }
    return () => {
      if (back.turned) Object.assign(back.turned, carry(back.turned));
      put(route);
      tour.start(id, at);
      if (Math.abs(way - at) > 1e-4) go(at);   // for a route that can only begin at the beginning
      if (went) run();
    };
  }

  // ---- what is on the page
  function build() {
    const here = state.site === 'hand' && offered;
    deck.hidden = here; node.hidden = !here;
    node.classList.toggle('is-start', !state.route);
    node.replaceChildren(...state.route ? [play, el('div', {}, slider, el('div', { class: 'ends' }, before, name, after))] : [start]);
    dots = stops().map(stop => ({ stop, node: el('i', { class: isFinding(stop) ? 'stop is-finding' : 'stop' }) }));
    for (const { stop, node: dot } of dots) dot.style.setProperty('--t', onLine(stop.t) / (line.length - 1));
    slider.firstChild.replaceChildren(...dots.map(({ node: dot }) => dot));
    const held = strip?.contains(document.activeElement) && document.activeElement.matches('input');   // choosing with the keyboard goes on
    strip?.remove(); strip = null;
    if (!state.route) return;
    strip = el('section', { class: 'strip', 'aria-label': 'Nerve to follow' },
      el('div', { class: 'strip-row' }, words('Follow', routes.map(route => [route.id, routeName(route, state.words)]), state.route.id, id => pick(routes.find(route => route.id === id)))),
      el('button', { type: 'button', class: 'square', 'aria-label': 'Leave the route', onclick: leave }, icon('close')), said3D);
    strips.prepend(strip);
    if (held) strip.querySelector('input:checked').focus();
    buttons(); show(); arrive();
  }
  /** The stop's own words, and the name of the place, which is given only where the view really is at the stop. */
  function arrive() {
    const { stop, there } = state;
    if (!stop) return;
    const own = stopName(stop, state.words), all = stops(), number = all.indexOf(stop) + 1, beyond = way > all.at(-1).t;   // the nerve goes on to a fingertip after the last stop
    name.textContent = there ? own : beyond ? 'On to the fingertip' : 'Between stops';
    before.disabled = way <= stops()[0].t + NEAR; after.disabled = way >= stops().at(-1).t - NEAR;
    input.setAttribute('aria-valuetext', `${there ? '' : beyond ? 'After ' : 'Near '}stop ${number} of ${all.length}, ${own}`);
    const { status, text } = said(stop, state.words);
    said3D.replaceChildren(el('p', { class: 'row-status' }, `${own}. ${status}`), text ? el('p', {}, prose(text)) : '');
    for (const { stop: own, node: row, more, go: button } of rows) {
      const current = own === stop;
      row.classList.toggle('is-near', current); more.hidden = !current;
      current ? button.setAttribute('aria-current', 'step') : button.removeAttribute('aria-current');
      if (current) row.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
    }
  }
  /** The reading panel while a nerve is followed: every stop, and what a report says about that place. */
  function page() {
    if (!state.route) return null;
    const open = ITEMS.find(({ status }) => status === 'question');
    rows = stops().map(stop => {
      const { status, text } = said(stop, state.words), more = el('p', { class: 'row-line', hidden: true }, prose(text ?? ''));
      const go = el('button', { type: 'button', class: 'row-go', onclick: () => { pause(); jumpTo(stop); } }, el('span', { class: 'rail' }, el('i', { class: isFinding(stop) ? 'stop is-finding' : 'stop' })), el('span', {}, el('span', { class: 'row-title' }, prose(stopName(stop, state.words))), el('span', { class: 'row-status' }, status), more));
      const row = el('li', { class: 'row can-go' }, go);
      row.style.setProperty('--i', onLine(stop.t));
      return { stop, more, go, node: row };
    });
    list = el('ol', { class: line.at(-1) === stops().at(-1).t ? 'rows stops-list' : 'rows stops-list goes-on' }, rows.map(({ node: row }) => row));
    queueMicrotask(() => { show(); arrive(); });
    return [
      el('h2', { tabindex: '-1' }, routeName(state.route, state.words)), el('p', { class: 'lede' }, 'Each stop shows what the reports say about that place, if anything. The nerve test report does not say which stretches of each nerve were tested.'),
      list,
      open && el('section', { class: 'group' }, el('p', { class: 'row-text' }, prose(open[state.words])), el('p', { class: 'row-status plain' }, statusWords(open)))
    ];
  }
  const jumpTo = stop => go(stop.t);

  store.watch(['route', 'site'], build);
  store.watch(['stop', 'there'], arrive);
  store.watch(['words'], () => state.route ? build() : arrive());
  build();

  return {
    page, end, leave, pause, prepare, change,
    /** The controls have another size now, so the view may have to move over. */
    refit() { if (state.route) tour.fit?.(); },
    toggle: () => running ? pause() : state.route ? run() : enter(),
    jump,
    offer(yes) { offered = yes; build(); }
  };
}
