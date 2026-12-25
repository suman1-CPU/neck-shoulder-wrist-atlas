// light.js: contact shading, lighting, light spreading inside tissue, and building up the picture.
import { HEAD, DEPTH } from './common.js';
import { STAIN } from './tissue.js';
import { TISSUES } from '../parts.js';
import { USE } from '../spread.js';

// How far light travels inside each tissue before it comes out again (cm, red green blue),
// and how much light passes right through thin pieces of it.
const SPREAD = {
  bone: [0.052, 0.036, 0.025, 0.06], cartilage: [0.20, 0.21, 0.22, 0.55], disc: [0.13, 0.105, 0.08, 0.30], muscle: [0.135, 0.036, 0.026, 0.30],
  tendon: [0.10, 0.080, 0.060, 0.35], ligament: [0.10, 0.075, 0.055, 0.35], capsule: [0.13, 0.065, 0.050, 0.80], retinaculum: [0.10, 0.080, 0.065, 0.60], bursa: [0.16, 0.085, 0.065, 0.90],
  nerve: [0.12, 0.090, 0.060, 0.40], cord: [0.13, 0.095, 0.070, 0.35], dura: [0.12, 0.085, 0.070, 0.70], artery: [0.10, 0.038, 0.030, 0.40], vein: [0.075, 0.034, 0.045, 0.35],
  fat: [0.24, 0.16, 0.070, 0.60], skin: [0.20, 0.080, 0.050, 0.45], gland: [0.11, 0.040, 0.028, 0.28], mucosa: [0.16, 0.075, 0.060, 0.70]
};
export const SPREAD_TABLE = /* glsl */`
const vec4 SPREAD[${TISSUES.length}] = vec4[${TISSUES.length}](${TISSUES.map(t => `vec4(${SPREAD[t].map(x => x.toFixed(4)).join(', ')})`).join(', ')});
vec4 spreadOf(int code){ return code < 64 ? SPREAD[code & 31] : vec4(0.0); }
`;
export const UNLIT = 64, CUT = 32; // tissue code for cut faces painted in scan greys; added to the tissue code on lit cut faces
// Undoes the tone curve for neutral greys, so a grey level asked for is the grey level on screen.
const UNTONE = /* glsl */`uniform float uGreyIn[33]; float untone(float g){ g = clamp(g, 0.0, 1.0) * 32.0; int i = min(int(g), 31); return mix(uGreyIn[i], uGreyIn[i + 1], g - float(i)); }`;

export const RAND = /* glsl */`
uniform sampler2D uBlue; uniform float uRnd[16];
// A fresh, evenly spread random number per pixel, per sample and per use k, see spread.js.
float rnd(int k){ return fract(texelFetch(uBlue, (ivec2(gl_FragCoord.xy) + ivec2(k * 23 + 5, k * 41 + 11)) & 63, 0).r + 1.0 / 512.0 + uRnd[k]); }
`;

// ------------------------------------------------------------------ contact shading while moving

export const aoFrag = HEAD + DEPTH + RAND + /* glsl */`
uniform sampler2D tG1; uniform mat4 uView; uniform float uRadius; uniform vec4 uProj; out vec4 o;
vec3 viewAt(ivec2 p){ float d = texelFetch(tDepth, p, 0).r, z = viewZ(d); vec2 n = (vec2(p) + 0.5) / uRes * 2.0 - 1.0; return vec3((n * uProj.xy + uProj.zw) * z, -z); }
void main(){
  ivec2 full = ivec2(gl_FragCoord.xy) * 2; float d = texelFetch(tDepth, full, 0).r; if (d >= 1.0) { o = vec4(1.0); return; }
  vec3 P = viewAt(full), V = normalize(-P), N = normalize(mat3(uView) * octDec(texelFetch(tG1, full, 0).zw)); if (dot(N, V) < 0.0) N = normalize(N - V * dot(N, V) * 1.02);
  float rpx = uRadius / (-P.z * uProj.y) * uRes.y * 0.5; rpx = min(rpx, uRes.y * 0.22); if (rpx < 2.0) { o = vec4(1.0); return; }
  float vis = 0.0; const int SL = 2, ST = 5; float r0 = rnd(0), r1 = rnd(1);
  for (int s = 0; s < SL; s++) {
    float phi = (float(s) + r0) * PI / float(SL); vec2 w = vec2(cos(phi), sin(phi)); vec3 dir = vec3(w, 0.0), ax = normalize(cross(dir, V)), od = dir - V * dot(dir, V), pn = N - ax * dot(N, ax); float pl = length(pn), sg = sign(dot(od, pn)), cn = sat(dot(pn, V) / max(pl, 1e-4)), n = sg * acos(cn);
    vec2 hz = vec2(-1.0);
    for (int k = 0; k < 2; k++) { float side = k == 0 ? 1.0 : -1.0;
      for (int j = 0; j < ST; j++) { float t = (float(j) + r1) / float(ST); t = t * t * 0.96 + 0.02; ivec2 q = full + ivec2(w * side * t * rpx + sign(w) * side); if (q.x < 0 || q.y < 0 || q.x >= int(uRes.x) || q.y >= int(uRes.y)) break;
        vec3 v = viewAt(q) - P; float l = length(v), fall = sat(1.35 - 1.35 * l / uRadius); hz[k] = max(hz[k], mix(-1.0, dot(v, V) / l, fall)); } }
    float h0 = -acos(hz.y), h1 = acos(hz.x); h0 = n + clamp(h0 - n, -PI * 0.5, PI * 0.5); h1 = n + clamp(h1 - n, -PI * 0.5, PI * 0.5);
    vis += pl * 0.25 * ((cn + 2.0 * h0 * sin(n) - cos(2.0 * h0 - n)) + (cn + 2.0 * h1 * sin(n) - cos(2.0 * h1 - n)));
  }
  o = vec4(sat(vis / float(SL)), -P.z, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ lighting

const SHADOW = /* glsl */`
uniform sampler2D tShadow; uniform mat4 uShM[2]; uniform vec4 uShI[2]; // cm per texel, depth range in cm, light size, texel in map units
float shAt(int k, vec2 uv){ return textureLod(tShadow, vec2((clamp(uv.x, 0.001, 0.999) + float(k)) * 0.5, uv.y), 0.0).r; }
vec3 shPos(int k, vec3 P, vec3 N, float ndl){ return (uShM[k] * vec4(P + N * uShI[k].x * (0.9 + 2.0 * (1.0 - abs(ndl))) * (ndl < 0.0 ? -1.0 : 1.0), 1.0)).xyz; }
`;

export const lightFrag = still => HEAD + DEPTH + RAND + SPREAD_TABLE + SHADOW + UNTONE + /* glsl */`
#define STILL ${still ? 1 : 0}
uniform sampler2D tG0, tG1, tG2, tG3, tAO, tPrev; uniform vec3 uPrev; uniform sampler2DArray tEnv; // uPrev: size and brightness of the picture in tPrev
uniform mat3 uEnvRot; uniform vec3 uCam; uniform mat4 uVP; uniform vec3 uSH[9]; uniform vec3 uLDir[2]; uniform vec3 uLCol[2]; uniform int uLights; uniform vec4 uFace;
layout(location = 0) out vec4 oD; layout(location = 1) out vec4 oS;

vec3 envAt(vec3 d, float rough){ vec2 uv = clamp(octEnc(uEnvRot * d) * 0.5 + 0.5, 0.5 / 256.0, 1.0 - 0.5 / 256.0); float l = sat(rough) * 7.0, f = floor(l); return mix(textureLod(tEnv, vec3(uv, f), 0.0).rgb, textureLod(tEnv, vec3(uv, min(f + 1.0, 7.0)), 0.0).rgb, l - f); }
vec3 sky(vec3 n){ n = uEnvRot * n; return max(vec3(0.0), uSH[0] + uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x + uSH[4] * n.x * n.y + uSH[5] * n.y * n.z + uSH[6] * (3.0 * n.z * n.z - 1.0) + uSH[7] * n.x * n.z + uSH[8] * (n.x * n.x - n.y * n.y)); }
vec2 envBRDF(float r, float ndv){ vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022), c1 = vec4(1.0, 0.0425, 1.04, -0.04), q = r * c0 + c1; float a = min(q.x * q.x, exp2(-9.28 * ndv)) * q.x + q.y; return vec2(-1.04, 1.04) * a + q.zw; }

// Walks along a ray in the depth picture. Finds what blocks or reflects light close by.
bool trace(vec3 P, vec3 dir, float len, int steps, float jit, float thick, float bias, out vec2 hit){
  vec4 a = uVP * vec4(P, 1.0), b = uVP * vec4(P + dir * len, 1.0); if (b.w < uNF.x) b = mix(a, b, (a.w - uNF.x) / (a.w - b.w) * 0.98);
  vec3 s = a.xyz / a.w * 0.5 + 0.5, e = b.xyz / b.w * 0.5 + 0.5; if (length((e.xy - s.xy) * uRes) < 1.0) return false;
  float last = viewZ(s.z);
  for (int i = 0; i < steps; i++) {
    float t = (float(i) + jit) / float(steps); t *= mix(t, 1.0, 0.35); vec3 q = mix(s, e, t); if (q.x <= 0.0 || q.y <= 0.0 || q.x >= 1.0 || q.y >= 1.0) return false;
    float d = texelFetch(tDepth, ivec2(q.xy * uRes), 0).r, zq = viewZ(q.z), df = zq - viewZ(d); if (d < 1.0 && df > bias && df < thick + abs(zq - last)) { hit = q.xy; return true; } last = zq;
  }
  return false;
}

vec3 seen(vec2 at, float top){ return min(textureLod(tPrev, at * uPrev.xy, 0.0).rgb * uPrev.z, vec3(top)); } // light leaving the tissue at a point of the picture
float beneath(int code){ return (code & 31) == 0 ? 0.0465 : 0.027; } // how strongly the tissue itself mirrors: bone mineral more than soft tissue. Under a wet film hardly any of it shows
vec3 pass(vec3 mfp, float strength, float cm){ return strength * exp(-cm / (mfp * 2.2 + 1e-4)); } // light surviving a thickness of tissue

#if !STILL
// Soft shadow from a light of real size: sharp where things touch, softer with distance.
float softShadow(int k, vec3 P, vec3 N, float ndl, float turn, out float thick){
  vec3 q = shPos(k, P, N, ndl); float size = uShI[k].z, range = uShI[k].y, tx = uShI[k].w, cm = uShI[k].x; float bias = (0.012 + cm * 1.2) / range, sum = 0.0, n = 0.0;
  float search = min(size * 3.0 / cm, 26.0) * tx; float ca = cos(turn), sa = sin(turn); mat2 R = mat2(ca, sa, -sa, ca); thick = max(0.0, (q.z - shAt(k, q.xy)) * range);
  for (int i = 0; i < 7; i++) { float r = sqrt((float(i) + 0.5) / 7.0), a = float(i) * 2.39996; float d = shAt(k, q.xy + R * vec2(cos(a), sin(a)) * r * search); if (d < q.z - bias) { sum += d; n += 1.0; } }
  if (n < 0.5) return 1.0;
  float pen = clamp((q.z - sum / n) * range * size / cm, 1.2, 40.0) * tx, lit = 0.0;
  for (int i = 0; i < 12; i++) { float r = sqrt((float(i) + 0.5) / 12.0), a = float(i) * 2.39996 + 1.0; lit += step(q.z - bias * (1.0 + r), shAt(k, q.xy + R * vec2(cos(a), sin(a)) * r * pen)); }
  return lit / 12.0;
}
float aoAt(vec2 px, float z){ // sharp-edged enlargement of the half-size contact shading
  vec2 c = px * 0.5 - 0.5, f = fract(c); ivec2 b = ivec2(floor(c)); float s = 0.0, w = 1e-4; ivec2 lim = ivec2(uRes * 0.5) - 1;
  for (int j = 0; j < 4; j++) { ivec2 o = ivec2(j & 1, j >> 1); vec2 t = texelFetch(tAO, clamp(b + o, ivec2(0), lim), 0).xy; float k = (o.x == 0 ? 1.0 - f.x : f.x) * (o.y == 0 ? 1.0 - f.y : f.y) + 0.02; k *= exp(-abs(t.y - z) / (0.02 * z + 0.05) * 4.0) + 1e-3; s += t.x * k; w += k; } return s / w;
}
#endif

#if STILL
vec3 ggx(vec3 V, float ax, float ay, vec2 u){ vec3 Vh = normalize(vec3(ax * V.x, ay * V.y, V.z)); float l2 = Vh.x * Vh.x + Vh.y * Vh.y; vec3 T1 = l2 > 0.0 ? vec3(-Vh.y, Vh.x, 0.0) * inversesqrt(l2) : vec3(1, 0, 0), T2 = cross(Vh, T1); float r = sqrt(u.x), p = 2.0 * PI * u.y, t1 = r * cos(p), t2 = r * sin(p), s = 0.5 * (1.0 + Vh.z); t2 = (1.0 - s) * sqrt(1.0 - t1 * t1) + s * t2; vec3 Nh = t1 * T1 + t2 * T2 + sqrt(max(0.0, 1.0 - t1 * t1 - t2 * t2)) * Vh; return normalize(vec3(ax * Nh.x, ay * Nh.y, max(1e-4, Nh.z))); }
float lambda(vec3 w, float ax, float ay){ return 0.5 * (sqrt(1.0 + (sq(ax * w.x) + sq(ay * w.y)) / max(1e-6, w.z * w.z)) - 1.0); }
#endif

void main(){
  ivec2 px = ivec2(gl_FragCoord.xy); float d = texelFetch(tDepth, px, 0).r; if (d >= 1.0) { oD = vec4(0.0); oS = vec4(0.0); return; }
  vec4 g0 = texelFetch(tG0, px, 0), g1 = texelFetch(tG1, px, 0), g2 = texelFetch(tG2, px, 0), g3 = texelFetch(tG3, px, 0); int code = int(g2.w * 255.0 + 0.5);
  if (code >= ${UNLIT}) { oD = vec4(0.0, 0.0, 0.0, viewZ(d)); oS = vec4(untone(g0.r * g0.r), untone(g0.g * g0.g), untone(g0.b * g0.b), 1.0); return; }
  vec3 P = worldAt(gl_FragCoord.xy, d), V = normalize(uCam - P), N = octDec(g1.xy), F = octDec(g1.zw); float z = viewZ(d), gpx = z * uNF.z;
  float nvF = dot(F, V); if (nvF < 0.02) F = normalize(F + V * (0.02 - nvF)); float ndv = max(dot(N, V), 0.02); nvF = max(dot(F, V), 0.02);
  vec4 sp = spreadOf(code); sp.w *= 1.0 - 0.65 * g3.w; float occ = g0.a, rough = g2.x, wet = g2.y, fr = g2.z, stretch = g3.z; vec3 T = octDec(g3.xy * 2.0 - 1.0);
  float Fw = (0.02 + 0.98 * pow(1.0 - nvF, 5.0)) * wet; // light the wet film turns away before it reaches the tissue
  vec3 D = vec3(0.034, 0.019, 0.015) * mix(occ, 1.0, 0.4), Sp = vec3(0.0); float hidden = 0.0; // the little light that wanders through wet red tissue
#if STILL
  for (int k = 0; k < uLights; k++) {
    vec3 L = uLDir[k]; float nl = dot(N, L), nf = dot(F, L); vec2 j = vec2(rnd(k * 2 + ${USE.shadow}), rnd(k * 2 + ${USE.shadow + 1})) - 0.5; vec3 q = shPos(k, P, F, nf); float cm = uShI[k].x, range = uShI[k].y, dep = shAt(k, q.xy + j * 2.2 * uShI[k].w);
    float bias = (0.004 + cm * 1.1) / range, lit = step(q.z - bias, dep), small_ = mix(occ, 1.0, sat(nl * 1.3)); vec2 h; if (nf > 0.0 && lit < 0.5) hidden += 1.0 / float(uLights);
    if (nl > 0.0 && lit > 0.5) { if (trace(P + F * gpx * 1.5, L, 0.55, 9, rnd(k == 0 ? ${USE.near[0]} : ${USE.near[1]}), 0.30, gpx * 1.5 + 0.004, h)) lit = 0.0; D += uLCol[k] * nl * lit * small_ * smoothstep(-0.05, 0.08, nf); }
    float back = nl < 0.0 ? 1.0 : 0.0; if (sp.w > 0.0 && (back > 0.5 || lit < 0.5)) D += uLCol[k] * pass(sp.rgb, sp.w, max(0.0, (q.z - dep) * range)) * (back > 0.5 ? 0.35 - 0.65 * nl : nl * 0.6);
  }
  vec2 h; vec3 t, b; basis(N, t, b);
  { // light bounced from nearby tissue
    float u = rnd(${USE.bounce}), a = 2.0 * PI * rnd(${USE.bounce + 1}), r = sqrt(u); vec3 dir = normalize(t * (r * cos(a)) + b * (r * sin(a)) + N * sqrt(1.0 - u));
    if (trace(P + F * gpx * 1.5, dir, 7.0, 13, rnd(${USE.bounce + 2}), 1.6, gpx * 2.0 + 0.01, h)) D += seen(h, 3.0) * mix(occ, 1.0, 0.4);
  }
  { // reflections: either the wet film or the tissue beneath it, chosen at random each sample
    float pf = wet > 0.02 ? 0.55 : 0.0; bool film = rnd(${USE.mirror}) < pf; vec3 n = film ? F : N; float al = film ? fr * fr : rough * rough, f0 = film ? 0.021 : beneath(code); vec3 tt = normalize(T - n * dot(T, n)), bb = cross(n, tt); float st = film ? stretch * 0.35 : stretch, ax = max(0.004, al * (1.0 - 0.72 * st)), ay = max(0.004, al * (1.0 + 0.55 * st));
    vec3 v = vec3(dot(V, tt), dot(V, bb), max(dot(V, n), 0.02)), m = ggx(v, ax, ay, vec2(rnd(${USE.mirror + 1}), rnd(${USE.mirror + 2}))), l = reflect(-v, m);
    if (l.z > 0.0) { vec3 L = normalize(tt * l.x + bb * l.y + n * l.z); float lv = lambda(v, ax, ay), ll = lambda(l, ax, ay), G = (1.0 + lv) / (1.0 + lv + ll), Fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, m), 0.0), 5.0);
      vec3 Li = envAt(L, sqrt(al) * 0.55); float so = mix(sat(occ * 1.15), 1.0, 0.45); if (trace(P + F * gpx * 1.5, L, 9.0, 15, rnd(${USE.mirror + 3}), 2.0, gpx * 2.0 + 0.01, h)) Li = seen(h, 4.0); else Li *= (dot(F, L) < 0.0 ? 0.25 : 1.0) * (1.0 - 0.85 * hidden);
      Sp += min(Li, vec3(30.0)) * Fr * G * so * (film ? wet / pf : (1.0 - Fw) * (1.0 - 0.97 * wet) / (1.0 - pf)); }
  }
#else
  float ao = aoAt(gl_FragCoord.xy, z) , turn = rnd(2) * 6.2832, sh[2], th; float aoN = ao * mix(occ, 1.0, 0.25); vec3 R = reflect(-V, F), R2 = reflect(-V, N);
  D += sky(N) * aoN + sky(N) * (1.0 - ao) * vec3(0.30, 0.17, 0.14); hidden = 1.0; float seenFront = 0.0;
  float so = sat(pow(nvF + ao, exp2(-16.0 * fr - 1.0)) - 1.0 + ao), so2 = sat(pow(ndv + ao, exp2(-16.0 * rough - 1.0)) - 1.0 + ao);
  for (int k = 0; k < uLights; k++) {
    vec3 L = uLDir[k]; float nl = dot(N, L), nf = dot(F, L), sz = uShI[k].z; sh[k] = softShadow(k, P, F, nf, turn + float(k) * 1.7, th);
    float nw = nl > sz ? nl : nl > -sz ? sq(nl + sz) / (4.0 * sz) : 0.0, small_ = mix(occ, 1.0, sat(nl * 1.3));
    D += uLCol[k] * nw * sh[k] * small_ * mix(0.55 + 0.45 * ao, 1.0, sat(nl));
    if (sp.w > 0.0) D += uLCol[k] * pass(sp.rgb, sp.w, th) * (nl < 0.0 ? 0.35 - 0.65 * nl : (1.0 - sh[k]) * nl * 0.6);
    if (nf > 0.0) { hidden = min(hidden, 1.0 - sh[k]); seenFront = 1.0; }
    float hide = 1.0 - sh[k]; so *= 1.0 - hide * smoothstep(cos(sz + 0.25 + fr * 0.6), cos(sz * 0.7), dot(R, L)); so2 *= 1.0 - hide * smoothstep(cos(sz + 0.35 + rough * 0.8), cos(sz * 0.7), dot(R2, L));
  }
  hidden *= seenFront; so *= 1.0 - 0.7 * hidden; so2 *= 1.0 - 0.7 * hidden;
  { // reflections of the studio: wet film on top, tissue sheen beneath
    vec2 e = envBRDF(fr, nvF); Sp += envAt(R, fr) * (0.021 * e.x + e.y) * wet * so * mix(occ, 1.0, 0.45);
    vec3 bt = normalize(cross(T, V)), an = normalize(cross(bt, T)), bn = normalize(mix(N, an, stretch * 0.5)); vec2 q = envBRDF(rough, ndv); Sp += envAt(reflect(-V, bn), rough) * (beneath(code) * q.x + q.y) * (1.0 - Fw) * (1.0 - 0.97 * wet) * so2 * mix(occ, 1.0, 0.3);
  }
#endif
  if (code >= ${CUT}) { // a reading light on the cut face, only as strong as that face lacks light of its own. Slightly from the side, so the relief stays
    float face = uFace.w * max(0.0, dot(N, uFace.xyz)) * mix(occ, 1.0, 0.3);
#if !STILL
    face *= mix(1.0, ao, 0.5);
#endif
    D += face; }
  oD = vec4(D * (1.0 - Fw), z); oS = vec4(Sp, 1.0);
}`;

// ------------------------------------------------------------------ light spreading inside the tissue

// Each colour is read from a nearby point chosen at random with the distance light really travels in that
// tissue. Red goes furthest, which is what gives flesh its soft warm shadow edges.
export const mixFrag = still => HEAD + DEPTH + RAND + SPREAD_TABLE + STAIN + /* glsl */`
uniform sampler2D tD, tS, tG0, tG2, tStain; uniform float uStains, uBehind; out vec4 o; // uBehind: 0, or how bright the tissue behind a scan cut is, in greys
vec3 tap(ivec2 px, vec2 off, float z, int code, vec3 own, float r){ ivec2 q = ivec2(vec2(px) + 0.5 + off); if (q.x < 0 || q.y < 0 || q.x >= int(uRes.x) || q.y >= int(uRes.y)) return own; vec4 t = texelFetch(tD, q, 0); if (abs(t.w - z) > r * 1.5 + 0.02 || int(texelFetch(tG2, q, 0).w * 255.0 + 0.5) != code) return own; return t.rgb; }
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy); vec4 s = texelFetch(tS, px, 0); if (s.a <= 0.0) { o = vec4(0.0); return; }
  vec4 c = texelFetch(tD, px, 0); vec3 D = c.rgb; int code = int(texelFetch(tG2, px, 0).w * 255.0 + 0.5); vec3 m = spreadOf(code).rgb * 0.4; float per = 1.0 / (c.w * uNF.z);
  if (m.x * per > 0.4) {
    vec3 sum = vec3(0.0); const int K = ${still ? 1 : 2};
    for (int i = 0; i < K; i++) { float u = fract(rnd(i * 2 + ${USE.soak}) + float(i) * 0.5), a = 6.2832 * rnd(i * 2 + ${USE.soak + 1}), far = u < 0.25 ? 1.0 : 3.0; u = u < 0.25 ? u * 4.0 : (u - 0.25) / 0.75; float r = -log(1.0 - u * 0.985) * far; vec2 w = vec2(cos(a), sin(a)) * r * per;
      vec2 w2 = vec2(-w.y, w.x); sum += vec3(tap(px, w * m.x, c.w, code, D, r * m.x).r, tap(px, w2 * m.y, c.w, code, D, r * m.y).g, tap(px, -w * m.z, c.w, code, D, r * m.z).b); }
    D = sum / float(K);
  }
  vec3 al = texelFetch(tG0, px, 0).rgb; al *= al; if (uStains > 0.0) { vec4 t = texelFetch(tStain, px, 0); if (t.a > 0.002) al = stain(al, vec4(t.rgb / t.a, t.a)); }
  if (uBehind > 0.0 && code < ${UNLIT}) { D = vec3(lum(D) * uBehind); s.rgb = vec3(lum(s.rgb) * uBehind); }
  o = vec4(min(D * al + s.rgb, vec3(24.0)), 1.0);
}`;

// ------------------------------------------------------------------ steady picture while moving

export const steadyFrag = HEAD + DEPTH + /* glsl */`
uniform sampler2D tCur, tHist; uniform mat4 uPrevVP, uFlatVP; uniform vec2 uHistScale, uHistRes; uniform float uKeep; in vec2 vUv; out vec4 o;
vec3 squash(vec3 c){ return c / (1.0 + lum(c)); } vec3 unsquash(vec3 c){ return c / max(1.0 - lum(c), 1e-3); }
vec3 toY(vec3 c){ return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); } vec3 fromY(vec3 c){ float t = c.x - c.z; return vec3(t + c.y, c.x + c.z, t - c.y); }
vec4 smoothHist(vec2 uv){ // sharp five-point enlargement, so repeated reuse does not blur
  vec2 p = uv * uHistRes, c = floor(p - 0.5) + 0.5, f = p - c, w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2, i = uHistScale / uHistRes, end = uHistRes - 0.5, t0 = (c - 1.0) * i, t3 = min(c + 2.0, end) * i, t12 = min(c + w2 / w12, end) * i;
  vec4 r = textureLod(tHist, vec2(t12.x, t0.y), 0.0) * w12.x * w0.y + textureLod(tHist, vec2(t0.x, t12.y), 0.0) * w0.x * w12.y + textureLod(tHist, t12, 0.0) * w12.x * w12.y + textureLod(tHist, vec2(t3.x, t12.y), 0.0) * w3.x * w12.y + textureLod(tHist, vec2(t12.x, t3.y), 0.0) * w12.x * w3.y;
  float w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y; return max(r / w, vec4(0.0)); }
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy), lim = ivec2(uRes) - 1; vec4 c = texelFetch(tCur, px, 0); vec3 m1 = vec3(0.0), m2 = vec3(0.0), lo = vec3(9.0), hi = vec3(-9.0); float near = 1.0, a1 = 0.0, a2 = 0.0; ivec2 at = px;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec2 q = clamp(px + ivec2(x, y), ivec2(0), lim); vec4 s = texelFetch(tCur, q, 0); vec3 k = toY(squash(s.rgb)); m1 += k; m2 += k * k; a1 += s.a; a2 += s.a * s.a; lo = min(lo, k); hi = max(hi, k); float d = texelFetch(tDepth, q, 0).r; if (d < near) { near = d; at = q; } }
  vec3 w = worldAt(vec2(at) + 0.5, min(near, 0.9999)); vec4 h = uPrevVP * vec4(w, 1.0), e = uFlatVP * vec4(w, 1.0); vec2 prev = gl_FragCoord.xy / uRes + (h.xy / h.w - e.xy / e.w) * 0.5; // where this point was a frame ago
  vec4 now = vec4(toY(squash(c.rgb)), c.a);
  if (uKeep <= 0.0 || prev.x <= 0.0 || prev.y <= 0.0 || prev.x >= 1.0 || prev.y >= 1.0) { o = c; return; }
  vec4 old = smoothHist(prev); old.rgb = toY(squash(old.rgb)); m1 /= 9.0; m2 /= 9.0; a1 /= 9.0; vec3 sd = sqrt(max(m2 - m1 * m1, 0.0)); float g = mix(1.25, 4.0, smoothstep(0.9, 0.97, uKeep)); float asd = sqrt(max(a2 / 9.0 - a1 * a1, 0.0));
  vec3 mn = max(lo, m1 - sd * g), mx = min(hi, m1 + sd * g); if (uKeep > 0.95) { mn = lo - sd; mx = hi + sd; }
  old.rgb = clamp(old.rgb, mn, mx); old.a = clamp(old.a, a1 - asd * g, a1 + asd * g);
  vec4 r = mix(now, old, uKeep); o = vec4(unsquash(max(fromY(r.rgb), vec3(0.0))), sat(r.a));
}`;

// ------------------------------------------------------------------ to the screen

// The tone curve. Mid tones come out as they are, with a little contrast; only bright light is bent towards
// white. It works mostly on the strongest colour, so deep red stays deep red when it is brightly lit.
export const TONE = { pivot: 0.42, contrast: 0.20, knee: 0.52, film: 0.40 };
export function toneGrey(x) { let c = x * (Math.max(x, 1e-6) / TONE.pivot) ** TONE.contrast; if (c > TONE.knee) c = 1 - (1 - TONE.knee) * Math.exp(-(c - TONE.knee) / (1 - TONE.knee)); return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055; }
const f3 = x => x.toFixed(4);
export const showFrag = HEAD + /* glsl */`
uniform sampler2D tMove, tStill, uBlue; uniform float uStillN, uBlend, uSharp, uExposure; uniform vec2 uMoveScale, uMoveRes, uOut; uniform vec3 uMid, uEdge; uniform vec4 uArea; uniform sampler2D tOld; uniform float uOld; in vec2 vUv; out vec4 o;
vec3 curve(vec3 x){ x *= pow(max(x, 1e-6) / ${f3(TONE.pivot)}, vec3(${f3(TONE.contrast)})); return mix(x, 1.0 - ${f3(1 - TONE.knee)} * exp(-(x - ${f3(TONE.knee)}) / ${f3(1 - TONE.knee)}), step(${f3(TONE.knee)}, x)); }
vec3 tone(vec3 c){ c = max(c, 0.0); float p = max(c.r, max(c.g, c.b)) + 1e-6, q = curve(vec3(p)).x; vec3 k = mix(c / p * q, curve(c), ${f3(TONE.film)}); float over = max(0.0, p - 1.0); return clamp(mix(k, vec3(q), over / (over + 2.6)), 0.0, 1.0); }
vec4 moveAt(vec2 uv){ return textureLod(tMove, min(uv, 1.0 - 0.5 / uMoveRes) * uMoveScale, 0.0); } // beyond the working area lies an older, larger picture: never touch it
vec3 srgb(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); } vec3 lin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
void main(){
  if (uOld >= 1.0) { o = vec4(textureLod(tOld, vUv, 0.0).rgb, 1.0); return; } // a kept picture, untouched
  vec4 m = vec4(0.0); if (uBlend < 1.0) { m = moveAt(vUv); vec2 e = 1.0 / uMoveRes; vec4 n = moveAt(vUv + vec2(e.x, 0.0)) + moveAt(vUv - vec2(e.x, 0.0)) + moveAt(vUv + vec2(0.0, e.y)) + moveAt(vUv - vec2(0.0, e.y)); vec3 k = m.rgb / (1.0 + m.rgb), b = n.rgb * 0.25; b = b / (1.0 + b); k = clamp(k + (k - b) * uSharp, 0.0, 0.98); m.rgb = m.a > 0.98 ? k / (1.0 - k) : m.rgb; }
  if (uBlend > 0.0) { vec4 s = texelFetch(tStill, ivec2(gl_FragCoord.xy), 0) / max(uStillN, 1.0); m = mix(m, s, uBlend); }
  vec3 c = m.a > 1e-3 ? tone(m.rgb / m.a * uExposure) : vec3(0.0); vec2 p = (vUv * uArea.zw + uArea.xy - vec2(0.5, 0.52)) * vec2(min(1.35, uOut.x / uOut.y), 1.0) * vec2(0.86, 1.0); vec3 bg = mix(lin(uMid), lin(uEdge), smoothstep(0.0, 0.74, length(p)));
  c = srgb(mix(bg, c, sat(m.a))); if (uOld > 0.0) c = mix(c, textureLod(tOld, vUv, 0.0).rgb, uOld); float g = texelFetch(uBlue, ivec2(gl_FragCoord.xy) & 63, 0).r, g2 = texelFetch(uBlue, (ivec2(gl_FragCoord.xy) + 31) & 63, 0).r; o = vec4(c + (g + g2 - 1.0) / 255.0, 1.0);
}`;

export const copyDepthFrag = HEAD + DEPTH + /* glsl */`
uniform vec2 uSmall; out vec4 o; // the middle one of nine depths in each block, so thin and faded parts do not hide labels
void main(){ vec2 a = (gl_FragCoord.xy - 0.5) / uSmall * uRes, s = uRes / uSmall; float z[9]; for (int j = 0; j < 9; j++) { float d = texelFetch(tDepth, ivec2(min(a + (vec2(float(j % 3), float(j / 3)) + 0.5) / 3.0 * s, uRes - 1.0)), 0).r; z[j] = d >= 1.0 ? 1e6 : viewZ(d); }
  float m = z[0]; for (int i = 0; i < 9; i++) { int less = 0, same = 0; for (int j = 0; j < 9; j++) { if (z[j] < z[i]) less++; else if (z[j] == z[i]) same++; } if (less <= 4 && less + same > 4) { m = z[i]; break; } } o = vec4(m, 0.0, 0.0, 1.0); }`;

// Overlay parts: colour that soaks into the surface they lie on. Only where that surface really is, and only
// on the tissue they belong to. Keeping the strongest value makes the order of drawing irrelevant.
export const overlayFrag = HEAD + DEPTH + /* glsl */`
uniform sampler2D tG2; in vec4 vTint; in float vMask; flat in int vCode; in float vCut; out vec4 o;
void main(){
  if (vCut > 0.0) discard; ivec2 px = ivec2(gl_FragCoord.xy); float d = texelFetch(tDepth, px, 0).r; if (d >= 1.0) discard; int code = int(texelFetch(tG2, px, 0).w * 255.0 + 0.5); if (code < 64) code &= 31; if (vCode < 255 && code != vCode) discard;
  float z = viewZ(gl_FragCoord.z), reach = 0.16 + z * uNF.z * 2.0, w = vTint.a * smoothstep(0.02, 0.98, vMask) * (1.0 - smoothstep(reach * 0.6, reach, abs(viewZ(d) - z))); o = vec4(vTint.rgb * w, w);
}`;
