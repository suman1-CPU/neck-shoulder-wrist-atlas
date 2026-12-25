// interior.js: the inside of each tissue, seen on a cut face. Patterns are true 3D, so they change as they
// should when the plane moves. 'mri' style paints flat greys instead.
import { HEAD, PART, FADE } from './common.js';
import { DETAIL, SURF, OUT, STAIN } from './tissue.js';
import { UNLIT, CUT } from './light.js';
import { TISSUES } from '../parts.js';

const PLANE = /* glsl */`uniform vec3 uPO, uPX, uPY, uPN; uniform mat4 uVP; uniform vec4 uNF;`;
export const fanVert = HEAD + PLANE + /* glsl */`
in vec2 position; void main(){ gl_Position = uVP * vec4(uPO + uPX * position.x + uPY * position.y, 1.0); }`;

export const interiorVert = HEAD + PLANE + /* glsl */`
in vec2 position; in vec2 aWho; // part (+ 4096: the strip that a finding has added, + 8192: a line along the normal outline), and a number from 0 to 1 that is higher for the more important part
 in vec4 aMark; out vec2 vP; out vec2 vQ; out vec3 vW; flat out ivec2 vWho; flat out vec4 vMark; // aMark: affected, tendon, small map of both or -1, radius of a nerve
void main(){ int who = int(aWho.x + 0.5); vWho = ivec2(who & 4095, who >> 12); vMark = aMark; vP = position; if (vWho.y == 2) { vMark = vec4(0.0, 0.0, -1.0, 0.0); vP += aMark.xy * max(0.0045, (uVP * vec4(uPO + uPX * vP.x + uPY * vP.y, 1.0)).w * uNF.z * 0.8); } // aMark of a line: which way its corner lies
  vW = uPO + uPX * vP.x + uPY * vP.y; int c = gl_VertexID & 3; vQ = vec2(c == 1 || c == 2 ? 1.0 : 0.0, c > 1 ? 1.0 : 0.0); gl_Position = uVP * vec4(vW, 1.0);
  gl_Position.z -= aWho.y * 2e-4 * gl_Position.w; }`; // where two parts overlap, the more important one wins

const id = t => TISSUES.indexOf(t);
export const interiorFrag = HEAD + PART + FADE + DETAIL + SURF + OUT + STAIN + /* glsl */`
in vec2 vP; in vec2 vQ; in vec3 vW; flat in ivec2 vWho; flat in vec4 vMark; uniform sampler2D tMarks; uniform vec3 uPN, uPX, uPY; uniform sampler2D tField; uniform vec4 uField; uniform vec2 uGrey[${TISSUES.length}]; uniform int uMri; uniform sampler2D uRings;
const vec3 IVORY = vec3(0.720, 0.580, 0.455);
vec3 flat_(vec3 g){ return g - uPN * dot(g, uPN); }
vec3 slopeCell(vec3 q, float f, vec4 c, float e){ return vec3(cell(q + vec3(e, 0, 0), f).y - c.y, cell(q + vec3(0, e, 0), f).y - c.y, cell(q + vec3(0, 0, e), f).y - c.y) / e; }

// Bundles running along the fibres: outlines like a honeycomb across them, long streaks along them.
void bundles(vec3 P, vec3 F, float fr, out vec4 c, out vec3 slope){ vec3 q = P - F * dot(P, F) * 0.90; q += ng(q, fr * 0.45).xyz * 0.030 / (fr * fr); c = cell(q, fr); slope = seen(fr * 2.5) > 0.0 ? slopeCell(q, fr, c, 0.22 / fr) : vec3(0.0); }

// Where a point lies in a disc: below 0 in the core, 0 to 1 from the core to the outer wall. gap: how wide that wall is here.
// The rings bow outwards at mid height. row: see _cores in section.js.
float ringAt(vec3 P, float row, vec3 ax, out float gap){
  int y = int(row + 0.5); vec3 q = P - texelFetch(uRings, ivec2(64, y), 0).xyz; vec2 a = vec2(dot(q, texelFetch(uRings, ivec2(65, y), 0).xyz), dot(q, texelFetch(uRings, ivec2(66, y), 0).xyz)); float t = atan(a.y, a.x) / (2.0 * PI) * 64.0 + 64.0; int i = int(t); vec2 R = mix(texelFetch(uRings, ivec2(i & 63, y), 0).xy, texelFetch(uRings, ivec2((i + 1) & 63, y), 0).xy, fract(t));
  gap = max(R.y - R.x, 0.03); float h = min(abs(dot(q, ax)) / max(gHalf.z * 0.75, 0.05), 1.3), e = (length(a) - R.x) / gap; return e + 0.30 * h * h * (1.0 - 0.6 * sat(e)); }

void main(){
  int part = vWho.x; vec4 st = partData(part, 0); if (uMri == 1) st.x = min(1.0, st.x * 10.0); /* a scan has no half see-through tissue */ else { int n = int(st.w + 0.5) >> 1; if (n > 0) st.x *= ends(part, n, vW); } if (st.x < 0.999 && faded(st.x, st.z, partData(part, 6).w, gl_FragCoord.xy)) discard;
  vec4 tint = partData(part, 1); if (tint.w < 0.0) tint.w = vWho.y > 0 ? -tint.w : 0.0;
  if (vWho.y == 2) { if (faded(sat(tint.w * 4.0), st.z, partData(part, 6).w, gl_FragCoord.xy)) discard; Surf s; s.albedo = tint.rgb * 0.16; s.n = s.film = uPN; s.t = uPX; s.rough = 0.6; s.wet = 0.3; s.filmRough = 0.3; s.stretch = 0.0; s.occ = 1.0; s.dense = 0.0; if (uMri == 1) { s.albedo = sqrt(tint.rgb) * 0.45; writeSurf(s, ${UNLIT}); } else writeSurf(s, int(partData(part, 7).y + 0.5) + ${CUT}); return; }
  gId = part; int code = int(partData(part, 7).y + 0.5); vec3 P = vW; gPx = max(1e-5, sqrt(length(dFdx(P)) * length(dFdy(P)))); vec4 fd = textureLod(tField, (vP - uField.xy) * uField.zw, 0.0); float d = fd.x; vec2 mk = vMark.xy; if (vMark.z >= 0.0) { int c = int(vMark.z + 0.5); mk = textureLod(tMarks, (vec2(c % 32, c / 32) * 32.0 + 0.5 + sat(vQ) * 31.0) / vec2(1024.0, 256.0), 0.0).xy; } float aff = sat(mk.x), ten = sat(mk.y); // from this part's own outline only
  if (uMri == 1) { // flat grey, dark line round bone, a trace of grain
    float g = mix(uGrey[code].x, uGrey[code].y, aff), grain = ng(P, 3.0).w * 0.045 + ng(P + 3.0, 9.0).w * 0.03;
    vec4 h1 = partData(part, 3), h2 = partData(part, 4); if (code == ${id('bone')}) { float thin = min(0.075, h2.w * 0.22); g *= mix(0.12, 1.0, smoothstep(thin * 0.55, thin * 1.6, d + ng(P, 4.0).w * 0.012)); }
    if (code == ${id('disc')}) { float row = partData(part, 7).w, gap; gHalf = vec3(partData(part, 2).w, partData(part, 3).w, h2.w); float core = mix(1.25, 1.05, aff); g *= row < 0.0 ? core : row > 0.0 ? mix(core, 0.50, smoothstep(-0.05, 0.60, ringAt(P, row, h2.xyz, gap))) : 0.75; }
    if (code == ${id('dura')}) g = mix(min(g, 0.05), g, fd.y > 0.5 ? smoothstep(0.012, 0.034, d) : 1.0); // the fluid in the sac, inside the dark line of its wall
    if (code == ${id('skin')}) g = mix(g * 0.75, g, fd.w > 0.5 ? smoothstep(0.10, 0.16, d) : 1.0);
    if (vMark.w < 0.0) g = 0.0; // the air in a windpipe
    Surf s; s.albedo = vec3(max(0.0, g * (1.0 + grain))); s.albedo = mix(s.albedo, sqrt(tint.rgb) * (0.95 + 0.25 * g), sat(tint.w * 1.25)); // a violet veil over what a finding has changed: the greys stay readable under it
    s.n = s.film = uPN; s.t = uPX; s.rough = 1.0; s.wet = 0.0; s.filmRough = 1.0; s.stretch = 0.0; s.occ = 1.0; s.dense = 0.0; writeSurf(s, ${UNLIT}); return;
  }
  gHalf = vec3(partData(part, 2).w, partData(part, 3).w, partData(part, 4).w); vec3 F = partData(part, 6).xyz, ax = partData(part, 4).xyz, mid = partData(part, 5).xyz; float cross_ = abs(dot(F, uPN)), seed = st.z;
  Surf s; s.n = s.film = uPN; s.t = normalize(flat_(F) + uPX * 1e-3); s.rough = 0.42; s.wet = 0.7; s.filmRough = 0.20; s.stretch = 0.0; s.occ = 1.0; s.dense = 0.0; s.albedo = vec3(0.5);
  vec4 a = ng(P + 5.0, 0.8), m = ng(P, 2.3), fine = ng(P + 2.0, 7.0); vec3 rel = vec3(0.0);

  if (code == ${id('bone')}) { // dense rim, spongy centre; long shafts have a thick wall round yellow marrow
    vec3 L = partData(part, 2).xyz; float along = abs(dot(P - mid, L)) / max(gHalf.x, 0.1), shaft = smoothstep(3.0, 5.0, gHalf.x / max(gHalf.z, 0.1)) * (1.0 - smoothstep(0.52, 0.80, along)), wall = min(mix(0.056, 0.34, shaft), gHalf.z * mix(0.22, 0.45, shaft)) * (1.0 + 0.30 * m.w);
    float rim = 1.0 - smoothstep(wall * 0.90, wall * 1.10 + 0.004, d), near = 0.5; vec3 q = P - ax * dot(P, ax) * 0.30 + m.xyz * 0.008; vec4 c = cell(q, 17.0), e = cell(q + 4.0, 29.0);
    float gone = sat(0.5 + 0.3 * m.w), w1 = (0.056 + 0.050 * near) * 1.45, w2 = (0.056 + 0.043 * near) * 1.45, t1 = (1.0 - smoothstep((0.014 + 0.018 * near) * 1.45, (0.042 + 0.032 * near) * 1.45 + gPx * 17.0, c.y)) * w1 / (w1 + gPx * 17.0) * mix(0.60, 1.0, fract(c.z * 5.3)), t2 = (1.0 - smoothstep((0.014 + 0.018 * near) * 1.45, (0.042 + 0.025 * near) * 1.45 + gPx * 29.0, e.y)) * w2 / (w2 + gPx * 29.0) * 0.7 * mix(0.35, 1.0, gone), lace = mix(0.360 + 0.10 * near, sat(max(t1, t2 * (0.60 + 0.40 * near))), seen(17.0)) * (1.0 - 0.75 * shaft);
    float fat = partData(part, 7).w, up = dot(P - mid, L) * sign(L.y) / max(gHalf.x, 0.1); if (fat > 1.5) fat = mix(1.0, mix(0.60, 0.92, smoothstep(0.64, 0.92, up)), smoothstep(0.28, 0.58, up)); fat = sat(fat * (1.0 + 0.05 * m.w)); // see marrowOf in parts.js. No sharp edge, no blotch, and nothing that changes from the rim to the middle: each could be read as a lesion
    vec3 marrow = mix(mix(vec3(0.165, 0.033, 0.027), vec3(0.480, 0.230, 0.105), sat(0.16 + 0.04 * m.w + 0.08 * fine.w)), vec3(0.610, 0.370, 0.170), fat), hard = mix(IVORY, vec3(0.835, 0.735, 0.565), sat(0.5 + fine.w)); vec3 spongy = mix(marrow, IVORY * vec3(0.98, 0.93, 0.84), lace);
    s.albedo = mix(spongy, hard, rim); float open_ = (1.0 - lace) * (1.0 - rim) * (1.0 - 0.7 * shaft); s.occ = 1.0 - 0.20 * open_; rel = (slopeCell(q, 17.0, c, 0.011) * 0.0075 * seen(17.0)) * -(1.0 - rim) * (1.0 - 0.8 * shaft) + fine.xyz * 0.0010;
    s.rough = mix(0.42, 0.50, rim); s.wet = mix(0.75, 0.30, rim); s.filmRough = mix(0.16, 0.30, rim);
    if (aff > 0.0) s.albedo = mix(s.albedo, s.albedo * vec3(0.94, 0.90, 0.85), aff * 0.6);
  } else if (code == ${id('disc')}) { // rings of tough fibre round a firm, moist core; a disc without a core is plain fibrous cartilage
    float row = partData(part, 7).w, gap = 0.3, e = row < 0.0 ? -1.0 : 0.6, rings = mix(14.0, 8.0, aff); if (row > 0.0) e = ringAt(P, row, ax, gap);
    float core = row < 0.0 ? 1.0 : row > 0.0 ? 1.0 - smoothstep(-0.05, 0.03, e) : 0.0, k = e * rings + 0.60 * a.w + 0.28 * m.w, lay = floor(k), show = row > 0.0 ? seen(rings / gap * 0.7) * smoothstep(-0.02, 0.25, e) : 0.0, seam = smoothstep(0.32, 0.49, abs(fract(k) - 0.5)), tone = 0.56 + show * (0.17 * (mod(lay, 2.0) * 2.0 - 1.0) + 0.26 * (fract(lay * 0.61803 + seed) - 0.5)) + 0.30 * m.w + 0.22 * fine.w;
    vec3 wall = mix(vec3(0.508, 0.433, 0.371), vec3(0.738, 0.695, 0.634), sat(tone)); wall *= 1.0 - 0.26 * seam * show; wall = mix(wall, vec3(0.556, 0.499, 0.436), 0.45 * (1.0 - smoothstep(0.0, 0.45, e))); vec3 gel = mix(vec3(0.455, 0.370, 0.296), vec3(0.630, 0.572, 0.498), sat(0.58 + 0.40 * m.w + 0.25 * fine.w));
    s.albedo = mix(wall, gel, core); rel = m.xyz * 0.010 * core + fine.xyz * 0.0016; s.occ = 1.0 - 0.16 * seam * show * (1.0 - core); s.wet = mix(0.65, 1.0, core); s.filmRough = mix(0.20, 0.10, core); s.rough = 0.38;
    if (aff > 0.0) { s.albedo *= mix(vec3(1.0), vec3(0.93, 0.915, 0.89), aff); s.wet *= 1.0 - 0.5 * aff; } // the colour of the other discs, only duller
  } else if (code == ${id('muscle')} || code == ${id('tendon')} || code == ${id('ligament')} || code == ${id('retinaculum')} || code == ${id('capsule')} || code == ${id('bursa')}) {
    // t: how far flesh has turned into tendon. Tongues of tendon reach along the fibres into the flesh
    float k = mix(1.65, 0.85, smoothstep(0.5, 5.0, gHalf.y)); vec4 c, e; vec3 g1, g2; float t = code == ${id('muscle')} && ten > 0.02 ? smoothstep(0.30, 0.76, ten + (0.42 * ng(P - F * dot(P, F) * 0.94, 6.5).w * (1.0 - 0.75 * cross_ * cross_) + 0.20 * ng(P - F * dot(P, F) * 0.94, 17.0).w) * smoothstep(0.02, 0.35, ten) * (1.0 - smoothstep(0.80, 1.0, ten))) : code == ${id('muscle')} ? 0.0 : 1.0; vec3 flesh = vec3(0.0), cord = vec3(0.0); float occ1 = 1.0; vec3 r1 = vec3(0.0), r2 = vec3(0.0);
    if (t < 1.0) { bundles(P, F, 3.4 * k, c, g1); bundles(P + 3.0, F, 10.5 * k, e, g2); float w1 = 1.0 - smoothstep(0.015, 0.060 + gPx * 3.0, c.y), w2 = (1.0 - smoothstep(0.02, 0.10 + gPx * 9.0, e.y)) * seen(16.0 * k), tone = 0.45 + 0.75 * (c.z - 0.5) + 0.45 * (e.z - 0.5) + 0.4 * a.w; float skin_ = 1.0 - smoothstep(0.012, 0.045 + gPx, d);
      flesh = mix(vec3(0.185, 0.016, 0.012), vec3(0.400, 0.056, 0.040), sat(tone)); flesh = mix(flesh, vec3(0.540, 0.265, 0.200), sat(w1 * 0.50 + w2 * 0.17)); flesh = mix(flesh, vec3(0.640, 0.420, 0.225), w1 * smoothstep(0.15, 0.5, a.w) * 0.35); flesh = mix(flesh, vec3(0.640, 0.480, 0.390), skin_ * 0.65); r1 = g1 * -0.020 / k + g2 * -0.0045 / k; occ1 = 1.0 - 0.22 * w1 - 0.10 * w2; }
    if (t > 0.0) { bundles(P + m.xyz * 0.012, F, 13.0, c, g1); bundles(P + 3.0, F, 30.0, e, g2); float w1 = 1.0 - smoothstep(0.02, 0.14 + gPx * 13.0, c.y), tone = 0.52 + 0.28 * (c.z - 0.5) + 0.22 * (e.z - 0.5) + 0.45 * a.w + 0.22 * m.w; vec3 dark = code == ${id('capsule')} ? vec3(0.572, 0.336, 0.249) : code == ${id('ligament')} ? vec3(0.539, 0.383, 0.261) : vec3(0.613, 0.459, 0.333), pale = code == ${id('capsule')} ? vec3(0.739, 0.599, 0.504) : code == ${id('ligament')} ? vec3(0.771, 0.666, 0.544) : vec3(0.840, 0.752, 0.641);
      cord = mix(dark, pale, sat(tone)); cord = mix(cord, dark * 0.80, w1 * 0.24 * seen(17.0)); r2 = g1 * -0.0024 + g2 * -0.0008; if (aff > 0.0 && code != ${id('bursa')} && code != ${id('retinaculum')}) { vec3 lo = code == ${id('capsule')} ? vec3(0.392, 0.304, 0.226) : code == ${id('ligament')} ? vec3(0.366, 0.279, 0.207) : vec3(0.367, 0.293, 0.229), hi = code == ${id('capsule')} ? vec3(0.628, 0.548, 0.448) : code == ${id('ligament')} ? vec3(0.613, 0.540, 0.452) : vec3(0.599, 0.543, 0.467); cord = mix(cord, mix(lo, hi, sat(tone)), aff); } }
    s.albedo = mix(flesh, cord, t); rel = mix(r1, r2, t) + m.xyz * 0.004; s.occ = mix(occ1, 1.0, t); s.wet = mix(0.85, 0.65, t); s.filmRough = mix(0.17, 0.20, t) + 0.05 * m.w; s.stretch = 0.4 * (1.0 - cross_);
  } else if (code == ${id('nerve')}) { // round bundles in a loose wrap
    float fr = clamp(1.5 / max(vMark.w, 0.02), 7.0, 30.0), soft = 0.035 + gPx * fr; vec3 q = P - F * dot(P, F) * 0.96; q += m.xyz * 0.10 / fr; vec4 c = cell(q, fr), e = cell(q + 2.0, fr * 3.3); float gap = 0.075, in_ = smoothstep(gap - soft, gap + soft, c.y) * mix(0.6, 1.0, seen(fr)), wrap = (1.0 - smoothstep(0.0, 0.05 + gPx * fr, abs(c.y - gap - 0.03))) * seen(fr * 2.5), rimN = 1.0 - smoothstep(0.010, 0.022 + gPx, d);
    s.albedo = mix(vec3(0.650, 0.455, 0.265), mix(vec3(0.775, 0.605, 0.375), vec3(0.838, 0.690, 0.460), sat(0.5 + 0.7 * (e.z - 0.5) * seen(fr * 4.0) + 0.45 * (c.z - 0.5))), in_ * (1.0 - rimN)); s.albedo = mix(s.albedo, vec3(0.835, 0.730, 0.560), wrap * 0.30 * (1.0 - rimN)); s.albedo = mix(s.albedo, vec3(0.735, 0.560, 0.360), rimN); // no blood vessels here: a red patch in a cut nerve reads as bleeding
    rel = fine.xyz * 0.001; s.occ = mix(0.86, 1.0, in_); s.wet = 0.75; s.filmRough = 0.16;
  } else if (code == ${id('cord')}) { // white matter is creamy; grey matter (a part inside the cord) a little darker and warmer. Not from aTendon: that comes from the nearest outline and would spill into the white matter
    float grey = partData(part, 7).w < 0.0 ? 1.0 : 0.0; vec3 q = P - F * dot(P, F) * 0.9; vec4 e = ng(q, 11.0); s.albedo = mix(mix(vec3(0.715, 0.580, 0.460), vec3(0.785, 0.665, 0.545), sat(0.5 + a.w + 0.5 * e.w)), mix(vec3(0.565, 0.420, 0.345), vec3(0.670, 0.530, 0.450), sat(0.5 + a.w + 0.6 * m.w + 0.4 * fine.w)), grey);
    rel = m.xyz * 0.003 + e.xyz * 0.0008; s.wet = 0.95; s.filmRough = 0.11;
  } else if (code == ${id('artery')} || code == ${id('vein')}) { // wall round blood
    bool art = code == ${id('artery')}; float W = clamp(gHalf.z, 0.05, 1.4), th = art ? clamp(W * 0.17, 0.018, 0.16) : clamp(W * 0.07, 0.010, 0.05), wall = 1.0 - smoothstep(th * 0.85, th * 1.1 + gPx, d); float layer = smoothstep(0.002, 0.008 + gPx, d);
    vec3 w = art ? mix(vec3(0.765, 0.525, 0.440), vec3(0.630, 0.238, 0.196), layer) : mix(vec3(0.385, 0.375, 0.415), vec3(0.225, 0.203, 0.262), layer), blood = art ? vec3(0.300, 0.016, 0.012) : vec3(0.085, 0.010, 0.020); w *= 0.96 + 0.16 * m.w + 0.10 * fine.w; s.albedo = mix(blood * (1.0 + 0.5 * m.w), w, wall); s.occ = mix(0.70, 1.0, wall); rel = m.xyz * 0.010 * (1.0 - wall); s.wet = 1.0; s.filmRough = mix(0.07, 0.17, wall);
  } else if (code == ${id('cartilage')}) {
    float rimC = 1.0 - smoothstep(0.01, 0.05, d); s.albedo = mix(vec3(0.533, 0.455, 0.393), vec3(0.727, 0.672, 0.617), sat(0.5 + a.w + 0.3 * m.w)); s.albedo = mix(s.albedo, vec3(0.70, 0.63, 0.51), rimC * 0.5); rel = m.xyz * 0.002; s.wet = 0.85; s.filmRough = 0.12; if (aff > 0.0) s.albedo = mix(s.albedo, vec3(0.550, 0.490, 0.435), aff * 0.7);
  } else if (code == ${id('dura')}) { s.albedo = mix(vec3(0.62, 0.57, 0.52), vec3(0.76, 0.72, 0.67), sat(0.5 + a.w)); rel = fine.xyz * 0.001; }
  else if (code == ${id('gland')}) { // lobules full of small round chambers that hold amber fluid, thin pale walls between them, and a thin capsule
    vec4 b = cell(P + m.xyz * 0.030, 2.3), c = cell(P + m.xyz * 0.010, 8.5), e = cell(P + 3.0, 24.0); float w0 = 1.0 - smoothstep(0.010, 0.040 + gPx * 2.3, b.y), w1 = (1.0 - smoothstep(0.012, 0.10 + gPx * 8.5, c.y)) * seen(8.5), dots = (1.0 - smoothstep(0.12, 0.40, e.x)) * seen(24.0), rimG = 1.0 - smoothstep(0.012, 0.026 + gPx, d);
    s.albedo = mix(vec3(0.230, 0.058, 0.037), vec3(0.405, 0.142, 0.088), sat(0.5 + 0.12 * (b.z - 0.5) + 0.16 * (c.z - 0.5) + 0.30 * a.w + 0.20 * (e.z - 0.5) * seen(24.0))); s.albedo = mix(s.albedo, vec3(0.460, 0.190, 0.095), dots * 0.26 * mix(0.3, 1.0, fract(e.z * 7.3))); s.albedo = mix(s.albedo, vec3(0.480, 0.240, 0.172), max(w1 * 0.13, w0 * 0.15)); s.albedo = mix(s.albedo, vec3(0.650, 0.465, 0.375), rimG * 0.80);
    rel = slopeCell(P + m.xyz * 0.010, 8.5, c, 0.018) * -0.004 * seen(14.0) + fine.xyz * 0.0014; s.occ = 1.0 - 0.04 * w1; s.wet = 1.0; s.filmRough = 0.13;
  } else if (code == ${id('mucosa')}) { // one thin, even band: pale at both faces, a little deeper pink between them
    s.albedo = mix(vec3(0.750, 0.520, 0.455), vec3(0.620, 0.330, 0.275), smoothstep(0.006, 0.028, d) * 0.80) * (1.0 + 0.08 * m.w + 0.05 * fine.w); rel = m.xyz * 0.002 + fine.xyz * 0.0006; s.wet = 0.95; s.filmRough = 0.12;
  } else { // fat, and the layer of fat under the skin
    vec4 c = cell(P + a.xyz * 0.02, 2.9), e = cell(P + 3.0, 7.5); float w1 = 1.0 - smoothstep(0.012, 0.070 + gPx * 3.0, c.y), w2 = (1.0 - smoothstep(0.02, 0.12, e.y)) * seen(11.0), dermis = code == ${id('skin')} && fd.w > 0.5 ? 1.0 - smoothstep(0.10, 0.15, d + 0.02 * m.w) : 0.0;
    s.albedo = mix(vec3(0.720, 0.470, 0.165), vec3(0.830, 0.640, 0.310), sat(c.z * 0.6 + e.z * 0.4)); s.albedo = mix(s.albedo, vec3(0.780, 0.640, 0.480), sat(w1 * 0.55 + w2 * 0.18)); s.albedo = mix(s.albedo, mix(vec3(0.735, 0.560, 0.450), vec3(0.560, 0.330, 0.240), 1.0 - smoothstep(0.012, 0.022, d)), dermis);
    rel = (slopeCell(P + a.xyz * 0.02, 2.9, c, 0.05) * -0.045 + slopeCell(P + 3.0, 7.5, e, 0.02) * -0.012 * seen(11.0)) * (1.0 - dermis); s.occ = 1.0 - 0.20 * w1 * (1.0 - dermis); s.wet = 0.85; s.filmRough = 0.15;
  }
  s.n = normalize(uPN - flat_(rel)); s.film = normalize(uPN - flat_(rel) * 0.55 - flat_(m.xyz) * 0.003);
  s.albedo = stain(s.albedo, tint); writeSurf(s, code + ${CUT});
}`;
