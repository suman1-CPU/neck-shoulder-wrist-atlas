// The address that reopens a view. It holds the body, the site, the view, the sliders and the layers, and nothing else.
import { BODIES, SITES } from '../findings/ledger.js';
import { LAYERS } from './words.js';
import { clamp } from './frame.js';

const NAME = /^[a-z0-9_]{1,48}$/, percent = v => String(Math.round(v * 100)), share = text => clamp(Number(text) / 100 || 0, 0, 1);

/** `shut` says that the view has a cut of its own and that it has been closed. */
export function writeLink(state, camera, shut) {
  const out = [];
  const put = (key, value) => out.push(`${key}=${value}`);
  if (state.body !== BODIES[0].id) put('body', state.body);   // the page opens on the first one
  if (state.site !== 'whole') put('site', state.site);   // no site at all is the view the page starts with
  if (state.view !== 'main') put('view', state.view);
  const { up } = camera ?? {}, tilted = up && Math.hypot(up[0], up[1] - 1, up[2]) > 0.01;   // some views do not have the head at the top
  if (camera) put('camera', [...camera.position, ...camera.target, ...tilted ? up : []].map(v => +v.toFixed(2)).join(','));
  if (state.amount !== 1) put('findings', percent(state.amount));
  if (state.cut) put('slice', [state.cut, percent(state.at), state.look].join(',')); else if (shut) put('slice', 'none');
  if (state.area !== 'none') put('area', state.area);
  const layers = Object.entries(state.layers).map(([id, value]) => `${id}.${percent(value)}`);
  if (layers.length) put('layers', layers.join(','));
  return out.length ? `#${out.join('&')}` : '';
}

/** Read a link. Anything unknown or out of range is left out. */
export function readLink(hash) {
  const asked = new URLSearchParams(hash.replace(/^#/, '')), state = {};
  const name = key => NAME.test(asked.get(key) ?? '') ? asked.get(key) : undefined;
  if (BODIES.some(({ id }) => id === asked.get('body'))) state.body = asked.get('body');
  if (['whole', ...SITES.map(({ id }) => id)].includes(asked.get('site'))) Object.assign(state, { site: asked.get('site'), view: name('view') ?? 'main' });
  const amount = asked.get('findings') ?? asked.get('case');   // the second is an older word for it
  if (amount !== null) state.amount = share(amount);
  const [cut, at, look] = (asked.get('slice') ?? '').split(',');
  if (cut === '' && state.site && state.site !== 'whole') state.cut = 'own';   // the one that belongs to the view, if there is one
  else if (cut !== 'none' && NAME.test(cut)) Object.assign(state, { cut, at: at ? share(at) : null, look: look === 'mri' ? 'mri' : 'tissue' });
  if (name('area')) state.area = name('area');
  const layers = {};
  for (const pair of (asked.get('layers') ?? '').split(',')) { const [id, value] = pair.split('.'); if (LAYERS.some(layer => layer.id === id)) layers[id] = share(value); }
  if (Object.keys(layers).length) state.layers = layers;
  const place = (asked.get('camera') ?? '').split(',').map(Number);
  if ([6, 9].includes(place.length) && place.every(v => Number.isFinite(v) && Math.abs(v) < 500)) state.camera = { position: place.slice(0, 3), target: place.slice(3, 6), up: place.length === 9 && Math.hypot(...place.slice(6)) > 0.1 ? place.slice(6) : [0, 1, 0] };
  return state;
}
