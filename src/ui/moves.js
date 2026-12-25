// Moving a joint. An extra that belongs to no site and to no finding. The movements come from src/move, loaded when they are first asked for:
// what can move, how far, from where to look at it, and the words that have to stay beside it are all theirs.
import { range, stepped } from './controls.js';
import { el, icon } from './dom.js';
import { clamp, size, sub, triple } from './frame.js';
import { angleWords } from './words.js';

/** `before` clears the stage and says what was on it, `home` puts that back, and `go` flies to the view the page should show now. */
export function createMoves({ strips, store, scene, load, before, home, go, calm, failed }) {
  const { state } = store;
  let moves = null, spare = null, back = null, running = false, busy = false, strip = null, slide = null, play = null, select = null, said = null;

  const share = ({ min, max }, angle) => (angle - min) / (max - min);
  const to = at => set(state.move.min + clamp(at, 0, 1) * (state.move.max - state.move.min));
  function set(angle) { running = false; store.set({ angle }); moves.set(state.move.id, angle); show(); }
  function pause() { if (running) { running = false; moves.pause(); show(); } }
  function toggle() {
    if (!state.move) return;
    if (running) return pause();
    if (calm() && state.angle >= state.move.max) return to(0);   // without motion, playing only goes to the end, so the next press goes back
    running = true; moves.play(state.move.id); show();
  }

  // ---- opening, choosing, closing
  /** The movements of one body: the one on the stage, or another that is about to take its place. */
  async function get(body) {
    const made = await load(body);
    made.on('move', ({ id, value, playing }) => { if (made !== moves || state.move?.id !== id) return; running = Boolean(playing); store.set({ angle: value }); show(); });
    return made;
  }
  async function open() {
    if (busy) return;
    busy = true;
    try {
      const { body } = scene, made = moves ?? await get(body);
      if (body !== scene.body) return void made.dispose?.();   // the body was changed meanwhile
      moves = made;
      if (!moves.list().length) throw new Error('there are none');
      back = before();
      store.set({ cut: null, area: 'none', slices: false, sheet: null, part: null, alone: false, camera: null, view: state.site === 'whole' ? state.view : 'main' });   // no finding stays chosen beside a movement
      pick(nearest(moves.list()));
    } catch (error) {
      console.warn('The movements did not load:', error);
      failed();
    } finally { busy = false; }
  }
  /** The first one to show is the one at the place the page is looking at now. Where two are about as near, it is the one listed first. */
  const nearest = list => { const far = list.map(({ view }) => size(sub(triple(view.target), triple(back.at)))), least = Math.min(...far); return list[far.findIndex(cm => cm < least + 6)]; };
  function pick(move) { running = false; store.set({ move, angle: move.min }); moves.set(move.id, move.min); go(); }

  /** Back to rest. Returns what was on the stage before, or null if no movement was open. */
  function end() { if (!state.move) return null; running = false; moves.stop(); store.set({ move: null, angle: 0 }); return back; }
  function leave() { const was = end(); if (was) home(was); }

  // ---- a change of body
  /** While a movement is open, the other body's movements have to be there before that body can take over. */
  async function prepare(body) {
    spare?.dispose?.(); spare = null;
    if (state.move) spare = await get(body).catch(error => { console.warn('The movements of the other body did not load:', error); return null; });
  }
  /** The bodies are being exchanged: let go of the old movements. If one is open, this returns what puts the new body into the same position.
      `carry` takes the view that was there before over to that body. */
  function change(carry) {
    const { move, angle } = state, went = running;
    if (move) { running = false; moves.stop(); }
    moves?.dispose?.(); moves = spare; spare = null;
    if (!move) return null;
    const next = moves?.list().find(({ id }) => id === move.id);
    return () => {
      if (!next) return store.set({ move: null, angle: 0, area: back.area, cut: back.cut, view: back.show });
      store.set({ move: next });
      if (back.turned) Object.assign(back.turned, carry(back.turned));
      set(angle <= move.min ? next.min : clamp(angle, next.min, next.max));   // the bodies rest at slightly different angles
      if (went) toggle();
    };
  }

  // ---- what is on the page
  function build() {
    if (!state.move) { strip?.remove(); strip = null; return; }
    if (!strip) {
      select = el('select', { 'aria-label': 'Which movement', onchange: () => pick(moves.list().find(({ id }) => id === select.value)) }, moves.list().map(({ id, label }) => el('option', { value: id }, label)));
      slide = range('How far', () => to(slide.input.value / 100));
      stepped(slide.input, 0.04, to);
      play = el('button', { type: 'button', class: 'play', onclick: toggle });
      said = el('span', { class: 'move-says' });
      strip = el('section', { class: 'strip moves', 'aria-label': 'Movement' },
        el('div', { class: 'strip-row' }, el('span', { class: 'pick' }, select, icon('open'))),
        el('button', { type: 'button', class: 'square', 'aria-label': 'Close the movement', onclick: leave }, icon('close')),
        el('div', { class: 'move-row' }, play, slide.slider, said));
      strips.prepend(strip);
    }
    select.value = state.move.id; show();
  }
  function show() {
    if (!strip || !state.move) return;
    const words = angleWords(state);
    slide.show(share(state.move, state.angle)); slide.input.setAttribute('aria-valuetext', words);
    if (said.textContent !== words) said.textContent = words;
    if (play.dataset.running === String(running)) return;
    play.dataset.running = running;
    play.replaceChildren(icon(running ? 'pause' : 'play')); play.setAttribute('aria-label', running ? 'Pause the movement' : 'Play the movement');
  }
  /** The reading panel while a movement is open. The findings step aside, so that nothing reads as if it were about them. */
  function page() {
    if (!state.move) return null;
    return [
      el('h2', { tabindex: '-1' }, 'Movement'), el('p', { class: 'lede' }, state.move.note),
      el('ul', { class: 'rows' }, moves.list().map(move => el('li', { class: `row can-go${move.id === state.move.id ? ' is-current' : ''}` },
        el('button', { type: 'button', class: 'row-go', 'data-go': move.id, 'aria-current': move.id === state.move.id && 'true', onclick: () => pick(move) }, el('span'), el('span', { class: 'row-text' }, move.label)))))
    ];
  }

  store.watch(['move'], build);

  return {
    page, open, end, leave, pause, toggle, prepare, change,
    nudge: by => to(share(state.move, state.angle) + by),
    /** Where a point of the body at rest is now. */
    follow: (point, part) => state.move && moves ? triple(moves.follow(point, part)) : point
  };
}
