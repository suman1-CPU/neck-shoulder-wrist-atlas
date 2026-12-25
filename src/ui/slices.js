// The place for the MRI-style slices under the 3D view. The slices themselves come from src/mri and are loaded when first opened.
import { choose as mark, el, icon, words } from './dom.js';
import { add, clamp, dot, sub, triple } from './frame.js';
import { amountShown } from './words.js';

const GROUPS = ['neck', 'shoulder', 'wrist'];
const KINDS = [['t1', 'T1'], ['t2', 'T2'], ['pdfs', 'Fat-suppressed']], USUAL = { shoulder: 'pdfs' };

export function createSlicePanel({ root, store, scene, load, moved, failed }) {
  const { state } = store;
  const host = el('div', { class: 'slices-host' }), wait = el('p', { class: 'slices-wait', role: 'status' });
  const kinds = words('Kind of MRI', KINDS, 't2', kind => { picked = kind; slices?.setSequence(kind); });
  root.append(el('div', { class: 'slices-top' }, el('h2', {}, 'Slices'), kinds,
    el('button', { type: 'button', class: 'square', 'aria-label': 'Close the slices', onclick: () => store.set({ slices: false }) }, icon('close'))), wait, host);

  let slices = null, making = null, picked = null, point = null, turn = 0, told = 0, following = false;
  const spot = [0, 0, 0];   // kept as one array, so the mark on the model follows it

  const finding = groups => { for (const group of groups) slices?.setFinding(group, amountShown(state)); };
  const along = cut => { const path = sub(cut.to, cut.from); return { path, share: to => dot(sub(to, cut.from), path) / dot(path, path) }; };
  function hold(to) { point = to; to.forEach((v, i) => { spot[i] = v; }); moved(); }

  /** The slices of the body on the stage, made when they are first opened. */
  async function make() {
    const { body } = scene, { createSlices } = await load(), made = await createSlices({ host, engine: scene.engine, dataUrl: body.dataUrl });
    if (body !== scene.body) made.dispose?.(); else made.on('move', follow);
    return made;
  }
  async function open() {
    const mine = ++turn, late = () => mine !== turn || !state.slices;
    wait.textContent = 'Loading the slices';
    try {
      making ??= make();
      const made = await making;
      if (late()) return;
      slices = made;
      point = null;
      const kind = picked ?? USUAL[state.site] ?? 't2';
      mark(kinds, kind); slices.setSequence(kind); finding(GROUPS);
      await slices.open(state.site);
      if (late()) return;
      wait.textContent = '';
      lead(true);
    } catch (error) {
      console.warn('The slices did not load:', error);
      if (late()) return;
      if (!slices) { making = null; failed(); }
      store.set({ slices: false });
    }
  }

  /** A slice was moved: the cut through the model goes to the same place. */
  function follow(value) {
    const to = value && triple(value.point ?? value);
    if (!to?.every(Number.isFinite) || performance.now() - told < 250) return;   // an echo of our own setPoint
    hold(to);
    const cut = scene.cutNow();
    if (!cut) return;
    following = true; store.set({ at: clamp(along(cut).share(to), 0, 1) }); following = false;
  }
  /** The cut was moved: the slices go to the same place, staying where they are in the other two directions. */
  function lead(fresh) {
    const cut = scene.cutNow();
    if (!slices || !state.slices || !cut || following) return;
    const { path, share } = along(cut);
    hold(fresh || !point ? add(cut.from, path, state.at) : add(point, path, state.at - share(point)));
    told = performance.now(); slices.setPoint([...point]);
  }

  store.watch(['slices', 'site'], (_, changed) => {
    if (state.slices) open();
    else if (changed.includes('slices')) { turn++; slices?.close(); point = null; moved(); }
  });
  store.watch(['amount'], () => { if (state.slices && GROUPS.includes(state.site)) finding([state.site]); });
  store.watch(['cut', 'at'], (_, changed) => lead(changed.includes('cut')));

  return {
    snapshot: () => slices.snapshot(),
    /** Before a change of body its slices go, and after it they are made again, from the other body's own files. */
    clear() { turn++; slices?.dispose?.(); slices = making = null; host.replaceChildren(); point = null; if (state.slices) wait.textContent = 'Loading the slices'; },
    renew() { if (state.slices) open(); },
    /** With no cut to show where the slices are, a mark on the model does. */
    labels: () => state.slices && point && !scene.cutNow() ? [{ key: 'slices', name: 'Slices cross here', point: spot, always: true }] : []
  };
}
