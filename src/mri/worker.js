// worker.js: fetches one region and unpacks it, away from the page's own thread.
import { unpack, unpackField } from './codec.js';

export async function fetchRegion(url, { n, spans, canal }) {
  const answer = await fetch(url); if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  const bytes = new Uint8Array(await answer.arrayBuffer()), part = (k) => bytes.subarray(spans[k][0], spans[k][0] + spans[k][1]), normal = unpack(part('normal'), n), other = spans.case ? unpack(part('case'), n, normal) : null; let fields = null;
  if (canal) { // the cord, the sac, and the sac of this case, side by side in one block
    const a = unpackField(part('cord'), canal.n), b = unpackField(part('sac'), canal.n), c = spans.sacCase ? unpackField(part('sacCase'), canal.n) : b; fields = new Uint8Array(a.length * 4); for (let i = 0; i < a.length; i++) { fields[i * 4] = a[i]; fields[i * 4 + 1] = b[i]; fields[i * 4 + 2] = c[i]; }
  }
  return { normal, other, fields };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) onmessage = async ({ data: { id, url, region } }) => {
  try { const got = await fetchRegion(url, region); postMessage({ id, ...got }, [got.normal.buffer, ...(got.other ? [got.other.buffer] : []), ...(got.fields ? [got.fields.buffer] : [])]); } catch (error) { postMessage({ id, error: String(error?.message ?? error) }); }
};
