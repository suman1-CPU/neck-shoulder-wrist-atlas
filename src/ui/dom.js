// Small helpers for building the page. Strings always go in as text, never as markup.
const SVG = 'http://www.w3.org/2000/svg';

function fill(node, attrs, kids) {
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...kids.flat(Infinity).filter(kid => kid !== undefined && kid !== null && kid !== false));
  return node;
}

export const el = (tag, attrs, ...kids) => fill(document.createElement(tag), attrs, kids);
export const svg = (tag, attrs, ...kids) => fill(document.createElementNS(SVG, tag), attrs, kids);
/** Running text in which a level such as C6-C7, or a size such as 9 mm, stays on one line. */
export const prose = text => text.split(/\b([CT]\d-[CTD]\d|\d+ mm)\b/).map((part, i) => i % 2 ? el('span', { class: 'level' }, part) : part);

const ICONS = {
  cut: ['M2.500 15 8 9.500h13.500L16 15z', 'M8.100 9.400a5 5 0 0 1 9.800 0', 'M6.900 15.100a5.600 5.600 0 0 0 9.500-.100'],
  slices: ['M2.800 6h4.900v12H2.800z', 'M9.550 6h4.900v12h-4.900z', 'M16.300 6h4.900v12h-4.900z'],
  move: ['M7 2.800v7.500', 'M7 10.300a2.700 2.700 0 1 0 0 5.400 2.700 2.700 0 0 0 0-5.400z', 'M9.700 13h11.500', 'M7 21.500a8.500 8.500 0 0 0 7.600-4.600', 'M11.400 18.600l3.200-1.700.500 3.500'],
  layers: ['M12 3.800 20.500 8.400 12 13 3.500 8.400z', 'M3.500 12.400 12 17l8.500-4.600', 'M3.500 16.300 12 20.900l8.500-4.600'],
  view: ['M2.500 12S6 5.800 12 5.800 21.500 12 21.500 12 18 18.200 12 18.200 2.500 12 2.500 12z', 'M12 9.100a2.900 2.900 0 1 0 0 5.800 2.900 2.900 0 0 0 0-5.800z'],
  save: ['M12 4v10.500', 'M7.800 10.500 12 14.700l4.200-4.200', 'M4.500 16.500v2.200c0 .900.700 1.600 1.600 1.600h11.800c.900 0 1.600-.700 1.600-1.600v-2.200'],
  full: ['M9 4H4v5', 'M15 4h5v5', 'M20 15v5h-5', 'M9 20H4v-5'],
  text: ['M5 6h14', 'M5 10.500h14', 'M5 15h14', 'M5 19.500h8'],
  help: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M9.400 9.500a2.700 2.700 0 1 1 3.800 2.400c-.800.400-1.200 1-1.200 1.800v.300', 'M12 16.900v.100'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  open: ['M7 10l5 5 5-5'],
  play: ['M8 5v14l11.500-7z'],
  pause: ['M7 5.500h3.500v13H7zM13.500 5.500H17v13h-3.500z'],
  stop: ['M6.500 6.500h11v11h-11z']
};
export const icon = name => svg('svg', { viewBox: '0 0 24 24', class: ['play', 'pause', 'stop'].includes(name) ? '' : 'glyph', 'aria-hidden': 'true' }, ICONS[name].map(d => svg('path', { d })));

// A ring as a surgeon's pen draws it: nearly round, with the two ends passing each other.
export const RING = 'M1 -9.200C-5 -9.700 -9.300 -5.300 -9.100 .200 -8.900 5.600 -5 9.300 .500 9.100 5.700 8.900 9.300 5 9.100 -.500 8.900 -5.600 5.100 -9.200 -1.200 -8.700';
export const ring = quiet => svg('svg', { viewBox: '-12 -12 24 24', class: quiet ? 'ring is-quiet' : 'ring', 'aria-hidden': 'true' }, svg('path', { d: RING }));

let count = 0;
/** One set of radio buttons shown as words, the current one underlined. */
export function words(legend, options, current, onpick, cls = '') {
  const name = `words-${++count}`;
  return el('fieldset', { class: `words ${cls}` },
    el('legend', { class: 'seen-by-reader' }, legend),
    options.map(([value, text]) => el('label', {},
      el('input', { type: 'radio', name, value, checked: value === current, onchange: () => onpick(value) }),
      el('span', { class: 'word' }, text))));
}
export const choose = (fieldset, value) => { for (const input of fieldset.querySelectorAll('input')) input.checked = input.value === value; };
