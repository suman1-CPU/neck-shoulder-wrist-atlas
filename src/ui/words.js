// Names used by the controls, and the few lines worked out from what is on screen. Findings come from the ledger, not from here.
import { BODIES, SITES, STATUS_LABEL, TESTS, item as ledgerItem, itemsFor } from '../findings/ledger.js';

export const CREDIT = 'Z-Anatomy, BodyParts3D, CC BY-SA 4.0';
export const SIMULATED = 'Simulated from the 3D model, not a scan';   // stays with the slices wherever they are shown
export const WHOLE = { id: 'whole', title: 'Neck to hand', short: 'All' };
export const SHORT = { shoulder: 'Shoulder' };

export const LAYERS = [
  { id: 'skin', name: 'Skin', sys: ['skin', 'fat'] },
  { id: 'muscle', name: 'Muscles', sys: ['muscle'] },
  { id: 'organ', name: 'Windpipe, gullet, thyroid gland', sys: ['gland', 'mucosa'], region: 'organs' },   // their rings and muscle coats as well, by region
  { id: 'tendon', name: 'Tendons and ligaments', sys: ['tendon', 'ligament', 'capsule', 'retinaculum', 'bursa'] },
  { id: 'bone', name: 'Bones and discs', sys: ['bone', 'cartilage', 'disc'] },
  { id: 'nerve', name: 'Nerves', sys: ['nerve', 'cord', 'dura'] },
  { id: 'artery', name: 'Arteries', sys: ['artery'] },
  { id: 'vein', name: 'Veins', sys: ['vein'] }
];

/** The bones that the muscles of a place hold on to, where its views leave them out. They come with the muscles, so that these do not hang in the air. */
export const HOLDS = { neck: ['hyoid', 'manubrium', ...['clavicle', 'scapula', 'rib_1', 'rib_2', 'costal_cartilage_1', 'sternoclavicular_capsule'].flatMap(name => [`${name}_r`, `${name}_l`])] };

export const layerOf = part => LAYERS.find(({ region }) => region && part.region.includes(region)) ?? LAYERS.find(({ sys }) => sys.includes(part.sys));

/** One slider from skin to bone: the layers that it takes away, one after the other, and how much of its way each one takes. The bones stay. */
export const PEEL = [['skin', 0.24], ['muscle', 0.28], ['organ', 0.08], ['vein', 0.08], ['artery', 0.08], ['nerve', 0.09], ['tendon', 0.15]];

/** What the page says in Layers when one of the packs that only bring parts did not come: the layer it belongs to, and the words. */
export const LACKS = {
  nerves: ['nerve', 'The finer nerves did not load. The ones shown are simpler.'],
  organs: ['organ', 'The windpipe, gullet and thyroid gland did not load.'],
  muscles: ['muscle', 'The full neck and back muscles did not load. The ones shown are simpler.'],
  skin: ['skin', 'The finer skin did not load. The one shown is simpler.']
};

// +X is the body's own left, +Y the head, +Z the front
export const DIRECTIONS = [
  { axis: [-1, 0, 0], plain: 'Right', clinical: 'R' }, { axis: [1, 0, 0], plain: 'Left', clinical: 'L' },
  { axis: [0, 1, 0], plain: 'Head', clinical: 'H' }, { axis: [0, -1, 0], plain: 'Foot', clinical: 'F' },
  { axis: [0, 0, 1], plain: 'Front', clinical: 'A' }, { axis: [0, 0, -1], plain: 'Back', clinical: 'P' }
];
export const LOOK_FROM = [['Front', [0, 0, 1]], ['Back', [0, 0, -1]], ['Right side', [-1, 0, 0]], ['Left side', [1, 0, 0]], ['Above', [0, 1, 0.001]], ['Below', [0, -1, 0.001]]];

/** The keyboard list. It names only what is there: slices, a nerve to follow and movements are extras. */
export const keysFor = ({ slices, route, move }) => [
  ['0', 'Neck to hand'], ['1 to 5', SITES.map(({ id, title }) => SHORT[id] ?? title).map((name, i) => i ? name.toLowerCase() : name).join(', ')],
  ['N, C', 'Without findings, with findings'], ['P', 'Play or stop'],
  ['X', 'Cut on or off'], ['[ and ]', `Move the cut${move ? ' or a joint' : ''}${route ? ', or go from stop to stop on a nerve' : ''}`], slices && ['S', 'Simulated MRI slices'], move && ['V', 'Movement'], ['Y', 'Layers'], ['L', 'Labels'],
  ['T', 'Plain or clinical words'], ['B', 'Dark or light background'], ['F', 'Full 3D, without the text'],
  BODIES.length > 1 && ['M', `${BODIES.map(({ label }) => label).join(' or ')} body`], ['Arrows', 'Turn the model'], ['+ and −', 'Closer, further away'], ['Enter', 'Name the part in the middle. Press Tab first until the model is selected.'],
  ['R', 'Start this view again'], ['?', 'This list'], ['Esc', 'Close']
].filter(Boolean);
export const MOVES = [
  ['Mouse', 'Drag to turn, scroll to come closer, drag with the right mouse button to move sideways'],
  ['Touch', 'One finger turns, two fingers move, pinch to come closer'],
  ['Click', 'Click or tap any part to see what it is']
];
/** What the colours mean, and whose right and left it is. */
export const SIGNS = [
  'On the model, violet marks a finding: a part that a report describes as changed. Any other part that you choose is lit in light grey. In the lists, a grey ring stands beside what was reported as normal or not stated.',
  'Right and left are always the person’s own. Seen from the front, the right arm is on the left of the picture.'
];

const CHANGES = ['whole', 'neck', 'shoulder', 'wrist'];   // the places where the findings change a shape
/** Whether the shapes of a site are on the stage: 'here', 'coming' or 'lost'. Without them the stage shows plain anatomy, so nothing may be said there about the case. */
export const pieceOf = (state, id = state.site) => state.pieces[id] ?? 'coming';
export const hasChange = state => CHANGES.includes(state.site) && (state.site === 'whole' ? CHANGES.some(id => id !== 'whole' && pieceOf(state, id) !== 'lost') : pieceOf(state) === 'here');
/** What stands at the slider where it cannot change anything. */
export function whyStill(state) {
  if (hasChange(state)) return '';
  if (!CHANGES.includes(state.site)) return 'Same in both';
  return state.site !== 'whole' && pieceOf(state) === 'coming' ? 'Still loading' : 'Not loaded';
}
// along a nerve each stop is shown as the report describes it
export const amountShown = state => hasChange(state) ? state.amount : state.route ? 1 : 0;

/** Beside a movement nothing is said or marked that is about a symptom, so that the movement does not look like its cause. */
export const stepsAside = (state, status) => Boolean(state.move) && ['symptom', 'question'].includes(status);

/** The ledger's rule: anything built to a size no report gives carries this word for as long as it can be seen. */
const isIllustration = state => amountShown(state) > 0 || state.site === 'hand' && pieceOf(state) === 'here' || Boolean(state.move);

/** The ledger's own words for what is shown: the chosen finding, or the stop on a nerve. In a site's main view, the finding drawn there
    as an illustration, or else the first with a note. A skin area brings the note about skin areas with it. */
function notes(state) {
  if (state.site === 'whole' || state.site === 'hand' && !state.route && pieceOf(state) !== 'here') return [];
  const items = itemsFor(state.site), first = items.find(({ status }) => status === 'illustration') ?? items.find(({ note }) => note);
  const shown = state.route ? [ledgerItem(state.stop?.item)] : [state.view === 'main' ? first : ledgerItem(state.view), state.area !== 'none' && items.find(({ status }) => status === 'question')];
  return shown.filter(item => item?.note && !stepsAside(state, item.status) && (amountShown(state) > 0 || !['finding', 'measurement', 'illustration'].includes(item.status))).map(({ note }) => note);
}

export const stopName = (stop, wording) => wording === 'clinical' ? stop.clinical ?? stop.name : stop.name;
export const routeName = (route, wording) => wording === 'clinical' ? route.clinical ?? route.label : route.label;
export const angleWords = ({ move, angle }) => `${Math.round(angle)} ${move.unit}`;
export const bodyName = id => BODIES.find(body => body.id === id).label.toLowerCase();
export const siteTitle = id => id === 'whole' ? WHOLE.title : SITES.find(site => site.id === id).title;

export function amountWords(amount) {
  if (amount <= 0) return 'without findings';
  return amount >= 1 ? 'with findings' : `${Math.round(amount * 100)}% of the way to the findings`;
}
/** An item's status label, or the item's own words in its place, and the test it comes from. The test is left out where the label already names its source, as a symptom's does, or
    where `shared` says that the whole list has it in common. An item that comes from no report says so either way. */
export function statusWords({ status, test, label: own }, shared) {
  const label = own ?? STATUS_LABEL[status], from = TESTS[test];
  return !from || status === 'symptom' || shared && test !== 'none' ? label : `${label}: ${from}`;
}

const greyCut = state => Boolean(state.cut) && state.look === 'mri';
/** What an open cut goes round instead of through, in words. A long list is no help: then the site's own words for the view say it, or else a short line. */
export function leftWhole(parts, wording, note) {
  if (parts.length > 4) return /left whole/i.test(note ?? '') ? '' : 'Some parts are left whole';
  return parts.length ? `Left whole: ${parts.map(({ name, clinical }) => ((wording === 'clinical' ? clinical : name) ?? name).replace(/^[A-Z](?=[a-z])/, letter => letter.toLowerCase())).join(', ')}` : '';
}
/** The words that have to stay with what is shown. They are on the stage, and on the saved picture itself. `own` are the site's own words for this
    view and cut, a movement brings some too, and `whole` is what the cut leaves whole.
    A note that says it is an illustration does the work of both. */
export function tags(state, own = [], whole = []) {
  const all = [...new Set([isIllustration(state) && STATUS_LABEL.illustration, ...notes(state), ...own, state.move?.note, leftWhole(whole, state.words, own.join(' ')), greyCut(state) && SIMULATED].filter(Boolean))];
  return all.filter(text => !all.some(other => other !== text && text !== STATUS_LABEL.illustration && other.includes(text))).filter(text => text !== STATUS_LABEL.illustration || !all.some(other => other !== text && illustrates(other)));
}
export const illustrates = text => /illustration/i.test(text);
/** The same words for where there is little room: first those that nobody may miss, then the rest. */
export function brief(texts) {
  const must = [texts.some(illustrates) && STATUS_LABEL.illustration, texts.some(text => text.includes(SIMULATED)) && SIMULATED].filter(Boolean);
  return { must, rest: texts.flatMap(text => text.split(SIMULATED)).map(text => text.replace(/^[.\s]+|\s+$/g, '').replace(/^illustration\.\s+/i, '')).filter(text => text && !must.includes(text)) };
}

/** The lines under a saved picture. The body has a line of its own, about the model, so that it is not read as part of the case. `notes` are those that are folded on the picture itself. */
export function caption(state, slices, notes = []) {
  // a place on a nerve is captioned by its own name, not as part of the symptoms
  const what = state.route ? routeName(state.route, state.words) + (state.there ? `: ${stopName(state.stop, state.words)}` : '') : [siteTitle(state.site), hasChange(state) && amountWords(amountShown(state))].filter(Boolean).join(', ');
  return [what, state.move && `${state.move.label}, ${angleWords(state)}`, isIllustration(state) && STATUS_LABEL.illustration, (slices || greyCut(state)) && SIMULATED, notes.length && notes.join(' '), `Standard anatomy model, typical ${bodyName(state.body)} proportions`, CREDIT].filter(Boolean);
}
