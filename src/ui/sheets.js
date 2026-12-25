// One sheet at a time, in the place of the reading panel, so the 3D view is never covered: layers, view, save, help, about, a part.
import { BODIES, item as ledgerItem } from '../findings/ledger.js';
import { choose as mark, el, icon, prose, words } from './dom.js';
import { LOOK_FROM, MOVES, PEEL, SIGNS, keysFor, statusWords, stepsAside } from './words.js';
import { basis, credits } from './panel.js';
import { mentionsOf } from './mentions.js';
import { clamp } from './frame.js';
import { stepped } from './controls.js';

const TITLES = { layers: 'Layers', view: 'View', save: 'Save or share', help: 'Help', about: 'About this model' };

export function createSheets({ root, store, scene, choose, act, has }) {
  const { state } = store;
  let opener = null, refresh = null, shown = null;
  const button = (text, run) => el('button', { type: 'button', class: 'button', onclick: run }, text);
  const list = (rows, cls) => el('dl', { class: cls }, rows.map(([name, text]) => el('div', {}, el('dt', {}, name), el('dd', {}, text))));

  const builders = {
    layers() {
      const set = (id, value) => store.set({ layers: { ...state.layers, [id]: value } }), made = new Map(), all = el('div', { class: 'sheet-list' });
      const rowOf = ({ id, name }) => {
        if (made.has(id)) return made.get(id);
        const tick = el('input', { type: 'checkbox', onchange: () => set(id, tick.checked ? 1 : 0) }), note = el('p', { class: 'quiet', hidden: true });
        const input = el('input', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': `${name}, how solid`, oninput: () => set(id, input.value / 100) }), slider = el('div', { class: 'slider' }, input), line = el('div', { class: 'layer' }, el('label', { class: 'tick' }, tick, name), slider);
        const row = { tick, input, slider, line, note, node: el('div', {}, line, note) };
        made.set(id, row);
        return row;
      };
      const depth = el('input', { type: 'range', min: 0, max: 100, step: 'any', 'aria-label': 'From skin to bone', oninput: () => peel(depth.value / 100) }), way = el('div', { class: 'slider' }, depth), whole = el('div', { class: 'peel' }, way, el('div', { class: 'peel-ends' }, el('span', {}, 'Skin'), el('span', {}, 'Bone')));
      let here = [], sum = 0;   // the layers there are on the way from skin to bone, and how long that way is
      const peel = at => {
        let left = clamp(at, 0, 1) * sum; const layers = { bone: 1 };
        for (const [id, share] of here) { layers[id] = Math.round(100 * (1 - clamp(left / share, 0, 1))) / 100; left -= share; }
        store.set({ layers });
      };
      stepped(depth, 0.05, peel);
      const reset = button('Back to the layers of this view', () => store.set({ layers: {} })), again = button('Load the page again', () => location.reload());
      refresh = () => {
        const now = scene.levels(), some = now.filter(({ present, lacks }) => present || lacks.length), nodes = [...some.map(layer => rowOf(layer).node), again, reset];
        nodes.forEach((node, i) => { if (all.children[i] !== node) all.insertBefore(node, all.children[i] ?? null); });   // a layer comes into the list when its first part arrives; the line in use stays where it is
        while (all.children.length > nodes.length) all.lastChild.remove();
        for (const { id, level, seen, present, lacks } of some) {
          const { tick, input, slider, line, note } = rowOf({ id });
          line.hidden = !present; note.hidden = !lacks.length; note.textContent = lacks.join(' ');
          tick.checked = seen; input.value = level * 100; slider.style.setProperty('--at', level);
          input.setAttribute('aria-valuetext', level === 0 ? 'off' : level === 1 ? 'solid' : `${Math.round(level * 100)}% solid`);
        }
        again.hidden = !some.some(({ lacks }) => lacks.length);
        here = PEEL.filter(([id]) => now.some(layer => layer.id === id && layer.present)); sum = here.reduce((total, [, share]) => total + share, 0); whole.hidden = here.length < 2;
        const gone = here.reduce((total, [id, share]) => total + share * (1 - now.find(layer => layer.id === id).level), 0) / (sum || 1);
        if (document.activeElement !== depth || Math.abs(depth.value / 100 - gone) > 0.03) depth.value = gone * 100;
        way.style.setProperty('--at', gone); depth.setAttribute('aria-valuetext', `${Math.round(gone * 100)}% of the way to the bones`);
        reset.hidden = !Object.keys(state.layers).length;
      };
      refresh();
      return [whole, el('p', { class: 'quiet' }, 'Tick to show or hide. Slide to make a layer see-through.'), all];
    },
    view() {
      const labels = el('input', { type: 'checkbox', onchange: () => store.set({ labels: labels.checked }) });
      const ground = words('Background', [['dark', 'Dark'], ['light', 'Light']], state.ground, value => store.set({ ground: value }));
      refresh = () => { labels.checked = state.labels; mark(ground, state.ground); };
      refresh();
      return [
        el('h3', {}, 'Look from'), el('div', { class: 'choices' }, LOOK_FROM.map(([name, direction]) => button(name, () => act.lookFrom(direction)))),
        el('div', { class: 'sheet-list' }, button('Start this view again', act.again)),
        el('h3', {}, 'Background'), ground, el('h3', {}, 'On the model'), el('label', { class: 'tick' }, labels, 'Labels')
      ];
    },
    save() {
      const both = el('input', { type: 'checkbox', checked: true, onchange: () => refresh() }), tick = el('label', { class: 'tick' }, both, 'Slices as well');
      const lines = el('div', { class: 'caption' }), told = el('p', { role: 'status' }), address = el('input', { class: 'address', readonly: true, hidden: true, 'aria-label': 'Link to this view' });
      const slices = () => state.slices && both.checked;
      refresh = () => { tick.hidden = !state.slices; lines.replaceChildren(...act.caption(slices()).map(line => el('p', {}, line))); };
      refresh();
      const run = (work, done, failed, meanwhile = '') => async ({ target }) => { if (target.ariaBusy === 'true') return; target.ariaBusy = 'true'; told.textContent = meanwhile; try { await work(); told.textContent = done; } catch (error) { console.warn(error); failed(); } target.ariaBusy = null; };
      return [
        el('h3', {}, 'Caption under the picture'), lines, tick,
        el('div', { class: 'sheet-list' },
          button('Save picture', run(() => act.picture(slices()), 'Picture saved.', () => { told.textContent = 'The picture could not be saved.'; }, 'Making the picture. This takes a second or two.')),
          button('Copy link to this view', run(act.copyLink, 'Link copied.', () => { address.value = act.link(); address.hidden = false; address.select(); told.textContent = 'Copy the link from the box.'; })),
          address, told),
        el('p', { class: 'quiet' }, `The link holds only what is on screen: ${BODIES.length > 1 ? 'the female or male model, ' : ''}the place, the view, the sliders and the layers.`)
      ];
    },
    help: () => [el('h3', {}, 'Moving the model'), list(MOVES, 'keys'), el('h3', {}, 'Colours and sides'), SIGNS.map(line => el('p', {}, line)), el('h3', {}, 'Keyboard'), list(keysFor(has), 'keys')],
    about: () => [el('div', { class: 'about sheet-list' }, basis()), credits()],
    part() {
      const { name, clinical } = scene.parts.get(state.part) ?? {}, plain = name ?? clinical ?? state.part.replaceAll('_', ' ');
      const [first, second] = state.words === 'clinical' ? [clinical ?? plain, plain] : [plain, clinical];
      const found = mentionsOf(state.part).map(ledgerItem).filter(({ status }) => !stepsAside(state, status));
      const alone = button('', () => store.set({ alone: !state.alone }));
      refresh = () => { alone.textContent = state.alone ? 'Bring everything back' : 'Show this part alone'; alone.hidden = Boolean(state.route || state.move); };
      refresh();
      return {
        title: first,
        body: [
          second && second !== first && el('p', { class: 'lede quiet' }, second),
          el('div', { class: 'sheet-list' }, alone),
          found.length === 0 && el('p', { class: 'group' }, 'The findings on this page do not mention this part.'),
          found.map(item => el('section', { class: 'group' },
            el('p', { class: 'row-text' }, prose(item[state.words])), el('p', { class: 'source' }, statusWords(item)),
            scene.sites[item.site]?.views[item.id] && (state.site !== item.site || state.view !== item.id) && el('div', { class: 'sheet-list' }, button('Go to this finding', () => choose.item(item.id)))))
        ]
      };
    }
  };

  function build() {
    refresh = null;
    if (!state.sheet) {
      if (shown) { root.hidden = true; root.replaceChildren(); shown = null; if (opener?.isConnected) opener.focus({ preventScroll: true }); opener = null; }
      return;
    }
    const made = builders[state.sheet](), { title, body } = Array.isArray(made) ? { title: TITLES[state.sheet], body: made } : made;
    const heading = el('h2', { tabindex: '-1' }, title);
    root.replaceChildren(el('div', { class: 'sheet-top' }, heading, el('button', { type: 'button', class: 'square', 'aria-label': 'Close', onclick: () => choose.sheet(null) }, icon('close'))), ...body.flat(Infinity).filter(Boolean));
    root.hidden = false; root.scrollTop = 0;
    if (!shown) opener = document.activeElement;
    shown = state.sheet;
    heading.focus({ preventScroll: true });
  }

  store.watch(['sheet', 'part'], build);
  store.watch(['words'], () => state.sheet === 'part' && build());
  store.watch(['body', 'arrived', 'layers', 'site', 'view', 'labels', 'ground', 'amount', 'cut', 'look', 'slices', 'stop', 'there', 'route', 'move', 'angle', 'alone'], () => refresh?.());
}
