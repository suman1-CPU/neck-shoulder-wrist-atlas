// noise.js: the generated textures every tissue is built from. Nothing is downloaded.
//
//  grad   128^3, repeats every 16 cells. xyz = slope of the noise, w = the noise. Storing the slope means
//         surface relief needs no extra lookups and averages correctly in the smaller mip levels.
//  cell   128^3, repeats every 16 cells. x = distance to the nearest cell centre, y = distance to the cell
//         wall, z = a random number per cell, w = a second smooth noise.
//  tone   96^3, four independent soft noises with 8, 12, 26 and 32 waves across it, for colour that drifts from place
//         to place. One lookup instead of four.
//  fib    1024x1024, one layer per kind of fibre (muscle, collagen, nerve). Fibres run along x.
//         r = height, g = slope across the fibres, b = seams between bundles, a = light and dark per bundle.
//         glsl/tissue.js lays these along the real fibre direction from many random starting points.
//  blue   64x64 blue noise, for dither that looks like fine film grain instead of clumps.
import * as THREE from 'three';
import { HEAD } from './glsl/common.js';
import { passMaterial } from './util.js';

const gradFrag = HEAD + /* glsl */`
uniform float uZ; in vec2 vUv; out vec4 o;
vec3 g(ivec3 c){ return normalize(hash3(c & 15) * 2.0 - 1.0 + 1e-4); }
void main(){
  vec3 x = vec3(vUv, uZ) * 16.0; ivec3 i = ivec3(floor(x)); vec3 w = fract(x);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0), du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  vec3 ga = g(i), gb = g(i + ivec3(1,0,0)), gc = g(i + ivec3(0,1,0)), gd = g(i + ivec3(1,1,0)), ge = g(i + ivec3(0,0,1)), gf = g(i + ivec3(1,0,1)), gg = g(i + ivec3(0,1,1)), gh = g(i + ivec3(1,1,1));
  float va = dot(ga, w), vb = dot(gb, w - vec3(1,0,0)), vc = dot(gc, w - vec3(0,1,0)), vd = dot(gd, w - vec3(1,1,0)), ve = dot(ge, w - vec3(0,0,1)), vf = dot(gf, w - vec3(1,0,1)), vg = dot(gg, w - vec3(0,1,1)), vh = dot(gh, w - vec3(1,1,1));
  float v = va + u.x*(vb-va) + u.y*(vc-va) + u.z*(ve-va) + u.x*u.y*(va-vb-vc+vd) + u.y*u.z*(va-vc-ve+vg) + u.z*u.x*(va-vb-ve+vf) + (-va+vb+vc-vd+ve-vf-vg+vh)*u.x*u.y*u.z;
  vec3 d = ga + u.x*(gb-ga) + u.y*(gc-ga) + u.z*(ge-ga) + u.x*u.y*(ga-gb-gc+gd) + u.y*u.z*(ga-gc-ge+gg) + u.z*u.x*(ga-gb-ge+gf) + (-ga+gb+gc-gd+ge-gf-gg+gh)*u.x*u.y*u.z
    + du * (vec3(vb,vc,ve) - va + u.yzx*vec3(va-vb-vc+vd, va-vc-ve+vg, va-vb-ve+vf) + u.zxy*vec3(va-vb-ve+vf, va-vb-vc+vd, va-vc-ve+vg) + u.yzx*u.zxy*(-va+vb+vc-vd+ve-vf-vg+vh));
  o = vec4(d * 0.2 + 0.5, v * 0.5 + 0.5);
}`;

const cellFrag = HEAD + /* glsl */`
uniform float uZ; in vec2 vUv; out vec4 o;
float vn(vec3 x){ ivec3 i = ivec3(floor(x)); vec3 f = fract(x); f = f*f*f*(f*(f*6.0-15.0)+10.0); float r = 0.0;
  for (int k = 0; k < 8; k++) { ivec3 c = ivec3(k & 1, (k >> 1) & 1, k >> 2); vec3 m = mix(1.0 - f, f, vec3(c)); r += hash3(((i + c) & 15) + 77).x * m.x * m.y * m.z; } return r; }
void main(){
  vec3 x = vec3(vUv, uZ) * 16.0; ivec3 i = ivec3(floor(x)); vec3 f = fract(x);
  float d1 = 9.0, d2 = 9.0, id = 0.0; vec3 m = vec3(0.0);
  for (int c = -1; c <= 1; c++) for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
    ivec3 k = ivec3(a, b, c); vec3 h = hash3(((i + k) & 15) + 31); vec3 q = vec3(k) + h - f; float d = dot(q, q);
    if (d < d1) { d2 = d1; d1 = d; id = hash3(((i + k) & 15) + 501).y; m = q; } else if (d < d2) d2 = d;
  }
  float wall = 9.0; // true distance to the nearest wall between two cells
  for (int c = -1; c <= 1; c++) for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
    ivec3 k = ivec3(a, b, c); vec3 q = vec3(k) + hash3(((i + k) & 15) + 31) - f, e = q - m; float l = dot(e, e);
    if (l > 1e-5) wall = min(wall, dot(0.5 * (m + q), e / sqrt(l)));
  }
  o = vec4(sqrt(d1) * 0.75, wall, id, vn(x + 3.7));
}`;

const toneFrag = HEAD + /* glsl */`
uniform float uZ; in vec2 vUv; out vec4 o;
float soft(vec3 x, int n, int salt){ ivec3 i = ivec3(floor(x)); vec3 f = fract(x), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
  for (int k = 0; k < 8; k++) { ivec3 c = ivec3(k & 1, (k >> 1) & 1, k >> 2); vec3 m = mix(1.0 - u, u, vec3(c)); r += dot(normalize(hash3((i + c) % n + salt) * 2.0 - 1.0 + 1e-4), f - vec3(c)) * m.x * m.y * m.z; } return r; }
void main(){ vec3 x = vec3(vUv, uZ); o = vec4(soft(x * 8.0, 8, 101), soft(x * 12.0, 12, 211), soft(x * 26.0, 26, 307), soft(x * 32.0, 32, 401)) * 0.5 + 0.5; }`;

// Bundles are long, staggered cells, so their ends taper and slot between their neighbours as real ones do.
const fibFrag = HEAD + /* glsl */`
uniform int uLayer; in vec2 vUv; out vec4 o;
vec3 rnd3(ivec2 c, ivec2 n, int salt){ return hash3(ivec3(((c % n) + n) % n, salt)); }
float smoothRow(vec2 x, ivec2 n, int salt){ ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(rnd3(i, n, salt).x, rnd3(i + ivec2(1, 0), n, salt).x, f.x), mix(rnd3(i + ivec2(0, 1), n, salt).x, rnd3(i + ivec2(1, 1), n, salt).x, f.x), f.y); }
vec2 spot(ivec2 c, ivec2 n, int salt){ vec3 h = rnd3(c, n, salt); return vec2(float(c.x) + 0.5 + (h.x - 0.5) * 0.75, float(c.y) + ((c.x & 1) == 0 ? 0.25 : 0.75) + (h.y - 0.5) * 0.55); }
// x: depth of the groove between bundles (deepest at the seam), y: thin line on the seam, z: random number per bundle
vec3 bundles(vec2 uv, ivec2 n, int salt, float k, float line, float faint){
  vec2 x = uv * vec2(n); ivec2 i = ivec2(floor(x)); float best = 1e9; vec2 m = vec2(0.0); ivec2 mc = i;
  for (int a = -1; a <= 1; a++) for (int b = -2; b <= 2; b++) { ivec2 c = i + ivec2(a, b); vec2 q = spot(c, n, salt) - x; float d = dot(q, q); if (d < best) { best = d; m = q; mc = c; } }
  float own = rnd3(mc, n, salt + 5).y, groove = 0.0, thin = 0.0;
  for (int a = -2; a <= 2; a++) for (int b = -2; b <= 2; b++) { ivec2 c = mc + ivec2(a, b); if (c == mc) continue; vec2 q = spot(c, n, salt) - x, e = q - m; float l = length(e), d = dot(0.5 * (m + q), e) / l / max(abs(e.y) / l, 0.35); float s = faint + (1.0 - faint) * smoothstep(0.1, 0.8, fract(own + rnd3(c, n, salt + 5).y));
    groove = max(groove, s * pow(1.0 - sat(d * 2.0), k)); thin = max(thin, s * exp(-sq(d / line))); }
  return vec3(groove, thin, rnd3(mc, n, salt + 3).x); }
// Unbroken cords that wander but never end.
vec3 cords(vec2 uv, int n, int salt, float k, float line, float faint){
  float x = uv.y * float(n); int i = int(floor(x)); float best = 1e9, m = 0.0; int mc = i; ivec2 w = ivec2(1, n);
  for (int b = -1; b <= 1; b++) { float q = float(i + b) + 0.5 + (rnd3(ivec2(0, i + b), w, salt).x - 0.5) * 0.7 - x; if (abs(q) < best) { best = abs(q); m = q; mc = i + b; } }
  float own = rnd3(ivec2(0, mc), w, salt + 5).y, groove = 0.0, thin = 0.0;
  for (int b = -1; b <= 1; b += 2) { float q = float(mc + b) + 0.5 + (rnd3(ivec2(0, mc + b), w, salt).x - 0.5) * 0.7 - x, d = abs(0.5 * (m + q)), s = faint + (1.0 - faint) * smoothstep(0.1, 0.8, fract(own + rnd3(ivec2(0, mc + b), w, salt + 5).y)); groove = max(groove, s * pow(1.0 - sat(d * 2.0), k)); thin = max(thin, s * exp(-sq(d / line))); }
  return vec3(groove, thin, rnd3(ivec2(0, mc), w, salt + 3).x); }
// Each returns height, seam, tone.
vec3 muscle(vec2 uv){
  uv.y += 0.014 * (smoothRow(uv * vec2(3.0, 2.0), ivec2(3, 2), 91) - 0.5) + 0.0050 * (smoothRow(uv * vec2(9.0, 8.0), ivec2(9, 8), 92) - 0.5);
  vec3 a = bundles(uv, ivec2(2, 11), 11, 2.0, 0.050, 0.12), b = bundles(uv, ivec2(4, 38), 21, 2.2, 0.11, 0.25); float c = smoothRow(uv * vec2(10.0, 170.0), ivec2(10, 170), 31), d = smoothRow(uv * vec2(26.0, 330.0), ivec2(26, 330), 32), k = smoothRow(uv * vec2(11.0, 30.0), ivec2(11, 30), 33);
  return vec3(1.0 - 0.55 * a.x - 0.31 * b.x - 0.09 * (1.0 - c) - 0.05 * (1.0 - d), a.y * (0.35 + 0.65 * k) + 0.45 * b.y * k, 0.5 + 0.34 * (a.z - 0.5) + 0.36 * (b.z - 0.5) + 0.26 * (c - 0.5) + 0.22 * (d - 0.5)); }
vec3 collagen(vec2 uv){
  uv.y += 0.020 * (smoothRow(uv * vec2(3.0, 2.0), ivec2(3, 2), 191) - 0.5) + 0.0075 * (smoothRow(uv * vec2(9.0, 7.0), ivec2(9, 7), 192) - 0.5);
  vec3 a = cords(uv, 15, 111, 1.8, 0.07, 0.10), b = bundles(uv, ivec2(2, 58), 121, 2.0, 0.12, 0.30); float c = smoothRow(uv * vec2(5.0, 190.0), ivec2(5, 190), 131), d = smoothRow(uv * vec2(12.0, 400.0), ivec2(12, 400), 132), k = smoothRow(uv * vec2(9.0, 24.0), ivec2(9, 24), 133);
  return vec3(1.0 - 0.42 * a.x - 0.34 * b.x - 0.15 * (1.0 - c) - 0.09 * (1.0 - d), a.y * (0.3 + 0.7 * k) + 0.5 * b.y * k, 0.5 + 0.20 * (a.z - 0.5) + 0.26 * (b.z - 0.5) + 0.42 * (c - 0.5) + 0.32 * (d - 0.5)); }
vec3 nerve(vec2 uv){
  uv.y += 0.030 * (smoothRow(uv * vec2(3.0, 3.0), ivec2(3, 3), 291) - 0.5) + 0.010 * (smoothRow(uv * vec2(8.0, 11.0), ivec2(8, 11), 292) - 0.5);
  vec3 a = cords(uv, 21, 211, 1.7, 0.10, 0.35), b = bundles(uv, ivec2(2, 74), 221, 2.0, 0.12, 0.15); float c = smoothRow(uv * vec2(7.0, 160.0), ivec2(7, 160), 231), k = smoothRow(uv * vec2(8.0, 20.0), ivec2(8, 20), 233);
  return vec3(1.0 - 0.66 * a.x - 0.24 * b.x - 0.10 * (1.0 - c), a.y * (0.35 + 0.65 * k) + 0.25 * b.y, 0.5 + 0.34 * (a.z - 0.5) + 0.26 * (b.z - 0.5) + 0.34 * (c - 0.5)); }
vec3 at(vec2 uv){ return uLayer == 0 ? muscle(uv) : uLayer == 1 ? collagen(uv) : nerve(uv); }
void main(){
  float e = 0.6 / 1024.0, up = at(vUv + vec2(0.0, e)).x, dn = at(vUv - vec2(0.0, e)).x; vec3 c = (at(vUv + vec2(0.0, e * 0.5)) + at(vUv - vec2(0.0, e * 0.5))) * 0.5;
  o = vec4(c.x, 0.5 + 0.5 * clamp((up - dn) / (2.0 * e) / 110.0, -1.0, 1.0), sat(c.y), sat(c.z)); // slope: per tile height, up to 110
}`;

// Void-and-cluster blue noise. Fixed seed, so every visit looks the same.
function blueNoise(n = 64) {
  const N2 = n * n, m = n - 1, sigma = 1.9, R = 7, k = [], e = new Float32Array(N2), on = new Uint8Array(N2), rank = new Uint16Array(N2);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) k.push([x, y, Math.exp(-(x * x + y * y) / (2 * sigma * sigma))]);
  const add = (i, s) => { const px = i & m, py = (i / n) | 0; for (const [x, y, w] of k) e[(((py + y) & m) * n) + ((px + x) & m)] += w * s; };
  const pick = (want, sign) => { let b = -1, v = Infinity; for (let i = 0; i < N2; i++) if (on[i] === want && e[i] * sign < v) { v = e[i] * sign; b = i; } return b; };
  let seed = 7; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let ones = 0; while (ones < N2 / 10) { const i = (rnd() * N2) | 0; if (!on[i]) { on[i] = 1; add(i, 1); ones++; } }
  for (let g = 0; g < 400; g++) { const c = pick(1, -1); on[c] = 0; add(c, -1); const v = pick(0, 1); on[v] = 1; add(v, 1); if (v === c) break; }
  const on0 = on.slice(), e0 = e.slice();
  for (let r = ones - 1; r >= 0; r--) { const c = pick(1, -1); on[c] = 0; add(c, -1); rank[c] = r; }
  on.set(on0); e.set(e0);
  for (let r = ones; r < N2; r++) { const v = pick(0, 1); on[v] = 1; add(v, 1); rank[v] = r; }
  const d = new Uint8Array(N2); for (let i = 0; i < N2; i++) d[i] = Math.floor(rank[i] / N2 * 256);
  const t = new THREE.DataTexture(d, n, n, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}

function volume(renderer, screen, frag, N = 128) {
  const rt = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false });
  const t = rt.texture; t.type = THREE.UnsignedByteType; t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
  const mat = passMaterial(frag, { uZ: { value: 0 } });
  const fill = () => {
    for (let z = 0; z < N; z++) { mat.uniforms.uZ.value = (z + 0.5) / N; screen.draw(mat, rt, z); }
    // three r170 only makes mip levels for flat targets, so ask the driver directly
    const gl = renderer.getContext(); renderer.setRenderTarget(null);
    renderer.state.bindTexture(gl.TEXTURE_3D, renderer.properties.get(t).__webglTexture);
    gl.generateMipmap(gl.TEXTURE_3D); renderer.state.unbindTexture();
  };
  fill();
  return { texture: t, fill, dispose() { rt.dispose(); mat.dispose(); } };
}

function sheets(renderer, screen, size, layers) {
  const rt = new THREE.WebGLArrayRenderTarget(size, size, layers, { depthBuffer: false });
  const t = rt.texture; t.type = THREE.UnsignedByteType; t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const mat = passMaterial(fibFrag, { uLayer: { value: 0 } });
  const fill = () => {
    for (let z = 0; z < layers; z++) { mat.uniforms.uLayer.value = z; screen.draw(mat, rt, z); }
    const gl = renderer.getContext(); renderer.setRenderTarget(null); renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, renderer.properties.get(t).__webglTexture); gl.generateMipmap(gl.TEXTURE_2D_ARRAY); renderer.state.unbindTexture();
  };
  fill();
  return { texture: t, fill, dispose() { rt.dispose(); mat.dispose(); } };
}

export class Noise {
  constructor(renderer, screen) {
    this.a = volume(renderer, screen, gradFrag); this.b = volume(renderer, screen, cellFrag); this.c = sheets(renderer, screen, 1024, 3); this.d = volume(renderer, screen, toneFrag, 96);
    this.grad = this.a.texture; this.cell = this.b.texture; this.tone = this.d.texture; this.fib = this.c.texture; this.blue = blueNoise();
  }
  restore() { this.a.fill(); this.b.fill(); this.c.fill(); this.d.fill(); this.blue.needsUpdate = true; }
  dispose() { this.a.dispose(); this.b.dispose(); this.c.dispose(); this.d.dispose(); this.blue.dispose(); }
}
