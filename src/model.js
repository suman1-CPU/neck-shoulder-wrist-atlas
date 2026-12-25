// model.js: loads a mesh pack (data/<body>/<name>.json + .bin) into three.js geometry. <body> is female or male.
//
//   const model = await loadModel('./data/female/', (f) => bar(f));      // the base anatomy
//   const neck  = await loadModel('./data/female/', undefined, 'neck');  // a site's own pack
//   model.parts.get('c6')  ->  { meta, geometry }
//
// meta: id, name, clinical, sys, side, region, source, closed, bbox, trust ...
// geometry: position, normal and, where the part has them, aCavity, aFibre, aTendon, aDelta, aDeltaNormal, aAffected, aMask.
// model.info holds everything else in the file (frame, landmarks, licence).
import * as THREE from 'three';

const un = (z) => (z >>> 1) ^ -(z & 1);
const get16 = (b, o, n, c, signed) => {
  const q = new Int32Array(n * c);
  for (let k = 0; k < c; k++) {
    let p = 0; const lo = o + 2 * k * n, hi = lo + n;
    for (let i = 0; i < n; i++) { p = (p + un(b[lo + i] | (b[hi + i] << 8))) & 65535; q[i * c + k] = signed ? (p << 16) >> 16 : p; }
  }
  return q;
};
const get8 = (b, o, n) => { const v = new Float32Array(n); let p = 0; for (let i = 0; i < n; i++) { p = (p + b[o + i]) & 255; v[i] = p / 255; } return v; };
const octDec = (q, n, top) => {
  const v = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    if (q[i * 2] > top) continue;
    let x = (q[i * 2] / top) * 2 - 1, y = (q[i * 2 + 1] / top) * 2 - 1; const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) { const a = (1 - Math.abs(y)) * (x < 0 ? -1 : 1), c = (1 - Math.abs(x)) * (y < 0 ? -1 : 1); x = a; y = c; }
    const l = 1 / Math.sqrt(x * x + y * y + z * z); v[i * 3] = x * l; v[i * 3 + 1] = y * l; v[i * 3 + 2] = z * l;
  }
  return v;
};
const getIndex = (b, o, m, w, n) => {
  const F = n < 65536 ? new Uint16Array(m) : new Uint32Array(m); let h = 0;
  for (let i = 0; i < m; i++) { let z = 0; for (let k = 0; k < w; k++) z |= b[o + k * m + i] << (8 * k); const v = h - un(z >>> 0); F[i] = v; if (v >= h) h = v + 1; }
  return F;
};

function build(b, e) {
  const g = new THREE.BufferGeometry(), s = e.streams, n = e.vertices, set = (k, a, c) => g.setAttribute(k, new THREE.BufferAttribute(a, c));
  g.setIndex(new THREE.BufferAttribute(getIndex(b, s.index.o, e.triangles * 3, s.index.w, n), 1));
  const q = get16(b, s.position.o, n, 3, false), P = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) P[i] = s.position.min[i % 3] + q[i] * s.position.step[i % 3];
  set('position', P, 3);
  if (s.normal) set('normal', octDec(get16(b, s.normal.o, n, 2, false), n, s.normal.top), 3); else g.computeVertexNormals();
  if (s.aCavity) set('aCavity', get8(b, s.aCavity.o, n), 1);
  if (s.aFibre) set('aFibre', octDec(get16(b, s.aFibre.o, n, 2, false), n, s.aFibre.top), 3);
  if (s.aTendon) set('aTendon', get8(b, s.aTendon.o, n), 1);
  for (const k of ['aDelta', 'aDeltaNormal']) if (s[k]) set(k, Float32Array.from(get16(b, s[k].o, n, 3, true), (x) => x * s[k].step), 3);
  if (s.aAffected) set('aAffected', get8(b, s.aAffected.o, n), 1);
  if (s.aMask) set('aMask', get8(b, s.aMask.o, n), 1);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(...e.bbox[0]), new THREE.Vector3(...e.bbox[1]));
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  g.name = e.id;
  return g;
}

async function get(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`could not load ${url} (${r.status})`); return r;
}

export async function loadModel(baseUrl, onProgress, name = 'model') {
  if (!baseUrl) throw new Error("loadModel needs the folder of one body, for example './data/female/'");
  const at = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/', tell = (f) => onProgress?.(f, name);
  const head = await (await get(at + name + '.json')).json();
  if (head.format !== 'anatomy-pack' || head.version !== 1) throw new Error(`${name}.json is not a version 1 mesh pack`);
  // the size in the address keeps an old cached .bin from being read with a new .json
  const res = await get(`${at}${head.bin}?v=${head.bytes}`), chunks = []; let got = 0;
  if (res.body?.getReader) {
    const rd = res.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; tell(Math.min(0.9, 0.9 * got / head.bytes)); }
  } else { const a = new Uint8Array(await res.arrayBuffer()); chunks.push(a); }
  let blob = new Blob(chunks), b;
  const magic = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  // some servers unpack .bin on the way, so look at the bytes instead of trusting the header
  if (magic[0] === 0x1f && magic[1] === 0x8b) b = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  else b = new Uint8Array(await blob.arrayBuffer());
  if (b.length !== head.rawBytes) throw new Error(`${name}.bin is incomplete`);
  const parts = new Map(); let t = performance.now();
  for (let i = 0; i < head.parts.length; i++) {
    const { streams, ...meta } = head.parts[i];
    parts.set(meta.id, { meta, geometry: build(b, head.parts[i]) });
    if (performance.now() - t > 30) { tell(0.9 + 0.1 * (i + 1) / head.parts.length); await new Promise((r) => setTimeout(r)); t = performance.now(); } // let the page breathe
  }
  tell(1);
  const { parts: _, ...info } = head;
  return { parts, info };
}
