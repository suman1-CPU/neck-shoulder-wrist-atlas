// The reading panel. Every finding is shown word for word from the ledger, with its status label.
import * as ledger from '../findings/ledger.js';
import { choose as pick, el, prose, ring, words } from './dom.js';
import { CREDIT, statusWords } from './words.js';

const { BASIS, BODY_NOTE, CANAL_MM, SITES, STATUS_LABEL, TESTS, itemsFor } = ledger;
const NOTES = [BODY_NOTE, ledger.NORMAL_NOTE].filter(Boolean);   // about the two bodies, and about the end of the slider without the findings
const CASE = ['finding', 'measurement', 'illustration', 'symptom', 'question'];
const calmly = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What the page says of itself where it has no model to show. */
const ALONE = 'The findings come from four written reports: an MRI of the neck, an MRI of the right shoulder and arm, a CT scan of the arteries of both arms, and a nerve test. Where the text speaks of a model, it means the 3D view that is missing here.';

const lines = some => some.map(line => el('p', {}, line));
/** What the model is, and what it is not. The lines about the two bodies and the slider go where there is a 3D view. */
export const basis = () => lines([BASIS[0], ...NOTES, ...BASIS.slice(1)]);
export const credits = () => el('p', { class: 'credit' }, 'Anatomy: ', ...CREDIT.split(/(?<=, )/).map(part => el('span', {}, part)), el('a', { href: './CREDITS.md' }, 'Credits and licence'));

const measures = () => el('dl', { class: 'measures', 'aria-label': 'Spinal canal diameter at the discs' },
  Object.entries(CANAL_MM).map(([level, mm]) => el('div', {}, el('dt', {}, level), el('dd', {}, `${mm} mm`))));

export function createPanel({ root, store, choose }) {
  const { state } = store;
  let scene = null, rows = [], extras = [], instead = () => null;
  const wording = words('Wording', [['plain', 'Plain English'], ['clinical', 'Clinical']], state.words, value => store.set({ words: value }));
  const page = el('div');
  root.replaceChildren(el('div', { class: 'panel-top' }, wording), page);

  const inWords = (plain, clinical) => state.words === 'clinical' ? clinical ?? plain : plain;
  const canShow = item => Boolean(scene?.sites[item.site]?.views?.[item.id]), missing = () => scene?.missing ?? [];
  const failed = text => el('div', { class: 'missing' }, el('p', {}, text), el('button', { type: 'button', class: 'button', onclick: () => location.reload() }, 'Try again'));

  function row(item, { shared, plain }) {
    const go = canShow(item), body = [go && ring(plain || item.status === 'normal'), el('span', { class: 'row-text' }, prose(item[state.words]))];
    const more = el('div', { class: 'row-more', hidden: true });
    const node = el('li', { class: go ? 'row can-go' : 'row' },
      go ? el('button', { type: 'button', class: 'row-go', 'data-go': item.id, onclick: () => choose.item(item.id) }, body) : el('div', { class: 'row-go' }, body),
      el('p', { class: plain ? 'seen-by-reader' : 'row-status' }, statusWords(item, shared)),
      item.id === 'canal' && el('div', { class: 'row-more' }, measures()),
      more);
    rows.push({ item, node, more });
    return node;
  }
  const list = (items, options) => el('ul', { class: 'rows' }, items.map(item => row(item, options)));

  /** Views a site offers that are not about one finding. */
  function extra(id) {
    extras = (scene?.sites[id]?.extra ?? []).map(({ id: view, label }) => ({ view, node: el('button', { type: 'button', class: 'button', onclick: () => choose.view(view) }, label) }));
    return extras.length > 0 && el('div', { class: 'extras' }, extras.map(({ node }) => node));
  }

  /** One site: what was found, then what was normal, then what the reports leave out. */
  function site({ id, title, line, clinical, names }) {
    const items = itemsFor(id), tests = [...new Set(items.map(({ test }) => test))].filter(test => test !== 'none'), one = tests.length === 1;
    const found = items.filter(({ status }) => CASE.includes(status)), normal = items.filter(({ status }) => status === 'normal'), unstated = items.filter(({ status }) => status === 'unstated');
    const quiet = (heading, some) => some.length > 0 && el('section', { class: 'group' }, el('h3', {}, heading), list(some, { shared: one, plain: true }));
    return [
      el('h2', { tabindex: '-1' }, title), el('p', { class: 'lede' }, prose(inWords(line, clinical))),
      names && state.words === 'plain' && el('p', { class: 'source' }, prose(names)),
      one && el('p', { class: 'source' }, `Source: ${TESTS[tests[0]]}`),
      id === 'wrist' && el('p', { class: 'source' }, BASIS[2]),
      extra(id),
      missing().includes(id) ? failed(missing().length > 1 ? 'The 3D view of this place did not load. Its findings are still listed here.' : 'The close-up did not load.') : scene && !scene.sites[id] && el('p', { class: 'source' }, 'The 3D detail here is still loading.'),
      list(found.length ? found : normal, { shared: one }),
      found.length > 0 && quiet(STATUS_LABEL.normal, normal),
      quiet(STATUS_LABEL.unstated, unstated)
    ];
  }

  const opening = () => [
    el('h1', { tabindex: '-1' }, 'Neck, shoulder and wrist atlas'), el('p', { class: 'lede' }, BASIS[0]),
    missing().length > 1 && failed(`The 3D view did not load for: ${SITES.filter(({ id }) => missing().includes(id)).map(({ title }) => title).join(', ')}. The findings are still listed here.`),
    el('ul', { class: 'rows' }, SITES.map(({ id, title, line, clinical }) => el('li', { class: 'row can-go' },
      el('button', { type: 'button', class: 'row-go', 'data-go': id, onclick: () => choose.site(id) }, ring(itemsFor(id).every(({ status }) => status === 'normal')),
        el('span', {}, el('span', { class: 'row-title' }, title), el('span', { class: 'row-line' }, prose(inWords(line, clinical)))))))),
    el('section', { class: 'group about' }, lines([...BASIS.slice(1), ...NOTES]), credits())
  ];

  function fill(...parts) {
    const { activeElement: held } = document, inside = page.contains(held), go = held?.dataset.go, { scrollTop } = root;
    page.replaceChildren(...parts.flat(Infinity).filter(Boolean));
    root.scrollTop = scrollTop;
    // the button that had the focus is gone: go to the same one again, or else to the heading
    if (inside) (page.querySelector(`[data-go="${go}"]`) ?? page.querySelector('h1, h2')).focus({ preventScroll: true });
    pick(wording, state.words);
    mark();
  }
  function render() {
    rows = [];
    const now = SITES.find(({ id }) => id === state.site);
    fill(instead() ?? (now ? [site(now), el('section', { class: 'group about' }, el('h3', {}, 'About this model'), basis(), credits())] : opening()));
  }
  /** With no 3D view, all the findings are written out one after the other. */
  function renderAll() {
    rows = [];
    fill(el('h1', { tabindex: '-1' }, 'Neck, shoulder and wrist atlas'), el('p', { class: 'lede' }, ALONE), SITES.map(entry => el('section', { class: 'group' }, site(entry))), credits());
  }

  function mark(reveal) {
    for (const { view, node } of extras) node.setAttribute('aria-pressed', view === state.view);
    for (const { item, node, more } of rows) {
      const current = item.id === state.view, go = node.querySelector('button.row-go');
      node.classList.toggle('is-current', current);
      if (go) current ? go.setAttribute('aria-current', 'true') : go.removeAttribute('aria-current');
      const cuts = current ? scene?.sites[item.site]?.cuts?.filter(cut => cut.view === item.id) ?? [] : [];
      if (more.childElementCount !== cuts.length) more.replaceChildren(...cuts.map(cut => el('button', { type: 'button', class: 'button', 'data-cut': cut.id, onclick: () => choose.cut(state.cut === cut.id ? null : cut.id) }, `Cut: ${cut.label}`)));
      for (const button of more.children) button.setAttribute('aria-pressed', button.dataset.cut === state.cut);
      more.hidden = !cuts.length;
      if (current && reveal) node.scrollIntoView({ block: 'nearest', behavior: calmly() ? 'auto' : 'smooth' });
    }
  }

  return {
    render, renderAll, mark,
    open(stage, page) { scene = stage; instead = page; render(); },
    top() { root.scrollTop = 0; }
  };
}
