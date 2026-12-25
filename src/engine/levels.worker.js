// levels.worker.js: makes the lighter triangle lists beside the page, so that loading never holds it up.
import { makeLevels, ready } from './levels.js';
onmessage = async ({ data }) => { await ready; const levels = makeLevels(data); postMessage({ key: data.key, levels }, levels.map(l => l.F.buffer)); };
