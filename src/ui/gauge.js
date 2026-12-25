// Which way is which, and how big: direction words and a scale bar in millimetres.
import { el, svg } from './dom.js';
import { DIRECTIONS } from './words.js';
import { axes, dot } from './frame.js';

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500];   // mm
const GAP = 5, HIGH = 14, WIDEST = 36;                  // px around a word
const LEAST = 0.41;   // an arm lying less flat than this points too nearly at the viewer to say which way is which. None of the ready-made views comes close to it, so a view reads the same on both bodies

export function createGauge(root) {
  const arms = DIRECTIONS.map(direction => ({ ...direction, line: svg('line', { x1: 0, y1: 0 }), text: svg('text') }));
  const compass = svg('svg', { class: 'compass', 'aria-hidden': 'true' }, arms.map(({ line }) => line), arms.map(({ text }) => text));
  const bar = el('i'), size = svg('text', { y: 8, x: 0 }), scale = svg('svg', { role: 'img' }, size), widths = new Map();
  root.append(compass, el('div', { class: 'scale' }, bar, scale));
  let last = '';
  const before = new Map();   // two words that stood next to each other, and whether the first of them came first

  function wide(text) {
    const { textContent: name } = text;
    if (!widths.has(name)) widths.set(name, text.getComputedTextLength());
    return widths.get(name);
  }

  /** On a slanted view two arms can lie almost on one line, such as left and front. Then their words stand side by side across that line, in the order of the ends of
      the arms. That order changes only when it is clearly the other way round, so that the words do not flicker while the model turns. */
  function apart(words) {
    const ends = words.map(({ x, y }) => ({ x, y }));
    for (let round = 0; round < 4; round++) for (let i = 1; i < words.length; i++) for (let k = 0; k < i; k++) {
      const a = words[k], b = words[i], wide = a.own + b.own + 4, high = HIGH + 2;
      if (Math.abs(a.x - b.x) >= wide || Math.abs(a.y - b.y) >= high) continue;
      const level = Math.abs(ends[k].x + ends[i].x) > Math.abs(ends[k].y + ends[i].y), way = level ? 'y' : 'x', need = (level ? high : wide) / 2, by = ends[k][way] - ends[i][way], pair = a.name + b.name;
      const first = Math.abs(by) > 3 ? by < 0 : before.get(pair) ?? true, middle = (a[way] + b[way]) / 2;
      before.set(pair, first);
      a[way] = middle + (first ? -need : need); b[way] = middle + (first ? need : -need);
    }
  }

  /** `pixelsPerCm` is null as long as only the direction is known. */
  function update(view, words, pixelsPerCm, width) {
    const { right, up, back } = axes(view), key = [...right, ...up].map(v => v.toFixed(3)).join() + words + pixelsPerCm?.toFixed(2) + width;
    if (key === last) return;
    last = key;
    const long = width < 560 ? 17 : 26, half = [long + GAP + WIDEST, long + GAP + HIGH + 2];   // drawn at its real size, so the words are never scaled down
    compass.setAttribute('viewBox', `${-half[0]} ${-half[1]} ${2 * half[0]} ${2 * half[1]}`);
    compass.setAttribute('width', 2 * half[0]); compass.setAttribute('height', 2 * half[1]);

    const shown = [];
    for (const { axis, line, text, plain, [words]: name } of arms) {
      if (text.textContent !== name) text.textContent = name;
      const x = dot(axis, right), y = -dot(axis, up), flat = Math.hypot(x, y), own = wide(text) / 2, on = flat > LEAST, far = dot(axis, back) < -0.05;
      if (on) shown.push({ text, name: plain, own, x: x * long + x / flat * (own + GAP), y: y * long + y / flat * (HIGH / 2 + GAP) });
      for (const node of [line, text]) { node.setAttribute('visibility', on ? 'visible' : 'hidden'); node.setAttribute('class', far ? 'is-far' : ''); }
      line.setAttribute('x2', (x * long).toFixed(1)); line.setAttribute('y2', (y * long).toFixed(1));
    }
    apart(shown);
    for (const { text, x, y } of shown) { text.setAttribute('x', x.toFixed(1)); text.setAttribute('y', y.toFixed(1)); }
    bar.parentNode.style.visibility = pixelsPerCm ? '' : 'hidden';
    if (!pixelsPerCm) return;
    const mm = STEPS.findLast(step => step / 10 * pixelsPerCm <= Math.min(110, width * 0.26)) ?? STEPS[0];
    bar.style.width = `${(mm / 10 * pixelsPerCm).toFixed(1)}px`;
    if (size.textContent !== `${mm} mm`) { size.textContent = `${mm} mm`; scale.setAttribute('aria-label', `Scale: the bar stands for ${mm} mm`); }
  }
  /** Lines and words as they stand now, measured from the top left corner of `area`, for a saved picture. */
  update.drawing = area => {
    const from = area.getBoundingClientRect(), box = node => { const { left, top, width, height } = node.getBoundingClientRect(); return { x: left - from.left, y: top - from.top, w: width, h: height }; };
    const round = box(compass), middle = [round.x + round.w / 2, round.y + round.h / 2], on = arms.filter(({ line }) => line.getAttribute('visibility') !== 'hidden');
    const place = (node, x, y) => [middle[0] + Number(node.getAttribute(x)), middle[1] + Number(node.getAttribute(y))];
    return { plate: box(root), middle, bar: box(bar), size: { ...box(size), text: size.textContent }, arms: on.map(({ line, text }) => ({ end: place(line, 'x2', 'y2'), at: place(text, 'x', 'y'), text: text.textContent, far: text.getAttribute('class') === 'is-far' })) };
  };
  return update;
}
