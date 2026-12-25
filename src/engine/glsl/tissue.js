// tissue.js: what each tissue looks like. The colour pass runs once per visible pixel and writes:
//   0  colour (square root), small-scale occlusion       1  surface normal, wet-film normal
//   2  roughness, wetness, film roughness, tissue code   3  fibre direction, stretch of the highlight, spare
import { HEAD, PART } from './common.js';

// moves: the page has handed over a movement, so the tissue may be turned. vert: the shared vertex stage.
export const surfaceVert = (vert, moves) => vert + /* glsl */`
${moves ? 'out mat3 vTurn;' : ''} out vec3 vRest; out vec3 vPos; out vec3 vNrm; out vec3 vRestN; out vec4 vFib; out vec3 vMisc; flat out int vPid;
void main(){
  vec3 p = place(); vPos = p; vRest = position; vPid = gPid; ${moves ? 'vTurn = turned(gPid, gAt);' : ''}
  vRestN = octDec(aNrm); vNrm = vRestN + aDelN.xyz * 2.0 * gState.y;
  vFib = aFib; vMisc = vec3(aMisc.x, aMisc.y * gState.y, aDelN.w); // cavity, affected, how strongly a mark of the finding colours this point: see markOf in parts.js
}`;

// Procedural building blocks. Every octave fades out by itself once it is finer than a pixel, because the
// lookup level is chosen from the size of a pixel on the tissue. That is what stops stripes and shimmer.
export const DETAIL = /* glsl */`
uniform highp sampler3D uGrad, uCell, uTone; uniform float uLod; uniform float uBehind; uniform float uRich; // uRich 0: a slower machine is turning the model, so what can hardly be seen then is left out
float gPx; // size of a pixel on the surface, cm
float lodAt(float f){ return log2(max(gPx * f * 8.0, 1e-5)) + uLod; }
vec4 ng(vec3 p, float f){ vec4 t = textureLod(uGrad, p * f * 0.0625, lodAt(f)); return vec4((t.xyz - 0.5) * 5.0 * f, (t.w - 0.5) * 2.0); }
// Four independent soft noises in one lookup: 8, 12, 26 and 32 waves in span cm.
vec4 drift(vec3 p, float span){ return textureLod(uTone, p / span, log2(max(gPx * 96.0 / span, 1e-5)) + uLod) * 2.0 - 1.0; }
vec4 cell(vec3 p, float f){ return textureLod(uCell, p * f * 0.0625, lodAt(f)) * vec4(1.3333, 1.0, 1.0, 1.0); }
float seen(float f){ return smoothstep(0.75, 0.3, gPx * f); } // 1 while features of this frequency are visible
vec3 bump(vec3 n, vec3 slope){ return normalize(n - (slope - n * dot(slope, n))); }
`;

// Fibres. The pattern sheets are laid along the local fibre direction from random anchor points nearby, so
// lines follow the tissue wherever it turns and never repeat. Where a curved surface would stretch the
// pattern of one anchor, another anchor takes over.
const FIBRE = /* glsl */`
uniform highp sampler2DArray uFib;
struct Frame { vec3 f, b, fx, fy, bx, by; }; vec3 gDx, gDy, gN;
Frame frameOf(vec3 f){ Frame r; r.f = f; r.b = normalize(cross(gN, f)); r.fx = dFdx(r.f); r.fy = dFdy(r.f); r.bx = dFdx(r.b); r.by = dFdy(r.b); return r; }
// layer: 0 muscle, 1 collagen, 2 nerve. tile: size of one sheet along and across, cm. size: spacing of the anchors, cm.
// returns height 0-1, slope across (per cm of relief), seams, light and dark
vec4 fibre(int layer, vec3 p, Frame r, vec2 tile, float size){
  const vec3 OFF[4] = vec3[4](vec3(0.0, 0.0, 0.0), vec3(0.37, 0.61, 0.23), vec3(0.71, 0.29, 0.53), vec3(0.17, 0.83, 0.79));
  vec2 ix = vec2(dot(r.f, gDx), dot(r.b, gDx)), iy = vec2(dot(r.f, gDy), dot(r.b, gDy)); float base = dot(ix, ix) + dot(iy, iy) + 1e-10, top = 1e-30, ws = 0.0, w2 = 0.0, sh = exp2(uLod); vec4 sum = vec4(0.0); vec3 at[4]; vec2 ex[4], ey[4]; float w[4];
  for (int k = 0; k < 4; k++) {
    vec3 g = p / size + OFF[k], d = g - floor(g) - 0.5, e = 1.0 - 4.0 * d * d; d *= size; at[k] = d;
    ex[k] = vec2(dot(r.fx, d), dot(r.bx, d)); ey[k] = vec2(dot(r.fy, d), dot(r.by, d)); w[k] = e.x * e.y * e.z / (1.0 + 5.0 * (dot(ex[k], ex[k]) + dot(ey[k], ey[k])) / base); top = max(top, w[k]);
  }
  for (int k = 0; k < 4; k++) { // measured against the best of the four, so that one is always left, however sharply the part bends
    float a = w[k] / top; a = a * a * a; if (a < 1e-3) continue; vec3 h = hash3(ivec3(floor(p / size + OFF[k])) + k * 37 + layer * 101); vec2 uv = vec2(dot(r.f, at[k]), dot(r.b, at[k])) / tile + h.xy;
    sum += a * textureGrad(uFib, vec3(uv, float(layer)), (ix + ex[k]) / tile * sh, (iy + ey[k]) / tile * sh); ws += a; w2 += a * a;
  }
  float turning = sqrt((dot(r.fx, r.fx) + dot(r.fy, r.fy)) / base), quiet = 1.0 / (1.0 + sq(turning * 1.5) * sq(turning * 1.5)); // radians per cm
  const vec4 MID = vec4(0.72, 0.5, 0.0, 0.5); vec4 v = ws > 0.0 ? (sum / ws - MID) * min(ws / sqrt(w2), 1.6) * (0.25 + 0.75 * quiet) + MID : MID; return vec4(v.x, (v.y - 0.5) * 220.0 / tile.y, max(v.z, 0.0), v.w);
}
`;

const SURF = /* glsl */`
struct Surf { vec3 albedo; vec3 n; vec3 film; vec3 t; float rough, wet, filmRough, stretch, occ, dense; }; // dense: 0 normal, 1 lets hardly any light through
int gId; vec3 gHalf; // which part this is, and its half length, width and thickness
`;

// ---------------------------------------------------------------- the tissues

const BONE = /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  bool rich = uRich > 0.5; vec3 n = s.n; vec4 wide = drift(p + 9.0, 26.0), mid = ng(p + 5.0, 1.15), a = ng(p, 2.7); float big = wide.x, blot = big + 0.55 * mid.w + 0.20 * a.w;
  vec3 col = mix(vec3(0.559, 0.376, 0.274), vec3(0.745, 0.622, 0.515), sat(0.58 + blot * 0.85));
  col = mix(col, vec3(0.640, 0.455, 0.265), sat(mid.w * 1.2 - 0.02) * 0.50);              // yellow, slightly greasy patches
  col = mix(col, vec3(0.600, 0.375, 0.285), sat(-big * 1.4 + 0.35 * a.w - 0.08) * 0.42); // faint blood blush
  col = mix(col, vec3(0.790, 0.745, 0.655), smoothstep(0.10, 0.55, big - 0.4 * mid.w) * 0.35); // chalky where it was scraped clean
  if (rich) col = mix(col, col * vec3(0.80, 0.70, 0.57), sat(drift(p + 7.0, 5.6).z * 1.5 - 0.25 + mid.w * 0.5) * 0.45); // small stains
  float hollow = sat(cav * 1.35 + mid.w * 0.3 * cav); col = mix(col, vec3(0.290, 0.170, 0.095), hollow * 0.86); // stain settles in the hollows
  // The shaft of a long bone is dense and smooth, with a faint grain along it. Towards the joints, and all over short and flat bones, the shell is thin and porous, with a few small holes where vessels go in.
  vec4 L = partData(gId, 2); vec3 o = p - partData(gId, 5).xyz; float at = dot(o, L.xyz), shaft = smoothstep(1.4, 3.0, L.w) * (1.0 - smoothstep(0.30, 0.55, gHalf.y / max(L.w, 0.1))) * (1.0 - smoothstep(0.45, 0.85, abs(at) / max(L.w, 0.1)));
  float along = mix(0.45, 0.955, shaft), v1 = seen(20.0) * uRich, v2 = seen(16.0) * uRich, holes = 0.0; vec3 q = o - L.xyz * at * along + a.xyz * 0.004; // the pattern is drawn out along the bone
  vec4 g = rich ? ng(q + 1.7, 7.5) : vec4(0.0), h = v2 > 0.0 ? ng(q + 4.1, 21.0) : vec4(0.0); g.xyz -= L.xyz * dot(g.xyz, L.xyz) * along; h.xyz -= L.xyz * dot(h.xyz, L.xyz) * along;
  float crowd = mix(sat(0.44 + 0.30 * big + 0.45 * mid.w + 0.5 * a.w + 0.8 * cav), 0.45, shaft), fine = seen(46.0) * uRich, pores = smoothstep(0.0, 0.30, -h.w - 0.45 * g.w - 0.52 + 0.46 * crowd) * v2;
  if (fine > 0.0) { vec4 e = ng(q + 6.3, 44.0); h += vec4(e.xyz - L.xyz * dot(e.xyz, L.xyz) * along, e.w) * 0.45 * fine; pores = max(pores * mix(1.0, 0.50 - 0.50 * e.w, fine), smoothstep(0.0, 0.26, -e.w - 0.30 * g.w - 0.48 + 0.42 * crowd) * 0.90 * fine); } // close up: a second, finer set
  if (v1 > 0.0) { vec4 c = cell(o - L.xyz * at * mix(0.35, 0.70, shaft) + a.xyz * 0.006 + h.xyz * 0.0006, 4.6); float k = fract(c.z * 7.31), r = 0.09 + 0.13 * fract(k * 13.0); holes = step(1.0 - 0.30 * crowd * crowd * (1.0 - 0.9 * shaft) - 0.20 * cav, k) * (1.0 - smoothstep(r * 0.4, r + gPx * 4.6, c.x)) * v1; }
  col *= 1.0 + 0.16 * a.w + mix(0.20, 0.30, shaft) * g.w + 0.10 * h.w; col = mix(col, vec3(0.300, 0.165, 0.095), sat(pores) * mix(0.52, 0.40, shaft)); col = mix(col, vec3(0.165, 0.075, 0.045), holes * 0.75);
  s.n = bump(n, mid.xyz * 0.011 + a.xyz * 0.0110 + g.xyz * 0.0062 + h.xyz * 0.0020); s.film = bump(n, mid.xyz * 0.011 + a.xyz * 0.0080 + g.xyz * 0.0030);
  s.albedo = col; s.t = L.xyz; s.stretch = 0.12;
  s.rough = 0.60 + 0.08 * mid.w + 0.10 * cav; s.wet = 0.20 * smoothstep(-0.10, 0.60, big + 0.8 * mid.w) * (1.0 - 0.5 * cav); s.filmRough = 0.34 + 0.10 * a.w; // clean bone is dull: damp in places, never glazed
  s.occ = (1.0 - max(pores * 0.35, holes * 0.8)) * (1.0 - cav * 0.35);
  if (aff > 0.0) { vec4 r = ng(p + 6.0, 5.0), r2 = ng(p + 9.0, 13.0); s.n = bump(s.n, (r.xyz * 0.020 + r2.xyz * 0.006) * aff); s.albedo = mix(s.albedo, s.albedo * vec3(0.92, 0.88, 0.82), aff * 0.7); s.rough += 0.12 * aff; s.wet *= 1.0 - 0.6 * aff; } // worn, a little chalky
}`;

const CARTILAGE = /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // milky grey with a slight yellow cast, cooler where it thins
  vec4 a = ng(p + 5.0, 0.55), b = ng(p + 4.0, 2.1), v = uRich > 0.5 ? ng(p + 2.0, 6.5) : vec4(0.0);
  s.albedo = mix(vec3(0.533, 0.455, 0.393), vec3(0.727, 0.672, 0.617), sat(0.5 + a.w * 1.1));
  s.albedo = mix(s.albedo, vec3(0.640, 0.545, 0.395), sat(b.w * 0.8 + a.w * 0.5) * 0.45);
  s.n = bump(s.n, a.xyz * 0.016 + b.xyz * 0.0045 + v.xyz * 0.0010); s.film = bump(s.film, a.xyz * 0.015 + b.xyz * 0.0035 + v.xyz * 0.0004);
  s.rough = 0.36 + 0.06 * b.w; s.wet = 0.70 + 0.28 * smoothstep(-0.3, 0.3, a.w); s.filmRough = 0.13 + 0.09 * sat(0.5 + b.w); s.occ = 1.0 - cav * 0.3;
  if (aff > 0.0) { vec4 r = ng(p, 8.0); s.albedo = mix(s.albedo, mix(vec3(0.446, 0.384, 0.331), vec3(0.662, 0.615, 0.564), sat(0.5 + a.w)), aff * 0.8); s.n = bump(s.n, r.xyz * 0.012 * aff); s.rough += 0.2 * aff; s.wet *= 1.0 - 0.45 * aff; }
}`;

const DISC = /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // the outside shows one layer of bundles slanting 28 degrees, with the next layer's opposite slant faintly through it
  vec3 ax = partData(gId, 4).xyz, c = partData(gId, 5).xyz, r = p - c; r -= ax * dot(r, ax); vec3 round_ = normalize(cross(ax, normalize(r + 1e-4)));
  vec4 m = ng(p, 1.1), k = ng(p + 3.0, 3.4); float big = drift(p + 8.0, 14.5).x; Frame fr = frameOf(round_), f2 = fr; fr.f = normalize(round_ + ax * 0.53); fr.b = normalize(cross(gN, fr.f)); f2.f = normalize(round_ - ax * 0.53); f2.b = normalize(cross(gN, f2.f));
  vec4 g = fibre(1, p, fr, vec2(6.5, 1.1), 1.4), g2 = uRich > 0.5 ? fibre(1, p + 6.0, f2, vec2(6.5, 1.1), 1.4) : g; float deep = 0.30 * smoothstep(-0.1, 0.5, big + 0.4 * k.w) * uRich;
  s.albedo = mix(vec3(0.505, 0.430, 0.366), vec3(0.728, 0.685, 0.626), sat(0.12 + g.w * (1.0 - deep) + g2.w * deep + 0.55 * m.w + 0.25 * big));
  s.n = bump(s.n, fr.b * g.y * 0.0040 * (1.0 - deep) + f2.b * g2.y * 0.0030 * deep + m.xyz * 0.010 + k.xyz * 0.002); s.film = bump(s.film, fr.b * g.y * 0.0011 + m.xyz * 0.010);
  s.t = fr.f; s.stretch = 0.5; s.rough = 0.40; s.wet = 0.60 + 0.35 * sat(0.5 + m.w); s.filmRough = 0.17 + 0.08 * sat(0.5 + k.w); s.occ = 1.0 - cav * 0.25;
  if (aff > 0.0) { s.albedo *= mix(vec3(1.0), vec3(0.93, 0.915, 0.89), aff); s.wet *= 1.0 - 0.45 * aff; s.rough += 0.10 * aff; } // the colour of the other discs, only duller
}`;

// Collagen: tight parallel fibres with a silky, stretched highlight. Affected (aff): the same fibres, denser, duller and
// blurred, between the colours wDark and wPale. Never redder: red would say inflamed, which no report does.
const COLLAGEN = /* glsl */`
void collagen(inout Surf s, vec3 p, Frame fr, float cav, float aff, float seed, vec3 dark, vec3 pale, vec3 wDark, vec3 wPale, float coarse){
  vec4 g = fibre(1, p + seed, fr, vec2(6.4, 1.28) * coarse, 1.9 * coarse), m = ng(p + 4.0, 0.9), k = uRich > 0.5 ? ng(p + 1.0, 2.6) : vec4(0.0); float worn = aff, crisp = 1.0 - 0.6 * worn;
  vec3 col = mix(dark, pale, sat(0.52 + (g.w - 0.5) * 1.15 * crisp + m.w * 0.28)); col = mix(col, dark * vec3(0.66, 0.52, 0.42), sat(g.z * 0.75) * crisp);
  col = mix(col, vec3(0.60, 0.40, 0.31), sat(-m.w * 0.9 - 0.06) * 0.30 * (1.0 - worn));      // a little blood in the wrap
  s.n = bump(s.n, fr.b * g.y * 0.0062 * coarse * crisp + m.xyz * 0.008 + k.xyz * 0.0016); s.film = bump(s.film, fr.b * g.y * 0.0026 * coarse * crisp + m.xyz * 0.007 + k.xyz * 0.0012);
  s.albedo = col; s.t = fr.f; s.stretch = 0.80 * (1.0 - 0.6 * worn); s.rough = 0.35 + 0.10 * sat(0.7 - g.x) + 0.20 * worn;
  s.wet = 0.42 + 0.50 * sat(0.5 + m.w * 1.3); s.filmRough = 0.17 + 0.10 * sat(0.5 - k.w); s.occ = (0.72 + 0.28 * smoothstep(0.2, 0.8, g.x)) * (1.0 - cav * 0.3);
  if (worn > 0.0) { vec4 q = ng(p + 8.0, 1.7); s.dense = worn;
    s.albedo = mix(s.albedo, mix(wDark, wPale, sat(0.5 + 0.60 * q.w + 0.45 * (g.w - 0.5) + 0.20 * m.w)), worn * sat(0.92 + 0.35 * q.w)); s.n = bump(s.n, q.xyz * 0.012 * worn); s.film = bump(s.film, q.xyz * 0.010 * worn);
    s.wet = mix(s.wet, 0.30 + 0.30 * sat(0.5 + m.w), worn); s.filmRough = mix(s.filmRough, 0.20 + 0.10 * sat(0.5 - k.w), worn);
  }
}`;

const TENDON = COLLAGEN + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){ collagen(s, p, frameOf(f), cav, aff, seed, vec3(0.613, 0.459, 0.333), vec3(0.840, 0.752, 0.641), vec3(0.367, 0.293, 0.229), vec3(0.599, 0.543, 0.467), 1.0); }`;
const LIGAMENT = COLLAGEN + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){ collagen(s, p, frameOf(f), cav, aff, seed, vec3(0.539, 0.383, 0.261), vec3(0.771, 0.666, 0.544), vec3(0.366, 0.279, 0.207), vec3(0.613, 0.540, 0.452), 1.15); s.stretch *= 0.8; }`;
const RETINACULUM = COLLAGEN + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){ collagen(s, p, frameOf(f), cav, 0.0, seed, vec3(0.629, 0.476, 0.345), vec3(0.838, 0.753, 0.641), vec3(0.0), vec3(0.0), 0.9); s.wet = max(s.wet, 0.6); }`;

const MUSCLE = COLLAGEN + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  Surf base = s; vec3 n = s.n; Frame fr = frameOf(f); float k = mix(0.60, 1.15, smoothstep(0.5, 5.0, gHalf.y));   // coarser bundles in bigger muscles
  bool rich = uRich > 0.5; vec4 wide = drift(p + 40.0, 26.0), m = ng(p + 3.3, 0.85), g = fibre(0, p, fr, vec2(12.8, 2.56) * k, 2.7 * k); float far = wide.x;
  if (rich && gPx < 0.006) { vec4 h = fibre(0, p + 5.0, fr, vec2(4.0, 0.66) * k, 1.3 * k); float v = smoothstep(0.006, 0.002, gPx); g.w += (h.w - 0.5) * 0.45 * v; g.y += h.y * 0.10 * v; }
  float sheath = sat(0.42 + 1.1 * m.w), groove = 1.0 - smoothstep(0.15, 0.80, g.x), deepHollow = smoothstep(0.10, 0.65, cav);
  // colour: deep red belly, each bundle its own shade, thin sheaths between them
  vec3 deep = vec3(0.146, 0.026, 0.019), mid = vec3(0.242, 0.050, 0.035), pale = vec3(0.450, 0.262, 0.195);
  float tone = 0.46 + 1.20 * (g.w - 0.5) + 0.50 * far + 0.22 * m.w; vec3 col = mix(deep, mid, sat(tone)); col = mix(col, vec3(0.330, 0.104, 0.074), sat(tone - 0.85) * 0.8);
  col = mix(col, pale, sat(g.z * (0.16 + 0.55 * sheath))); col *= (1.0 - 0.10 * groove) * (1.0 - 0.38 * deepHollow);
  // fat: thin streaks in the seams, gathered in the deep grooves between muscles and almost absent elsewhere
  float fatty = smoothstep(0.35, 0.80, g.z + 0.30 * groove) * (0.90 * deepHollow * smoothstep(-0.25, 0.25, wide.w) + 0.22 * smoothstep(0.30, 0.55, -wide.y)); col = mix(col, vec3(0.660, 0.455, 0.225), sat(fatty) * 0.75);
  // fascia: a thin cloudy film that dulls the red in patches and fills the grooves
  float fascia = smoothstep(0.0, 0.7, m.w + 0.8 * far); col = mix(col, vec3(0.325, 0.150, 0.112), fascia * 0.22);
  float rel = 0.024 * k * (1.0 - 0.45 * fascia);
  s.n = bump(n, fr.b * g.y * rel + m.xyz * 0.012); s.film = bump(n, fr.b * g.y * rel * 0.26 + m.xyz * 0.011 + (rich ? ng(p + 12.0, 3.0).xyz * 0.0060 + ng(p + 6.0, 6.5).xyz * 0.0020 : vec3(0.0)));
  { // hazy fascia left on in sheets, its strands running across the fibres
    vec3 d = normalize(f + cross(gN, f) * 0.45), q = p - d * dot(p, d) * 0.94; float sheet = smoothstep(-0.10, 0.50, wide.y + 0.5 * wide.z); vec4 st = drift(q + 3.0, 1.6); col = mix(col, vec3(0.555, 0.420, 0.350), sheet * (0.07 + 0.20 * smoothstep(-0.05, 0.60, st.x + 0.6 * st.y)));
  }
  s.albedo = col; s.t = f; s.stretch = 0.45; s.rough = 0.54 + 0.08 * groove - 0.06 * fascia;
  s.wet = sat(0.30 + 0.62 * smoothstep(-0.30, 0.45, m.w + 0.6 * far) + 0.4 * deepHollow); s.filmRough = 0.115 + 0.080 * sat(0.5 - m.w); s.occ = (1.0 - 0.42 * groove) * (1.0 - 0.40 * cav);
  // the tendon enters the muscle as fingers: each bundle ends at its own place, with strands running on between them
  if (tendon > 0.01) {
    vec4 st = rich ? fibre(1, p + 2.0, fr, vec2(9.0, 1.7) * k, 2.4 * k) : g; float e = 1.0 - sq(tendon * 2.0 - 1.0), j = (g.w - 0.5) * 1.5 + (0.62 - g.x) * 0.8 + g.z * 0.45 + (st.w - 0.5) * 1.6, x = tendon - 0.52 + j * 0.62 * e;
    float t = smoothstep(-0.34, 0.46, x); // each strand thins out and lets the red show through before it ends
    if (t > 0.003) { Surf c = base; collagen(c, p, fr, cav, aff, seed, vec3(0.613, 0.459, 0.333), vec3(0.840, 0.752, 0.641), vec3(0.367, 0.293, 0.229), vec3(0.599, 0.543, 0.467), 1.0);
      vec3 thin = mix(s.albedo, vec3(0.560, 0.330, 0.250), 0.75); s.albedo = t < 0.5 ? mix(s.albedo, thin, t * 2.0) : mix(thin, c.albedo, t * 2.0 - 1.0); s.n = normalize(mix(s.n, c.n, t)); s.film = normalize(mix(s.film, c.film, t)); s.rough = mix(s.rough, c.rough, t); s.wet = mix(s.wet, c.wet, t); s.filmRough = mix(s.filmRough, c.filmRough, t); s.stretch = mix(s.stretch, c.stretch, t); s.occ = mix(s.occ, c.occ, t); }
  }
}`;

// Thin sheets with a net of small vessels.
const MEMBRANE = /* glsl */`
// Small vessels run mostly along a part (gLong), wander, branch at a slant and fade in and out. Each is a line at a whole number of
// x, a measure that grows steadily across the surface. That measure must not turn with the surface: on a round part it could then
// stand still over a wide area, and a thin line would fill all of it with red, which reads as a lesion. So it is taken along the
// part's own axes, on whichever side of an imagined box the surface faces, and the width is divided by its true steepness.
// Where it hardly rises there is no line at all. gWide: how thick the large ones are.
vec3 gLong = vec3(0.0, 1.0, 0.0); float gWide = 1.0;
float rising(float x){ float u = dFdx(x), v = dFdy(x), a = dot(gDx, gDx), b = dot(gDx, gDy), c = dot(gDy, gDy); return sqrt(max(c * u * u - 2.0 * b * u * v + a * v * v, 0.0) / max(a * c - b * b, 1e-24)); } // how much x changes in one cm along the surface
float strand(vec3 p, vec3 along, vec3 across, float perCm, float width, float s, float from, bool large){
  vec4 wander = drift(p - along * dot(p, along) * 0.45 + s, 7.3); float x = dot(p, across) * perCm + 0.45 * (wander.x + 0.55 * wander.z + 0.22 * wander.w), k = floor(x + 0.5); vec2 h = fract(sin(vec2(k * 12.9898 + s * 7.0, k * 78.233 + s)) * vec2(43758.5453, 9631.1));
  float rise = rising(x), d = abs(x - k) / max(rise, perCm * 0.3); if (h.x < 0.30) return 0.0;
  float w = width * (0.45 + 0.9 * h.y), there = smoothstep(from, from + 0.35, ng(p - along * dot(p, along) * (large ? 0.7 : 0.2) + k * 3.7 + s, large ? 0.7 : 1.7).w) * smoothstep(0.30, 0.60, rise / perCm); return (1.0 - smoothstep(w * 0.5, w + gPx, d)) * there; }
// The side of the box that the surface faces, and how clearly it does.
mat3 gBox; vec3 sides(){ gBox = mat3(gLong, partData(gId, 3).xyz, partData(gId, 4).xyz); vec3 n = abs(gN * gBox); return smoothstep(-0.10, 0.10, n - max(n.yzx, n.zxy)); }
float netOn(vec3 p, int side, float near, float close, float dense, float wide){
  vec3 N = gBox[side], f = side == 0 ? gBox[1] : gLong, c = cross(N, f), a = normalize(c + f * 0.45), b = normalize(f * 0.6 - c); p += float(side) * 1.7;
  float v = strand(p, f, c, 1.7, 0.0095 * wide * gWide, 1.0, -0.34, true); if (near > 0.0) v += 0.70 * near * strand(p, a, normalize(cross(N, a)), 2.3, 0.0065 * wide * mix(1.0, gWide, 0.5), 5.0, 0.02 - 0.15 * dense, false);
  if (close > 0.0) v += 0.55 * close * strand(p, b, normalize(cross(N, b)), 4.2, 0.0040 * wide, 9.0, 0.02 - 0.15 * dense, false); return sat(v); }
float vesselNet(vec3 p, float dense, float wide){ float near = seen(4.0) * uRich, close = seen(9.0) * uRich, v = 0.0; vec3 w = sides(); for (int i = 0; i < 3; i++) if (w[i] > 0.0) v += w[i] * netOn(p, i, near, close, dense, wide); return sat(v); }`;
const CAPSULE = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  vec4 a = drift(p + 3.0, 11.4).xyzx, m = ng(p, 1.5), h = uRich > 0.5 ? ng(p + 5.0, 8.0) : vec4(0.0); Frame fr = frameOf(f); vec4 g = fibre(1, p, fr, vec2(6.4, 1.6), 1.8); float v = vesselNet(p, 0.0, 1.0) * (1.0 - 0.5 * aff); if (aff > 0.0) g = mix(g, fibre(1, p + 3.0, fr, vec2(8.0, 2.6), 2.8), aff); // affected: denser, duller, coarser fibres, half the vessels
  s.albedo = mix(vec3(0.572, 0.336, 0.249), vec3(0.739, 0.599, 0.504), sat(0.42 + a.w * 1.0 + (g.w - 0.5) * 0.9));
  s.albedo = mix(s.albedo, mix(vec3(0.392, 0.304, 0.226), vec3(0.628, 0.548, 0.448), sat(0.5 + a.w * 0.8 + m.w * 0.3 + (g.w - 0.5) * 0.8)), aff); s.albedo = mix(s.albedo, vec3(0.38, 0.040, 0.030), v * 0.42);
  s.n = bump(s.n, m.xyz * (0.015 + 0.010 * aff) + fr.b * g.y * (0.0045 + 0.0040 * aff) + h.xyz * 0.0008); s.film = bump(s.film, m.xyz * (0.014 + 0.009 * aff) + fr.b * g.y * (0.0016 + 0.0016 * aff));
  s.t = f; s.stretch = 0.25; s.rough = mix(0.38 + 0.06 * a.w, 0.54, aff); s.wet = mix(0.85, 0.30 + 0.30 * sat(0.5 + m.w), aff); s.filmRough = 0.12 + 0.09 * sat(0.5 + a.w) + 0.10 * aff; s.dense = aff; s.occ = 1.0 - 0.3 * cav;
}`;
const BURSA = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  vec4 a = drift(p + 2.0, 8.9).xyzx, m = ng(p, 1.9), h = uRich > 0.5 ? ng(p + 5.0, 8.0) : vec4(0.0); float v = vesselNet(p, 0.0, 0.8);
  s.albedo = mix(vec3(0.577, 0.334, 0.252), vec3(0.746, 0.596, 0.508), sat(0.5 + a.w)); s.albedo = mix(s.albedo, vec3(0.42, 0.055, 0.045), v * 0.42);
  s.n = bump(s.n, m.xyz * 0.018 + h.xyz * 0.0010); s.film = bump(s.film, m.xyz * 0.017); s.rough = 0.30; s.wet = 1.0; s.filmRough = 0.08 + 0.05 * sat(0.5 + a.w); s.occ = 1.0 - 0.3 * cav;
}`;
const DURA = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  vec4 a = drift(p, 10.0).xyzx, m = ng(p, 1.3); Frame fr = frameOf(f); vec4 g = fibre(1, p, fr, vec2(6.4, 1.6), 1.4); float v = vesselNet(p + 1.0, 0.0, 0.8);
  s.albedo = mix(vec3(0.628, 0.469, 0.419), vec3(0.823, 0.752, 0.698), sat(0.5 + a.w * 0.8 + (g.w - 0.5) * 0.9)); s.albedo = mix(s.albedo, vec3(0.43, 0.09, 0.08), v * 0.40);
  s.n = bump(s.n, fr.b * g.y * 0.0035 + m.xyz * 0.009); s.film = bump(s.film, m.xyz * 0.009 + fr.b * g.y * 0.0010); s.t = f; s.stretch = 0.35; s.rough = 0.40; s.wet = 0.75; s.filmRough = 0.15 + 0.06 * a.w; s.occ = 1.0 - 0.3 * cav;
}`;

const ALONG = /* glsl */`
// A thin line where a noise of the given fineness passes through zero, with its known slope, and only while the line follows f.
float alongLine(vec4 r, vec3 f, float fine, float w){ vec3 g = r.xyz - gN * dot(r.xyz, gN); float k = length(g) + 1e-5, usual = fine; return (1.0 - smoothstep(w * 0.45, w + gPx * 0.8, abs(r.w) / max(k, usual * 0.3))) * smoothstep(0.35, 0.70, k / usual) * smoothstep(0.55, 0.85, abs(dot(g, normalize(cross(gN, f)))) / k); }
`;
const NERVE = MEMBRANE + ALONG + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  Frame fr = frameOf(f); vec4 g = fibre(2, p + seed, fr, vec2(8.0, 1.15), 1.2), m = ng(p, 1.2), w = ng(p + 5.0, 1.6);
  vec3 col = mix(vec3(0.680, 0.410, 0.207), vec3(0.898, 0.690, 0.436), sat(0.52 + (g.w - 0.5) * 1.3 + m.w * 0.40)); col = mix(col, vec3(0.590, 0.385, 0.225), sat(g.z) * 0.46); col = mix(col, vec3(0.835, 0.730, 0.580), smoothstep(0.0, 0.5, w.w) * 0.22); // glassy outer sheath
  float bands = seen(9.0) * sin((dot(p - partData(gId, 5).xyz, fr.f) + 0.25 * dot(p, fr.b)) * 42.0 + m.w * 5.0 + g.w * 3.0); col *= 1.0 + 0.035 * bands; // fine light and dark bands across a slack nerve
  // Tiny vessels on the sheath. They run along the nerve only: a line that turns across it fades away, so it can never close into a
  // ring, and where a nerve bends nothing is squeezed into a tangle. Kept faint: red spots on a nerve would read as an injury.
  if (uRich > 0.5) { float v = 0.62 * alongLine(ng(p + seed + 2.0, 1.5), f, 1.5, 0.0050) * smoothstep(-0.25, 0.25, m.w); if (seen(6.0) > 0.0) v += 0.36 * seen(6.0) * alongLine(ng(p + seed + 9.0, 3.4), f, 3.4, 0.0032); col = mix(col, vec3(0.470, 0.110, 0.080), sat(v) * 0.75); }
  s.n = bump(s.n, fr.b * g.y * 0.0060 + m.xyz * 0.007); s.film = bump(s.film, fr.b * g.y * 0.0030 + m.xyz * 0.007);
  s.albedo = col; s.t = f; s.stretch = 0.45; s.rough = 0.36; s.wet = 0.72 + 0.28 * sat(0.5 + m.w); s.filmRough = 0.095 + 0.07 * sat(0.5 - m.w); s.occ = (0.76 + 0.24 * smoothstep(0.15, 0.7, g.x)) * (1.0 - 0.3 * cav);
}`;
const CORD = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  Frame fr = frameOf(f); vec4 g = fibre(2, p, fr, vec2(14.0, 3.6), 2.0), m = ng(p, 1.6); float v = vesselNet(p, 0.3, 0.9);
  s.albedo = mix(vec3(0.668, 0.463, 0.355), vec3(0.831, 0.701, 0.590), sat(0.5 + (g.w - 0.5) + m.w * 0.5)); s.albedo = mix(s.albedo, vec3(0.625, 0.485, 0.405), sat(tendon)); s.albedo = mix(s.albedo, vec3(0.42, 0.06, 0.045), v * 0.62 * (1.0 - sat(tendon))); // tendon 1: grey matter
  s.n = bump(s.n, fr.b * g.y * 0.0040 + m.xyz * 0.006); s.film = bump(s.film, fr.b * g.y * 0.0016 + m.xyz * 0.006); s.t = f; s.stretch = 0.2; s.rough = 0.36; s.wet = 0.9; s.filmRough = 0.10 + 0.05 * sat(0.5 + m.w); s.occ = 1.0 - 0.3 * cav;
}`;

const ARTERY = MEMBRANE + ALONG + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // muscular wall, faint rings, and a loose pale outer coat of strands with tiny vessels of its own
  Frame along = frameOf(f), fr = frameOf(normalize(cross(f, gN))); vec4 g = fibre(1, p, fr, vec2(3.2, 2.2), 0.9), h = fibre(0, p + 2.0, along, vec2(5.0, 0.9), 1.1), m = ng(p, 1.2), w = ng(p + 4.0, 3.6); float k = drift(p + 2.0, 17.8).x, v = uRich > 0.5 ? alongLine(ng(p + 2.0, 1.1), f, 1.1, 0.016) * smoothstep(-0.10, 0.45, k) : 0.0; // soft, wide, and only along the vessel: fine dark lines across it look like cracks
  s.albedo = mix(vec3(0.470, 0.058, 0.052), vec3(0.730, 0.230, 0.192), sat(0.46 + m.w * 0.65 + k * 0.4 + (g.w - 0.5) * 0.6)); float coat = sat(0.30 + k * 0.9 + m.w * 0.5) * (0.35 + 0.65 * smoothstep(0.42, 0.74, h.w)); s.albedo = mix(s.albedo, vec3(0.755, 0.400, 0.335), coat * 0.36); s.albedo = mix(s.albedo, vec3(0.400, 0.034, 0.032), v * 0.34);
  s.n = bump(s.n, fr.b * g.y * 0.0016 + along.b * h.y * 0.0042 + m.xyz * 0.010 + w.xyz * 0.0030); s.film = bump(s.film, along.b * h.y * 0.0020 + m.xyz * 0.010 + w.xyz * 0.0030); s.t = f; s.stretch = 0.25; s.rough = 0.44 + 0.08 * coat; s.wet = 0.38 + 0.60 * smoothstep(-0.35, 0.35, m.w + 0.5 * w.w); s.filmRough = 0.13 + 0.10 * sat(0.5 - m.w); s.occ = (0.82 + 0.18 * smoothstep(0.2, 0.8, h.x)) * (1.0 - 0.3 * cav);
}`;
const VEIN = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // thin wall over dark blood: slate blue where the wall is thicker, plum where the blood lies close under it, softly dented. Much darker and bluer than the violet that marks a finding
  Frame fr = frameOf(f); vec4 g = fibre(2, p, fr, vec2(9.0, 3.2), 2.2), m = ng(p, 0.9), k = ng(p + 3.0, 2.8); float v = vesselNet(p + 1.0, 0.1, 0.5);
  s.albedo = mix(vec3(0.092, 0.064, 0.104), vec3(0.266, 0.264, 0.346), sat(0.45 + m.w * 0.7 + k.w * 0.25)); s.albedo = mix(s.albedo, vec3(0.172, 0.052, 0.080), sat(-m.w * 0.9 + k.w * 0.5 + 0.20) * 0.66); s.albedo = mix(s.albedo, vec3(0.330, 0.325, 0.385), sat(g.w * 1.5 - 0.80) * 0.16); s.albedo = mix(s.albedo, vec3(0.22, 0.030, 0.045), v * 0.35);
  s.n = bump(s.n, m.xyz * 0.026 + k.xyz * 0.0070 + fr.b * g.y * 0.0022); s.film = bump(s.film, m.xyz * 0.025 + k.xyz * 0.0062 + fr.b * g.y * 0.0012); s.t = f; s.stretch = 0.15; s.rough = 0.40; s.wet = 0.55 + 0.45 * smoothstep(-0.35, 0.30, k.w + 0.4 * m.w); s.filmRough = 0.11 + 0.08 * sat(0.5 + k.w); s.occ = 1.0 - 0.3 * cav;
}`;

const FAT = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // lobules of two sizes in a thin net of pale sheaths
  vec3 q = p + ng(p, 1.6).xyz * 0.010; vec4 c = cell(q, 2.7), d = cell(q + 3.0, 7.0); float e = 0.045, h = 0.018, w1 = smoothstep(0.0, 0.16, c.y), w2 = smoothstep(0.0, 0.18, d.y);
  vec3 g = (vec3(cell(q + vec3(e, 0, 0), 2.7).x, cell(q + vec3(0, e, 0), 2.7).x, cell(q + vec3(0, 0, e), 2.7).x) - c.x) / e, g2 = seen(12.0) * uRich > 0.0 ? (vec3(cell(q + 3.0 + vec3(h, 0, 0), 7.0).x, cell(q + 3.0 + vec3(0, h, 0), 7.0).x, cell(q + 3.0 + vec3(0, 0, h), 7.0).x) - d.x) / h : vec3(0.0);
  vec4 soft = drift(p, 13.3); float a = soft.x + 0.5 * soft.y, v = vesselNet(p + 1.0, 0.0, 0.7);
  s.albedo = mix(vec3(0.638, 0.365, 0.146), vec3(0.842, 0.635, 0.371), sat(0.5 + 0.35 * (c.z - 0.5) + 0.3 * (d.z - 0.5) + a * 0.5)); s.albedo = mix(vec3(0.64, 0.39, 0.19), s.albedo, w1 * 0.65 + 0.35); s.albedo *= 0.90 + 0.10 * w2; s.albedo = mix(s.albedo, vec3(0.46, 0.08, 0.045), v * 0.45);
  s.n = bump(s.n, -(g * -0.085 + g2 * -0.022)); s.film = bump(s.film, g * 0.070 + g2 * 0.010); s.rough = 0.40; s.wet = 0.80; s.filmRough = 0.15 + 0.08 * sat(0.5 + a); s.occ = (0.60 + 0.40 * w1) * (0.85 + 0.15 * w2) * (1.0 - 0.3 * cav);
}`;

const SKIN = /* glsl */`
// The ridges of a fingerprint: bands along f. Anchors nearby each carry the same wave with a phase of their own. Adding them as
// arrows keeps all bands equally strong and lets them fork and end, as real ridges do. Returns height -1 to 1 and slope across per cm.
vec2 ridges(vec3 p, vec3 b, float apart){
  const vec3 OFF[4] = vec3[4](vec3(0.0, 0.0, 0.0), vec3(0.37, 0.61, 0.23), vec3(0.71, 0.29, 0.53), vec3(0.17, 0.83, 0.79)); const float SIZE = 0.40; vec2 sum = vec2(1e-6, 0.0);
  for (int k = 0; k < 4; k++) { vec3 g = p / SIZE + OFF[k], c = floor(g), d = g - c - 0.5, e = 1.0 - 4.0 * d * d; float w = e.x * e.y * e.z; if (w < 0.01) continue; float a = 6.2832 * (dot(b, d) * SIZE / apart + hash3(ivec3(c) + k * 37 + 911).x); sum += w * w * vec2(cos(a), sin(a)); }
  sum = normalize(sum); return vec2(sum.x, -sum.y * 6.2832 / apart);
}
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // tendon is a tone here: 0 plain skin, 0.5 reddest (palm, fingertips, knuckles), 0.7 nail, 0.85 its half-moon, 1 its free edge. cav: creases
  float nail = smoothstep(0.57, 0.65, tendon), red = min(tendon * 2.0, 1.0) * (1.0 - nail), pad = smoothstep(0.35, 0.8, length(vFib.xyz)) * (1.0 - nail);
  vec4 s1 = drift(p, 22.8), s2 = drift(p + 4.0, 6.3); float a = s1.x + 0.5 * s1.y, b = s2.y + 0.5 * s2.z; vec4 c = cell(p + ng(p, 6.0).xyz * 0.0007, 11.0), m = ng(p, 3.0); float crease = 1.0 - smoothstep(0.0, 0.16, c.y), vc = seen(13.0) * uRich * (1.0 - 0.85 * pad) * (1.0 - nail), vd = seen(28.0) * uRich * (1.0 - pad) * (1.0 - nail), vr = pad * seen(30.0) * uRich, e = 0.011, fine = 0.0;
  vec3 g = vec3(0.0); if (vc > 0.0) g = (vec3(cell(p + vec3(e, 0, 0), 11.0).y, cell(p + vec3(0, e, 0), 11.0).y, cell(p + vec3(0, 0, e), 11.0).y) - c.y) / e; if (vd > 0.0) fine = 1.0 - smoothstep(0.0, 0.2, cell(p + 2.0, 26.0).y);
  s.albedo = mix(vec3(0.540, 0.305, 0.212), vec3(0.640, 0.405, 0.295), sat(0.5 + a * 0.8)); s.albedo = mix(s.albedo, vec3(0.605, 0.265, 0.195), sat(b * 0.7) * 0.40); s.albedo *= 1.0 - crease * 0.07 * vc - fine * 0.05 * vd;
  s.n = bump(s.n, -g * 0.0035 * crease * vc + m.xyz * 0.0016); s.rough = 0.52 - 0.06 * a; s.wet = 0.30; s.filmRough = 0.36 + 0.08 * b; s.occ = 1.0 - 0.3 * cav;
  s.albedo *= mix(vec3(1.0), vec3(0.975, 0.805, 0.835), red) * mix(vec3(1.0), vec3(0.87, 0.73, 0.71), cav);
  if (vr > 0.0) { vec3 across = normalize(cross(gN, f)); vec2 r = ridges(p, across, 0.045); s.n = bump(s.n, across * r.y * 0.0013 * vr); s.albedo *= 1.0 + (0.045 * r.x - 0.02) * vr; }
  s.film = s.n;
  if (nail > 0.0) { // a smooth translucent plate over pink, pale over its root and ivory where it stands free
    float moon = smoothstep(0.74, 0.83, tendon), edge = smoothstep(0.90, 0.98, tendon); vec3 plate = mix(mix(vec3(0.605, 0.352, 0.283), vec3(0.655, 0.490, 0.405), moon * 0.85), vec3(0.690, 0.600, 0.470), edge) * (0.98 + 0.05 * a);
    s.albedo = mix(s.albedo, plate, nail); s.rough = mix(s.rough, 0.30, nail); s.wet = mix(s.wet, 0.62, nail); s.filmRough = mix(s.filmRough, 0.17 + 0.05 * edge, nail);
  }
}`;

const GLAND = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // brownish red: soft lobules seen through a thin smooth capsule, with fine vessels on it
  vec4 a = drift(p + 6.0, 9.0), m = ng(p + 2.0, 1.3), k = ng(p + 5.0, 3.0), c = cell(p + m.xyz * 0.020 + k.xyz * 0.006, 5.2), h = uRich > 0.5 ? ng(p + 7.0, 8.0) : vec4(0.0); float seam = (1.0 - smoothstep(0.0, 0.34, c.y)) * seen(5.2), v = vesselNet(p + 1.0, 0.9, 0.85);
  s.albedo = mix(vec3(0.225, 0.056, 0.036), vec3(0.400, 0.137, 0.088), sat(0.50 + a.x * 0.60 + (c.z - 0.5) * 0.20 + m.w * 0.42 + k.w * 0.30)); s.albedo = mix(s.albedo, vec3(0.500, 0.265, 0.195), seam * 0.10 + 0.22 * sat(0.35 + a.y + 0.6 * m.w)); s.albedo = mix(s.albedo, vec3(0.165, 0.020, 0.026), v * 0.55);
  s.n = bump(s.n, m.xyz * 0.018 + k.xyz * 0.0070 + h.xyz * 0.0008); s.film = bump(s.film, m.xyz * 0.016 + k.xyz * 0.0060); s.rough = 0.42; s.wet = 0.88; s.filmRough = 0.11 + 0.07 * sat(0.5 + a.z); s.occ = (1.0 - 0.10 * seam) * (1.0 - 0.3 * cav);
}`;
const MUCOSA = MEMBRANE + /* glsl */`
void tissue(inout Surf s, vec3 p, vec3 f, float tendon, float cav, float aff, float seed){
  // pale pink, thin and moist: soft folds along the tube and fine vessels just under the surface. Never red: that would say inflamed
  vec4 a = drift(p + 8.0, 9.5), m = ng(p + 1.0, 1.7), h = uRich > 0.5 ? ng(p + 5.0, 7.0) : vec4(0.0); Frame fr = frameOf(f); vec4 g = fibre(2, p, fr, vec2(10.0, 3.0), 2.2); float v = vesselNet(p + 3.0, 0.8, 0.75);
  s.albedo = mix(vec3(0.620, 0.365, 0.305), vec3(0.775, 0.560, 0.492), sat(0.55 + a.x * 0.70 + m.w * 0.25 + (g.w - 0.5) * 0.35)); s.albedo = mix(s.albedo, vec3(0.480, 0.095, 0.080), v * 0.34);
  s.n = bump(s.n, m.xyz * 0.011 + fr.b * g.y * 0.0040 + h.xyz * 0.0008); s.film = bump(s.film, m.xyz * 0.011 + fr.b * g.y * 0.0022); s.t = f; s.stretch = 0.15; s.rough = 0.34; s.wet = 1.0; s.filmRough = 0.075 + 0.055 * sat(0.5 + a.y); s.occ = 1.0 - 0.3 * cav;
}`;

const BODY = { bone: BONE, cartilage: CARTILAGE, disc: DISC, muscle: MUSCLE, tendon: TENDON, ligament: LIGAMENT, capsule: CAPSULE, retinaculum: RETINACULUM, bursa: BURSA, nerve: NERVE, cord: CORD, dura: DURA, artery: ARTERY, vein: VEIN, fat: FAT, skin: SKIN, gland: GLAND, mucosa: MUCOSA };

export const OUT = /* glsl */`
layout(location = 0) out vec4 g0; layout(location = 1) out vec4 g1; layout(location = 2) out vec4 g2; layout(location = 3) out vec4 g3;
void writeSurf(Surf s, int code){
  g0 = vec4(sqrt(sat(s.albedo)), sat(s.occ)); g1 = vec4(octEnc(s.n), octEnc(s.film));
  g2 = vec4(clamp(s.rough, 0.05, 1.0), sat(s.wet), clamp(s.filmRough, 0.05, 1.0), float(code) / 255.0);
  g3 = vec4(octEnc(normalize(s.t)) * 0.5 + 0.5, sat(s.stretch), sat(s.dense));
}`;
// A chosen colour soaks into the tissue: it keeps the tissue's own light and dark, like a histology stain.
export const STAIN = /* glsl */`
// Below zero the strength counts only where the finding pushes the surface out: see PartStore.tint.
vec4 tintHere(vec4 tint, float share, float amount){ return tint.w >= 0.0 ? tint : vec4(tint.rgb, -tint.w * share * smoothstep(0.0, 0.2, amount)); }
vec4 dyeUnder(float packed){ int n = int(packed); return vec4(ivec4(n >> 18, n >> 12, n >> 6, n) & 63) / 63.0; } // a colour for the whole part, under a mark that colours only what has moved: see setDye
vec3 stain(vec3 albedo, vec4 tint){ if (tint.w <= 0.0) return albedo; float l = lum(albedo); return mix(albedo, tint.rgb * (0.30 + 1.05 * l), tint.w); }
`;

// Nothing fresh is one even colour. Everywhere some patches are a little yellower; in muscle and in the shafts of long
// bones blood has soaked in along the grain. Never on vertebrae, rib ends or joints, where it could be read as a finding.
const YELLOW = { bone: 1.04, cartilage: 0.26, disc: 0.52, muscle: 1.04, tendon: 0.83, ligament: 0.83, capsule: 0.42, retinaculum: 0.73, bursa: 0.42, nerve: 0.94, dura: 0.42, artery: 0.36, vein: 0.12, fat: 0.52, gland: 0.40, mucosa: 0.30 };
const SOAKED = { bone: ['1.30', 'smoothstep(4.5, 7.0, long_.w) * (1.0 - smoothstep(0.55, 0.80, abs(dot(vRest - partData(vPid, 5).xyz, long_.xyz)) / max(long_.w, 0.1)))'], muscle: ['1.04', '1.0'] };
const patches = t => !YELLOW[t] ? '' : /* glsl */`
  { vec3 q = vRest - f * dot(vRest, f) * 0.72; float sound = 1.0 - sat(vMisc.y); vec4 d = drift(q + 17.0, 10.0); s.albedo *= pow(vec3(0.99, 0.95, 0.76), vec3(max(d.x + 0.5 * d.z, -0.20) * sound * ${YELLOW[t].toFixed(2)}));${SOAKED[t] ? /* glsl */`
    float much = ${SOAKED[t][0]} * sound * ${SOAKED[t][1]}; if (much > 0.0) { float b = d.y + 0.55 * d.w; if (uRich > 0.5) { vec4 e = drift(q + 5.0, 1.25); b += 0.40 * e.x + 0.25 * e.z; } s.albedo *= pow(vec3(0.90, 0.66, 0.60), vec3((max(0.30 * b, -0.10) + 0.42 * smoothstep(0.14, 0.50, b)) * much)); }` : ''}
  }`;

export const surfaceFrag = (tissue, code, moves) => HEAD + PART + DETAIL + FIBRE + SURF + OUT + STAIN + /* glsl */`
${moves ? 'in mat3 vTurn;' : ''} in vec3 vRest; in vec3 vPos; in vec3 vNrm; in vec3 vRestN; in vec4 vFib; in vec3 vMisc; flat in int vPid;
` + BODY[tissue] + /* glsl */`
void main(){
  gId = vPid; vec3 dx = dFdx(vPos), dy = dFdy(vPos); gPx = max(1e-5, sqrt(length(dx) * length(dy))); gDx = dFdx(vRest); gDy = dFdy(vRest);
  vec4 long_ = partData(vPid, 2); gHalf = vec3(long_.w, partData(vPid, 3).w, partData(vPid, 4).w);
  vec3 n = normalize(vNrm + 1e-6); gN = normalize(vRestN + 1e-6); if (!gl_FrontFacing) { n = -n; gN = -gN; }
  float seed = partData(vPid, 0).z; vec3 f = vFib.xyz; if (dot(f, f) < 0.09) f = long_.xyz;
  f -= gN * dot(f, gN) * 0.9; f = normalize(f + 1e-5);
  Surf s; s.albedo = vec3(0.5); s.n = s.film = n; s.t = f; s.rough = 0.5; s.wet = 0.0; s.filmRough = 0.3; s.stretch = 0.0; s.occ = 1.0; s.dense = 0.0;
  ${BODY[tissue].startsWith(MEMBRANE) ? `gLong = long_.xyz; ${tissue === 'cord' ? 'gWide = 0.9; ' : ''}` : ''}tissue(s, vRest, f, vFib.w, vMisc.x, vMisc.y, seed);${patches(tissue)}
  if (uBehind > 0.0) s.albedo = vec3(lum(s.albedo)); s.albedo = stain(s.albedo, dyeUnder(partData(vPid, 7).x)); s.albedo = stain(s.albedo, tintHere(partData(vPid, 1), vMisc.z, partData(vPid, 0).y));${moves ? /* glsl */`
  if (partData(vPid, 7).z > 0.0) { // the pattern was worked out at rest: turn it with the tissue
    mat3 c = mat3(cross(vTurn[1], vTurn[2]), cross(vTurn[2], vTurn[0]), cross(vTurn[0], vTurn[1])); s.n = normalize(c * s.n); s.film = normalize(c * s.film); s.t = normalize(vTurn * s.t);
  }` : ''}
  writeSurf(s, ${code});
}`;
export { SURF, FIBRE, MEMBRANE };
