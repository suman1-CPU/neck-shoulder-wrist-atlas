// studio.js: reads the studio lighting file and prepares it three ways.
//
//  samples   equal-energy light directions, brightest areas chosen most often. The still picture uses one new
//            direction per sample, each with its own shadow map, which gives true soft shadows and sky shading.
//  keys      the two big soft boxes as single lights with a size, for the moving picture.
//  sky       everything else, as smooth ambient light (nine numbers a colour).
//  env       the whole studio at eight levels of blur, for reflections.
import * as THREE from 'three';
import { HEAD } from './glsl/common.js';
import { makeTarget, passMaterial, r2, clamp, smooth } from './util.js';

const W = 256, H = 128, LAYERS = 8, SIZE = 256;
const TAU = Math.PI * 2, CARD = 1.16;
const lumOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// studio.bin is "Studio Small 09" by Sergej Majboroda (Poly Haven, CC0) at the 512 x 256 the engine works with, in 85 KB:
// brightness in steps of a 32nd of a stop and two colour ratios, each as the difference to its left neighbour, then gzip.
async function unpack(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url} (${r.status})`); let b = new Uint8Array(await r.arrayBuffer()); if (b[0] === 0x1f && b[1] === 0x8b) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const width = 512, height = 256, n = width * height, data = new Float32Array(n * 4); if (b.length !== n * 4) throw new Error('unexpected length'); let first = 0;
  for (let y = 0; y < height; y++) { let q = 0, u = 0, v = 0; for (let x = 0; x < width; x++) { const i = y * width + x, z = b[i] | b[n + i] << 8, d = (z >>> 1) ^ -(z & 1); if (x) q += d; else q = first += d; q &= 65535; u = (u + b[2 * n + i]) & 255; v = (v + b[3 * n + i]) & 255; const l = 2 ** (q / 32 - 12), red = l * 2 ** ((u - 128) / 16), blue = l * 2 ** ((v - 128) / 16); data[i * 4] = red; data[i * 4 + 1] = Math.max(0, (l - 0.2126 * red - 0.0722 * blue) / 0.7152); data[i * 4 + 2] = blue; data[i * 4 + 3] = 1; } }
  return { data, width, height };
}

// A picture position in the lighting file to a direction. u = 0.5 is +Z, turning towards +X.
const dirOf = (u, v, o = new THREE.Vector3()) => { const a = (u - 0.5) * TAU, t = v * Math.PI, s = Math.sin(t); return o.set(Math.sin(a) * s, Math.cos(t), Math.cos(a) * s); };

const envFrag = HEAD + /* glsl */`
uniform sampler2D tSrc; uniform float uRough; uniform vec2 uSrc; in vec2 vUv; out vec4 o;
vec3 look(vec3 d, float lod){ return textureLod(tSrc, vec2(atan(d.x, d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI), lod).rgb; }
void main(){
  vec3 n = octDec(vUv * 2.0 - 1.0), t, b; basis(n, t, b);
  if (uRough < 0.01) { o = vec4(look(n, 0.5), 1.0); return; }
  float a = uRough * uRough, a2 = a * a; vec4 s = vec4(0.0); const int K = 256;
  float texel = 4.0 * PI / (uSrc.x * uSrc.y);
  for (int i = 0; i < K; i++) {
    vec2 e = vec2((float(i) + 0.5) / float(K), fract(float(i) * 0.61803398875 + 0.13));
    float c = sqrt((1.0 - e.x) / (1.0 + (a2 - 1.0) * e.x)), r = sqrt(max(0.0, 1.0 - c * c)), p = 2.0 * PI * e.y;
    vec3 h = t * (r * cos(p)) + b * (r * sin(p)) + n * c, l = 2.0 * dot(n, h) * h - n; float nl = dot(n, l);
    if (nl > 0.0) { float d = c * c * (a2 - 1.0) + 1.0, pdf = a2 / (PI * d * d) * 0.25; s += vec4(look(l, max(0.0, 0.5 * log2(1.0 / (float(K) * pdf * texel)) + 1.0)), 1.0) * nl; }
  }
  o = vec4(s.rgb / s.a, 1.0);
}`;

export class Studio {
  constructor(renderer, screen) {
    this.renderer = renderer; this.screen = screen;
    this.env = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, LAYERS, { depthBuffer: false });
    const t = this.env.texture; t.type = THREE.HalfFloatType; t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
    this.mat = passMaterial(envFrag, { tSrc: { value: null }, uRough: { value: 0 }, uSrc: { value: new THREE.Vector2(512, 256) } });
    this.sh = Array.from({ length: 9 }, () => new THREE.Vector3());
    this.keys = []; this.samples = []; this.layers = LAYERS;
  }

  // The file shows a studio with white walls and floor. Wet tissue would mirror them as a pale haze, so they
  // are turned down, as for specimen photography: a dark room and a few soft boxes. room: walls, floor: what
  // lies below, boxes: the lamps, cast: how much of the file's colour to keep (0 is pure white light).
  async load(url, { room = 0.42, floor = 0.45, boxes = 1.25, cast = 0.12 } = {}) {
    const hdr = /\.hdr(\?|$)/i.test(url) ? await new (await import('three/addons/RGBELoader.js')).RGBELoader().setDataType(THREE.FloatType).loadAsync(url) : null;
    const { data, width, height } = hdr?.image ?? await unpack(url); this.build(data, width, height, { room, floor, boxes, cast }); hdr?.dispose();
    return this;
  }

  // Used when the lighting file cannot be read: two soft boxes and a pale room, drawn from scratch.
  fallback() {
    const w = 512, h = 256, d = new Float32Array(w * h * 4), v = new THREE.Vector3(), a = dirOf(0.6, 0.38), b = dirOf(0.92, 0.4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { dirOf((x + 0.5) / w, (y + 0.5) / h, v); const k = 0.25 + 0.35 * smooth(-0.2, 0.8, v.y) + 38 * (smooth(0.955, 0.97, v.dot(a)) + 0.55 * smooth(0.955, 0.97, v.dot(b))), o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = k; d[o + 3] = 1; }
    this.build(d, w, h, { room: 1, floor: 1, boxes: 1, cast: 1 }); return this;
  }

  build(src, sw, sh, { room, floor, boxes, cast }) {
    // half-size copy for reflections, quarter-size for choosing lights
    const shrink = (S, a, b, w, h) => { const o = new Float32Array(w * h * 4), fx = a / w, fy = b / h; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let r = 0, g = 0, c = 0; for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) { const k = ((y * fy + j) * a + x * fx + i) * 4; r += S[k]; g += S[k + 1]; c += S[k + 2]; } const m = 1 / (fx * fy), q = (y * w + x) * 4; o[q] = r * m; o[q + 1] = g * m; o[q + 2] = c * m; o[q + 3] = 1; } return o; };
    const half = sw > 512 ? shrink(src, sw, sh, 512, 256) : src.slice(), hw = 512, hh = 256;
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      const k = (y * hw + x) * 4, up = Math.cos((y + 0.5) / hh * Math.PI); let m = floor + (1 - floor) * smooth(-0.45, 0.05, up);
      const l = lumOf(half[k], half[k + 1], half[k + 2]), lamp = smooth(2.5, 8, l); m *= room + (boxes - room) * lamp; if (l * m > 60) m = 60 / l; // tame the bare bulbs
      for (let c = 0; c < 3; c++) half[k + c] = (l + (half[k + c] - l) * cast) * m;
    }
    const q = shrink(half, hw, hh, W, H), weight = new Float32Array(W * H); let flux = 0; const mean = [0, 0, 0];
    for (let y = 0; y < H; y++) { const sa = Math.sin((y + 0.5) / H * Math.PI) * (Math.PI / H) * (TAU / W); for (let x = 0; x < W; x++) { const k = (y * W + x) * 4; weight[y * W + x] = lumOf(q[k], q[k + 1], q[k + 2]) * sa; flux += weight[y * W + x]; for (let c = 0; c < 3; c++) mean[c] += q[k + c] * sa; } }
    // neutral light: divide out the file's own slight colour cast, then set the level by a white card (see _card)
    const grey = (mean[0] + mean[1] + mean[2]) / 3, level = this._card(q, weight, flux), bal = mean.map(m => grey / m * level);
    for (const a of [half, q]) for (let i = 0; i < a.length; i += 4) { a[i] *= bal[0]; a[i + 1] *= bal[1]; a[i + 2] *= bal[2]; }
    for (let i = 0; i < weight.length; i++) weight[i] *= level; flux *= level;
    this.flux = flux;

    this._keys(q, weight); this._sky(q); this._table(weight, flux, q);
    // In reflections the soft boxes are narrower and fade towards their rims, so wet tissue shows glints instead of white sheets.
    const v = new THREE.Vector3(); for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      const k = (y * hw + x) * 4, l = lumOf(half[k], half[k + 1], half[k + 2]), lamp = smooth(2.0, 6.0, l / level); if (!(lamp > 0)) continue; dirOf((x + 0.5) / hw, (y + 0.5) / hh, v); let near = 0;
      for (const key of this.keys) near = Math.max(near, smooth(0.955, 0.998, v.dot(key.dir))); const m = 1 + lamp * (0.10 + 1.15 * near - 1); for (let c = 0; c < 3; c++) half[k + c] *= m;
    }
    const hf = new Uint16Array(half.length); for (let i = 0; i < half.length; i++) hf[i] = THREE.DataUtils.toHalfFloat(Math.min(half[i], 60000));
    this.src?.dispose();
    const t = this.src = new THREE.DataTexture(hf, hw, hh, THREE.RGBAFormat, THREE.HalfFloatType);
    t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
    this.mat.uniforms.tSrc.value = t; this.mat.uniforms.uSrc.value.set(hw, hh); this.fill();
  }

  // A light meter: how much brighter or darker the studio must be for a white card, held where it catches the
  // most light, to come out just above white. Every lighting file then gives the same exposure.
  _card(q, weight, flux) {
    this._table(weight, flux, q); const L = this.samples.slice(0, 384), n = L.length; let best = 0;
    for (let i = 0; i < 96; i++) { const d = L[i].dir; let e = 0; for (const s of L) e += Math.max(0, d.dot(s.dir)); best = Math.max(best, e / n); }
    return CARD / (best * flux / Math.PI);
  }

  fill() { for (let i = 0; i < LAYERS; i++) { this.mat.uniforms.uRough.value = i / (LAYERS - 1); this.screen.draw(this.mat, this.env, i); } this.renderer.setRenderTarget(null); }
  restore() { if (this.src) { this.src.needsUpdate = true; this.fill(); } }

  // Finds the two strongest soft boxes and takes their light out of the ambient part.
  _keys(q, weight) {
    const d = new THREE.Vector3(), left = weight.slice(); this.taken = new Float32Array(W * H); this.keys = [];
    for (let n = 0; n < 2; n++) {
      let best = -1, at = null;
      for (let y = 4; y < H - 4; y += 2) for (let x = 0; x < W; x += 2) { // strongest 12-degree patch
        let s = 0; const c = dirOf((x + 0.5) / W, (y + 0.5) / H).clone(), ry = 9, rx = Math.min(W / 2 - 1, Math.ceil(9 / Math.max(0.15, Math.sin((y + 0.5) / H * Math.PI))));
        for (let j = -ry; j <= ry; j += 3) for (let i = -rx; i <= rx; i += 3) { const Y = clamp(y + j, 0, H - 1), X = (x + i + W) % W; if (dirOf((X + 0.5) / W, (Y + 0.5) / H, d).dot(c) > 0.978) s += left[Y * W + X]; }
        if (s > best) { best = s; at = c; }
      }
      const sum = new THREE.Vector3(), col = new THREE.Vector3(); let e = 0, sa2 = 0;
      for (let y = 0; y < H; y++) { const sa = Math.sin((y + 0.5) / H * Math.PI) * (Math.PI / H) * (TAU / W); for (let x = 0; x < W; x++) { const i = y * W + x, k = i * 4; if (lumOf(q[k], q[k + 1], q[k + 2]) < 4 || this.taken[i]) continue; if (dirOf((x + 0.5) / W, (y + 0.5) / H, d).dot(at) < 0.92) continue; const w = left[i]; e += w; sum.addScaledVector(d, w); col.x += q[k] * sa; col.y += q[k + 1] * sa; col.z += q[k + 2] * sa; this.taken[i] = 1; left[i] = 0; } }
      if (!(e > 0)) break; sum.normalize();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (this.taken[i] === 1) sa2 += weight[i] * (1 - dirOf((x + 0.5) / W, (y + 0.5) / H, d).dot(sum)); }
      for (let i = 0; i < this.taken.length; i++) if (this.taken[i] === 1) this.taken[i] = 2;
      this.keys.push({ dir: sum.clone(), colour: col.multiplyScalar(1 / Math.PI), size: Math.sqrt(2 * 2 * sa2 / e) }); // size = angular radius of an even disc with the same spread
    }
  }

  _sky(q) {
    const d = new THREE.Vector3(), B = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274], A = [Math.PI, 2.094395, 2.094395, 2.094395, 0.785398, 0.785398, 0.785398, 0.785398, 0.785398];
    for (const s of this.sh) s.set(0, 0, 0);
    for (let y = 0; y < H; y++) { const sa = Math.sin((y + 0.5) / H * Math.PI) * (Math.PI / H) * (TAU / W); for (let x = 0; x < W; x++) {
      const i = y * W + x, k = i * 4; if (this.taken[i]) continue; dirOf((x + 0.5) / W, (y + 0.5) / H, d);
      const Y = [1, d.y, d.z, d.x, d.x * d.y, d.y * d.z, 3 * d.z * d.z - 1, d.x * d.z, d.x * d.x - d.y * d.y];
      for (let j = 0; j < 9; j++) { const w = Y[j] * B[j] * B[j] * A[j] * sa / Math.PI; this.sh[j].x += q[k] * w; this.sh[j].y += q[k + 1] * w; this.sh[j].z += q[k + 2] * w; }
    } }
  }

  // Inverse table for picking directions in proportion to brightness.
  _table(weight, flux, D) {
    const rows = new Float64Array(H + 1), cols = new Float64Array((W + 1) * H);
    for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) { s += weight[y * W + x]; cols[y * (W + 1) + x + 1] = s; } rows[y + 1] = rows[y] + s; }
    this.pickDir = (a, b) => {
      const find = (arr, o, n, t) => { let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[o + m] <= t) lo = m; else hi = m; } return lo; };
      const y = find(rows, 0, H, a * rows[H]), o = y * (W + 1), t = b * cols[o + W], x = find(cols, o, W, t);
      const fx = (t - cols[o + x]) / Math.max(1e-12, cols[o + x + 1] - cols[o + x]), fy = (a * rows[H] - rows[y]) / Math.max(1e-12, rows[y + 1] - rows[y]);
      const k = (y * W + x) * 4, l = lumOf(D[k], D[k + 1], D[k + 2]) || 1;
      return { dir: dirOf((x + fx) / W, (y + fy) / H, new THREE.Vector3()), colour: new THREE.Vector3(D[k] / l, D[k + 1] / l, D[k + 2] / l).multiplyScalar(flux / Math.PI) };
    };
    this.samples = Array.from({ length: 1024 }, (_, i) => this.pickDir(...r2(i)));
  }

  dispose() { this.env.dispose(); this.src?.dispose(); this.mat.dispose(); }
}
