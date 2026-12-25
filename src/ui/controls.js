// The controls around the 3D view: sites, the two bodies, tools, the slider from the model without the findings to the one with them, and the strips above it.
import { BODIES, SITES } from '../findings/ledger.js';
import { choose as mark, el, icon, words } from './dom.js';
import { SHORT, WHOLE, amountShown, amountWords, bodyName, hasChange, whyStill } from './words.js';
import { clamp } from './frame.js';

export function createSites(root, store, choose) {
  const buttons = [WHOLE, ...SITES].map(({ id, title }) => el('button', { type: 'button', class: 'word', 'data-site': id, onclick: () => choose.site(id) },
    el('span', { class: 'long' }, title), el('span', { class: 'short' }, SHORT[id] ?? (id === 'whole' ? WHOLE.short : title))));
  root.append(...buttons);
  const update = () => { for (const button of buttons) button.dataset.site === store.state.site ? button.setAttribute('aria-current', 'true') : button.removeAttribute('aria-current'); };
  store.watch(['site'], update); update();
}

/** Which body is shown. With one body in the list of the ledger there is no switch at all. The body on the stage is underlined. While the other one loads, its line grows and a percentage stands in place of its name, so that nothing else has to move. */
export function createBodies(root, store, change) {
  if (BODIES.length < 2) { const none = () => {}; root.remove(); return { show: none, ready: none, swap: none }; }
  const buttons = BODIES.map(({ id, label }) => el('button', { type: 'button', class: 'word', onclick: () => change(id) }, el('span', { class: 'name' }, label), el('span', { class: 'share', 'aria-hidden': 'true' })));
  const says = el('p', { class: 'seen-by-reader', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true });
  root.append(el('div', { class: 'words' }, buttons), says);
  let coming = null;
  /** `id` is the body that is on its way, or null, and `share` how much of it is there. */
  function show(id, share = 0) {
    const percent = Math.floor(share * 100);
    coming = id; says.hidden = !id;
    BODIES.forEach((body, i) => {
      buttons[i].setAttribute('aria-pressed', body.id === store.state.body);
      buttons[i].classList.toggle('is-coming', body.id === id);
      buttons[i].style.setProperty('--done', share); buttons[i].lastChild.textContent = body.id === id ? `${percent}%` : '';
    });
    if (!id) return;
    says.textContent = `Loading, ${percent}%`;
    says.setAttribute('aria-label', `Loading the ${bodyName(id)} body`); says.setAttribute('aria-valuenow', percent);
  }
  store.watch(['body'], () => show(null)); show(null);
  /** Until there is a model on the stage, the switch only says which body is coming. */
  const ready = yes => { for (const button of buttons) button.disabled = !yes; };
  ready(false);
  return { show, ready, /** Go to the one that is not there, or call it off if it is on its way. */ swap: () => change(coming ? store.state.body : BODIES.find(({ id }) => id !== store.state.body).id) };
}

export function createTools(root, store, toggle) {
  const tool = (id, name, picture, run) => el('button', { type: 'button', class: 'tool', 'data-tool': id, onclick: run }, icon(picture), el('span', {}, name));
  const cut = tool('cut', 'Cut', 'cut', toggle.cut), slices = tool('slices', [el('span', { class: 'long' }, 'Simulated MRI'), el('span', { class: 'short' }, 'Slices')], 'slices', toggle.slices), full = tool('full', 'Full 3D', 'full', toggle.panel);
  const move = tool('move', [el('span', { class: 'long' }, 'Movement'), el('span', { class: 'short' }, 'Move')], 'move', toggle.move);
  const extras = { slices, move };
  slices.hidden = move.hidden = true;   // until it is known that there are any
  const sheets = [['layers', 'Layers', 'layers'], ['view', 'View', 'view'], ['save', 'Save', 'save'], ['help', 'Help', 'help']].map(([id, name, picture]) => tool(id, name, picture, () => toggle.sheet(id)));
  root.append(cut, slices, move, ...sheets.slice(0, 3), full, sheets[3]);
  const update = () => {
    const { state } = store;
    cut.setAttribute('aria-pressed', Boolean(state.cut));
    slices.setAttribute('aria-pressed', state.slices);
    move.setAttribute('aria-pressed', Boolean(state.move));
    sheets.forEach(button => button.setAttribute('aria-expanded', state.sheet === button.dataset.tool));
    full.setAttribute('aria-pressed', !state.panel);
    full.replaceChildren(icon(state.panel ? 'full' : 'text'), el('span', {}, state.panel ? 'Full 3D' : 'Text'));
    full.setAttribute('aria-label', state.panel ? 'Full 3D, hide the text' : 'Show the text');
  };
  store.watch(['cut', 'slices', 'move', 'sheet', 'panel'], update); update();
  return { offer(id, yes) { extras[id].hidden = !yes; } };
}

export const range = (label, oninput, more = {}) => {
  const input = el('input', { type: 'range', min: 0, max: 100, step: 'any', 'aria-label': label, oninput, ...more });
  const slider = el('div', { class: 'slider' }, input);
  return { slider, input, show(value) { slider.style.setProperty('--at', value); if (Number(input.value) !== value * 100) input.value = value * 100; } };
};
// arrow keys on a slider with free steps move it by almost nothing, so give them a useful size
export const stepped = (input, step, set) => input.addEventListener('keydown', event => {
  const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 4, PageDown: -4 }[event.key];
  if (!way) return;
  event.preventDefault(); set(clamp(Number(input.value) / 100 + way * step, 0, 1));
});

/** The main control: from the model without the findings to the one with them, by hand or by itself. */
export function createDeck(root, store, calm) {
  const { state } = store;
  let raf = 0, timer = 0;
  const halt = () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  const stop = () => { halt(); store.set({ playing: false }); };

  function glide(to, time, then) {
    halt();
    const first = state.amount, start = performance.now();
    if (calm()) { store.set({ amount: to }); return void then?.(); }
    const step = now => {
      const t = clamp((now - start) / time, 0, 1), eased = t * t * (3 - 2 * t);
      store.set({ amount: t === 1 ? to : first + (to - first) * eased });
      if (t < 1) raf = requestAnimationFrame(step); else then?.();
    };
    raf = requestAnimationFrame(step);
  }
  const loop = to => glide(to, 1700, () => { timer = setTimeout(() => loop(1 - to), calm() ? 1800 : to ? 1400 : 900); });
  const play = () => { if (!hasChange(state)) return; if (state.playing) return stop(); store.set({ playing: true }); loop(state.amount > 0.5 ? 0 : 1); };
  const go = to => { if (!hasChange(state)) return; store.set({ playing: false }); glide(to, 900 * Math.abs(to - state.amount) + 150); };

  const { slider, input, show } = range('From the model without findings to the one with findings', () => {
    stop(); const value = input.value / 100;
    store.set({ amount: value < 0.02 ? 0 : value > 0.98 ? 1 : value });
  });
  stepped(input, 0.05, amount => { stop(); store.set({ amount }); });
  const button = el('button', { type: 'button', class: 'play', onclick: play });
  const normal = el('button', { type: 'button', onclick: () => go(0) }, 'Without findings'), affected = el('button', { type: 'button', onclick: () => go(1) }, 'With findings');
  const aside = el('p', { class: 'aside' }), violet = el('span', { class: 'violet' }, 'Violet marks the change');
  root.append(button, el('div', { class: 'track' }, slider, el('div', { class: 'ends' }, normal, aside, affected)));

  const update = () => {
    const amount = amountShown(state), can = hasChange(state);
    show(amount);
    input.setAttribute('aria-valuetext', amountWords(amount));
    for (const control of [input, button, normal, affected]) control.disabled = !can;
    root.classList.toggle('is-still', !can);
    normal.classList.toggle('is-here', can && amount < 0.02); affected.classList.toggle('is-here', can && amount > 0.98);
    const note = whyStill(state);
    if (aside.dataset.note !== note) { aside.dataset.note = note; aside.replaceChildren(note || violet); }
    if (button.dataset.playing !== String(state.playing)) {
      button.dataset.playing = state.playing;
      button.replaceChildren(icon(state.playing ? 'stop' : 'play'), el('span', {}, state.playing ? 'Stop' : 'Play'));
      button.setAttribute('aria-label', state.playing ? 'Stop' : 'Play from the model without findings to the one with findings, and back');
    }
  };
  store.watch(['amount', 'playing', 'site', 'pieces'], update); update();
  return { play, go, stop };
}

/** The ready-made cuts of a site, how far along, and what the cut face looks like. */
export function createCutStrip(root, store, scene, choose) {
  const { state } = store;
  let strip = null, slide = null, looks = null;
  const nudge = by => { if (state.cut) store.set({ at: clamp(state.at + by, 0, 1) }); };

  function build() {
    const held = document.activeElement?.closest('.pick') && strip?.contains(document.activeElement);   // choosing with the keyboard goes on
    strip?.remove(); strip = null;
    const cuts = scene.site()?.cuts ?? [];
    if (!state.cut || !cuts.length) return;
    const select = el('select', { 'aria-label': 'Which cut', onchange: () => choose.cut(select.value) }, cuts.map(({ id, label }) => el('option', { value: id, selected: id === state.cut }, label)));
    slide = range('Move the cut', () => store.set({ at: slide.input.value / 100 }));
    stepped(slide.input, 0.02, at => store.set({ at }));
    // the scan look belongs to a flat slice: from a cut that leaves parts whole it goes on to one, down the middle if there is one
    const flat = cuts.filter(cut => !cut.spare?.length), slice = flat.find(({ id }) => id === 'midline') ?? flat[0], here = flat.some(({ id }) => id === state.cut);
    looks = (here || slice) && words('Cut face', [['tissue', 'Tissue'], ['mri', 'MRI look']], state.look, look => { store.set({ look }); if (look === 'mri' && !here) choose.cut(slice.id); }, 'looks');
    strip = el('section', { class: 'strip cuts', 'aria-label': 'Cut' },
      el('div', { class: 'strip-row' }, el('span', { class: 'pick' }, select, icon('open')), looks),
      el('button', { type: 'button', class: 'square', 'aria-label': 'Close the cut', onclick: () => choose.cut(null) }, icon('close')),
      slide.slider);
    slide.slider.style.gridColumn = '1 / -1';
    root.append(strip);
    if (held) select.focus();
    move();
  }
  const move = () => { slide?.show(state.at); slide?.input.setAttribute('aria-valuetext', `${Math.round(state.at * 100)}% of the way`); };
  store.watch(['cut', 'site', 'arrived'], build); store.watch(['at'], move); store.watch(['look'], () => looks && mark(looks, state.look));
  build();
  return { nudge };
}

/** The skin areas of the hand, shown one at a time beside the marked area. */
export function createAreaStrip(root, store, scene, isItem) {
  const { state } = store;
  let strip = null;
  function build() {
    strip?.remove(); strip = null;
    const zones = (scene.site()?.zones ?? []).filter(({ id }) => !isItem(id));
    if (!zones.length || state.route || state.move) return;   // the areas are not open together with a nerve or a movement
    strip = el('section', { class: 'strip areas' }, el('span', { class: 'strip-name', 'aria-hidden': 'true' }, 'Skin area'), words('Skin area', [['none', 'None'], ...zones.map(({ id, label }) => [id, [label.replace(/ nerve$/, ''), label.endsWith(' nerve') && el('span', { class: 'long' }, '\u00a0nerve')]])], state.area, area => store.set({ area })));
    root.prepend(strip);
  }
  store.watch(['site', 'route', 'move', 'arrived'], build); store.watch(['area'], () => strip && mark(strip, state.area));
  build();
}
