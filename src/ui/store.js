// One place for everything the page is showing. The picture caption, the link and the 3D view are all worked out from this.
import { BODIES } from '../findings/ledger.js';

export const FIRST = {
  body: BODIES[0].id, // the body on the stage
  site: 'whole',      // 'whole' or a ledger site
  view: 'main',       // 'main', a ledger item, or an extra view a site offers
  camera: null,       // { position, target, up } when a link carries a hand-turned view
  amount: 1,          // 0 normal, 1 this case
  playing: false,
  cut: null,          // the id of a ready-made cut
  at: 0.5,            // how far along that cut, 0-1
  look: 'tissue',     // cut face: 'tissue' or 'mri'
  layers: {},         // layer id -> 0-1, only what was changed by hand in this view
  area: 'none',       // skin area on the hand
  route: null,        // the nerve being followed, as src/route lists it
  stop: null,         // the stop on that nerve nearest to the camera
  there: false,       // whether the view is at that stop, or somewhere between two
  move: null,         // the movement that is open, as src/move lists it
  angle: 0,           // how far it has gone, in its own unit
  words: 'plain',     // 'plain' or 'clinical'
  ground: 'dark',     // 'dark' or 'light'
  labels: true,
  panel: true,
  slices: false,      // the MRI-style slices under the 3D view
  sheet: null,        // 'layers', 'view', 'save', 'help', 'about' or 'part'
  part: null,         // the part that was clicked
  alone: false,       // whether that part is shown without all the others
  visit: 0,           // goes up each time a view is asked for, so the same view can be flown to again
  pieces: {},         // site id -> 'here', 'coming' or 'lost'
  arrived: 0          // goes up each time another piece of the model is in place, or is known to be missing
};

export function createStore(first) {
  const state = { ...first }, watchers = [];
  return {
    state,
    set(patch) {
      const changed = Object.keys(patch).filter(key => patch[key] !== state[key]);
      if (!changed.length) return;
      Object.assign(state, patch);
      for (const [keys, run] of watchers) if (keys.some(key => changed.includes(key))) run(state, changed);
    },
    watch(keys, run) { watchers.push([keys, run]); }
  };
}
