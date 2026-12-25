// Start-up, and changing between bodies where there is more than one. The findings are on the page before any 3D file is asked for, and they stay there if
// the 3D cannot be shown. A plain start shows a still picture first, then the few parts that the opening view shows (data/<body>/first.*), and the rest
// of the base anatomy after that. Finer parts and the five sites are added behind the open page, the chosen site first. Where two packs bring the
// same part, their order in LATER decides which one stays, and not which of them was here first.
// The other body is fetched when it is asked for, put together out of sight, and then takes the place of the first one in a single step.
import { createApp } from './ui/app.js';

// what is added once the page is open, in this order, and what the page says meanwhile. The organs have the final shape of some small neck muscles that are
// also in the nerves and the arteries, so they come after those
const LATER = { nerves: 'Adding finer nerves', arteries: 'Adding the arteries', organs: 'Adding the windpipe, gullet and thyroid gland', muscles: 'Adding the neck and back muscles', skin: 'Adding the skin', neck: 'Adding the neck', shoulder: 'Adding the shoulder', wrist: 'Adding the wrist', hand: 'Adding the hand' };
const ORDER = ['model', ...Object.keys(LATER)], rank = pack => ORDER.indexOf(pack);   // anything a part can come from, the last one with the last word
const DETAIL = ['nerves', 'organs', 'muscles', 'skin'];   // these only bring parts; the others are sites
const PATIENCE = 40000;              // ms without any sign of life before the page goes on without a pack
const FIRST = 'first';               // the pack with only what the opening view shows
const LOADING = 0.9;                 // how much of a change of body is loading, for the progress on the switch; the rest is building

const EXTRAS = { slices: ['mri', 'mri.json'], route: ['route', 'route.json'] };   // movements are prepared, but not part of this version
const answers = url => fetch(url, { method: 'HEAD' }).then(answer => answer.ok, () => false);
let files = {
  engine: () => import('./engine/index.js'), model: () => import('./model.js'),
  later: name => import(`./${DETAIL.includes(name) ? 'detail' : 'findings'}/${name}.js`),
  // three extras, loaded only when first used. Each is a module, and a file of its own for each body. Where one of them is missing, its button stays hidden
  slices: () => import('./mri/index.js'), route: () => import('./route/index.js'), move: () => import('./move/index.js'),
  has: async ([folder, file], dataUrl) => await answers(new URL(`./${folder}/index.js`, import.meta.url)) && answers(dataUrl + file),
  // the small piece of the movements that the engine has to know from the start
  shader: () => undefined
};
let THREE = null, read = null;    // three.js, and loadModel from src/model.js
let live = null, wanted = null;   // the body on the stage, and the one that is on its way
let resting = null;               // the packs of the body that was on the stage before, so that going back to it takes no loading
let engine = null;
const app = createApp({ change });
/** For tools/poster.mjs, which photographs the opening view. */
export const onStage = () => live && { engine, body: live, places: app.places(), whole: !live.partial && !live.busy && !live.waiting.length };
const breathe = () => new Promise(done => setTimeout(done));

function canDraw() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return Boolean(gl);
}

/** A body: where its files are, and what has been made of them so far. `tell` hears about every pack that is on its way, and `had` are
    packs that were read before. */
function newBody(id, tell, had = []) {
  const dataUrl = `./data/${id}/`, packs = new Map(had), metas = new Map(), by = new Map(), about = new Map();   // `by` says which later piece a part came from, or was taken away by, and `about` which pack its names are from
  const body = { id, dataUrl, packs, metas, by, tell, parts: null, made: new Map(), calls: [], ears: [], pieces: [], sites: {}, done: [], failed: [], waiting: Object.keys(LATER), heard: performance.now(), gone: false };

  // opening.json lists the packs that this body has: tools/poster.mjs writes it once they are all there. As long as one of the finer pieces is not
  // on that list it is still being made, and nothing is said about it if it is missing
  let listed = null;
  fetch(`${dataUrl}opening.json`).then(answer => answer.json()).then(({ packs }) => { listed = packs; }).catch(() => {});
  body.promised = name => DETAIL.includes(name) && listed !== null && !listed.includes(name);

  /** A pack is read once. One that was fetched ahead is simply there when it is asked for. */
  function pack(url, name) {
    const key = url + name;
    if (packs.has(key)) return packs.get(key);
    const own = { url, name, part: 0, bytes: 0, ready: null };
    packs.set(key, own);
    fetch(`${key}.json`).then(answer => answer.json()).then(head => { own.bytes ||= head.bytes; }).catch(() => {});
    own.ready = read(url, (part, _, got, all) => { own.part = part; if (all) own.bytes = all; body.heard = performance.now(); body.tell(own); }, name).then(pack => { own.part = 1; own.there = true; return pack; }, error => { packs.delete(key); throw error; });
    return own;
  }
  /** loadModel as the pieces of this body get it. */
  body.loadModel = async (from, onProgress, name = 'model') => {
    const own = pack(!from || from === './data/' ? dataUrl : from, name), { parts, info } = await own.ready;
    for (const { meta } of parts.values()) {
      const had = metas.get(meta.id), from = meta.from ?? name, below = had && rank(from) < rank(about.get(meta.id));
      metas.set(meta.id, below ? { ...meta, ...had } : { ...had, ...meta });
      if (!below) about.set(meta.id, from);
    }
    onProgress?.(1, name);
    // a pack that is used a second time goes out as a copy, in case the first user has changed its shapes
    const again = own.used; own.used = true;
    return { parts: new Map([...parts].map(([id, { meta, geometry }]) => [id, { meta, geometry: again ? geometry.clone() : geometry }])), info };
  };
  /** Start on everything another body needed, all at once. Whoever asks for a pack hears if it failed. */
  body.ahead = other => { for (const { url, name } of other.packs.values()) if (url === other.dataUrl && name !== FIRST) pack(dataUrl, name).ready.catch(() => {}); };
  return body;
}
/** Wait for something that this body loads. True if nothing at all has come for so long that the page had better go on without it. */
async function silent(work, body) {
  let watch = 0; body.heard = performance.now();
  const late = new Promise(done => { watch = setInterval(() => { if (performance.now() - body.heard > PATIENCE) done(true); }, 1000); });
  try { return await Promise.race([work.then(() => false), late]); } finally { clearInterval(watch); work.catch(() => {}); }
}
const made = ({ meta, geometry }) => ({ id: meta.id, geometry, tissue: meta.sys, closed: meta.closed, group: meta.group ?? null, from: meta.from });
/** Read the base anatomy of a body. */
async function base(body) {
  const { parts, info } = await body.loadModel();
  body.parts = parts; body.planes = info.planes;
  for (const part of body.parts.values()) body.made.set(part.meta.id, made(part));
  return body;
}
/** Read only what the opening view shows, if there is a pack of it. Its `boxes` say where the parts are that the page takes its views from,
    so that the views are the same as with the whole base. A part whose final version is not in the base says so in `from`. */
async function opening(body) {
  try {
    const load = body.loadModel(undefined, undefined, FIRST);
    if (await silent(load, body)) throw new Error('no answer');
    const { parts, info } = await load;
    if (!info.boxes) throw new Error('the first pack has no boxes');
    body.boxes = new Map(Object.entries(info.boxes).map(([id, about]) => [id, { region: [], ...about, id }]));
    for (const part of parts.values()) body.made.set(part.meta.id, made(part));
    body.partial = true; body.planes = info.planes;
    return body;
  } catch { return base(body); }
}
/** The rest of the base joins the open page. Every site is built on the whole base, so nothing else is added before. */
async function rest(body) {
  const words = 'Adding the rest of the model';
  body.tell = pack => { if (!body.gone && !wanted) app.coming(words, ...downloaded(pack)); };
  app.coming(words);
  try {
    const load = body.loadModel();
    if (await silent(load, body)) throw new Error('no answer');
    const { parts } = await load;
    if (body.gone) return;
    body.parts = parts; body.partial = false;
    app.fill(body, [...parts.values()].map(made));
  } catch (error) {
    if (body.gone) return;
    console.warn('The rest of the model did not load.', error);
    app.short(body, body.waiting.splice(0).filter(name => !body.promised(name)));
  }
  app.coming(null);
  await breathe();
}
const downloaded = ({ part, bytes }) => [Math.min(1, part / 0.9) * bytes, bytes];   // the first nine tenths of a pack's progress are its download
function share({ packs }) {
  let got = 0, all = 0;
  for (const { part, bytes } of packs.values()) { got += part * bytes; all += bytes; }
  return all ? got / all : 0;
}

const siteOf = name => DETAIL.includes(name) ? null : name;
/** A body has to do without one of its later pieces. */
function lose(name, body) {
  if (body.promised(name)) return;
  if (!body.failed.includes(name)) body.failed.push(name);
  app.joined(body, siteOf(name), name);
}
/** Add one of the later pieces to a body. If it fails or stalls, the body does without it. */
async function bring(name, body) {
  const stays = id => rank(body.by.get(id) ?? body.made.get(id)?.from) > rank(name);   // the part that is there comes from a pack with the last word
  const { engine: own, undo, touched } = app.guest(body, stays), site = siteOf(name);
  const work = (async () => {
    const { build } = await files.later(name), made = await build({ engine: own, parts: body.parts, THREE, loadModel: body.loadModel, body: body.id, dataUrl: body.dataUrl });
    if (body.gone) return made?.dispose?.();
    if (site && !(made?.views?.main && made.show)) { made?.dispose?.(); throw new Error(`${name} came without a main view`); }
    body.pieces.push(made); body.done.push(name); body.failed = body.failed.filter(other => other !== name);
    if (site) body.sites[site] = made;
    for (const id of touched()) body.by.set(id, name);
    app.joined(body, site);
  })().catch(error => {
    if (body.gone) return;
    if (!body.promised(name)) console.warn(`Not added: ${name}.`, error);
    undo();   // it may have stopped half way
    lose(name, body);
  });
  if (await silent(work, body)) { console.warn(`No answer from: ${name}.`); lose(name, body); }   // if it comes after all, it is still added
}

/** Add what the body on the stage still lacks, behind the open page, until another body is asked for. */
async function finish(body) {
  if (body.busy) return;
  body.busy = true;
  if (body.partial) await rest(body);
  while (body.waiting.length && !body.gone && !wanted) {
    const name = body.waiting.splice(Math.max(0, body.waiting.indexOf(app.state.site)), 1)[0];
    body.tell = pack => { if (!body.gone && !wanted) app.coming(LATER[name], ...downloaded(pack)); };
    if (!body.promised(name)) app.coming(LATER[name]);
    await bring(name, body);
    app.coming(null);
    await breathe();
  }
  body.busy = false;
  if (body.waiting.length || body.gone) return;
  const [slices, route] = await Promise.all(Object.values(EXTRAS).map(extra => files.has(extra, body.dataUrl)));
  if (!body.gone) app.complete({ slices, route, move: false });
}

/** The switch between bodies. The one on the stage stays in use until the other one is complete. */
async function change(id) {
  if (id === (wanted ?? live).id) return;
  const next = wanted = id === live.id ? null : newBody(id, progress, resting?.id === id ? resting.packs : []), off = () => wanted !== next;
  app.fetching(next && id);
  if (!next) return finish(live);   // back to the one that never left
  const steps = next.waiting.length;
  let most = 0, built = 0;
  function progress() { if (!off()) app.fetching(id, most = Math.max(most, LOADING * share(next) + (1 - LOADING) * built / steps)); }
  try {
    next.ahead(live);
    await base(next);
    while (next.waiting.length && !off()) { await bring(next.waiting.shift(), next); built++; progress(); await breathe(); }
    const short = next.failed.filter(name => live.done.includes(name));
    // one piece that is missing is no reason to refuse the whole body: its place says so. More than one looks like a lost connection.
    if (short.length > 1) throw new Error(`the first body has these, and this one did not get them: ${short.join(', ')}`);
    if (!off()) await app.prepare(next);
    if (off()) return app.drop(next);
    app.wear(next);
    resting = { id: live.id, packs: [...live.packs].filter(([, { there, name }]) => there && name !== FIRST) };
    live = next; wanted = null;
  } catch (error) {
    app.drop(next);
    if (off()) return;
    console.warn(`The ${id} body did not load.`, error);
    wanted = null; app.refused(id);
  }
  app.fetching(null);
  finish(live);
}

async function start() {
  if (!canDraw()) return app.textOnly('This browser cannot show the 3D view. It may be out of date, or 3D graphics (WebGL) may be switched off in its settings. A current Chrome, Edge, Firefox or Safari usually works. The findings from the four reports are written out below.');
  try {
    // stand-ins for the engine and the sites, used while building the page; see dev/ui
    if (new URLSearchParams(location.search).has('mock')) files = await import('../dev/ui/mock.js');
    const words = 'Loading the 3D model', tell = pack => app.loading(words, pack.part, ...downloaded(pack));
    app.loading(words, 0);
    const [three, { createEngine }, { loadModel }, move] = await Promise.all([import('three'), files.engine(), files.model(), files.shader()]);
    THREE = three; read = loadModel;
    const asked = app.state.body, other = app.bodies.find(id => id !== asked);
    const [made, body] = await Promise.all([
      createEngine(app.canvas, { background: app.state.ground, move }),
      (app.plain ? opening : base)(newBody(asked, tell)).catch(error => { console.warn(`The ${asked} body did not load.`, error); if (!other) throw error; return base(newBody(other, tell)); })
    ]);
    engine = made; live = body;
    app.open({
      engine, body, slices: files.slices,
      route: async own => (await files.route()).createRoute({ engine, parts: app.finished(own), THREE, dataUrl: own.dataUrl }),
      moves: async own => (await files.move()).createMovement({ engine, parts: app.finished(own), THREE, dataUrl: own.dataUrl })
    });
    if (body.id !== asked) app.refused(asked);
  } catch (error) {
    console.error(error);
    return app.textOnly('The 3D model did not load. The findings from the four reports are written out below.', true);
  }
  await app.shown;   // the first picture has the line and the processor to itself
  finish(live);
}

start();
