// common.js: shader helpers used by every pass.

export const HEAD = /* glsl */`
precision highp float; precision highp int;
precision highp sampler2D; precision highp sampler3D; precision highp sampler2DArray;
#define PI 3.14159265359
#define sat(x) clamp(x, 0.0, 1.0)
float sq(float x){ return x * x; }
float max3(vec3 v){ return max(v.x, max(v.y, v.z)); }
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec2 octEnc(vec3 n){ n /= abs(n.x) + abs(n.y) + abs(n.z); return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); }
vec3 octDec(vec2 e){ vec3 v = vec3(e, 1.0 - abs(e.x) - abs(e.y)); float t = max(-v.z, 0.0); v.x += v.x >= 0.0 ? -t : t; v.y += v.y >= 0.0 ? -t : t; return normalize(v); }
void basis(vec3 n, out vec3 t, out vec3 b){ float s = n.z >= 0.0 ? 1.0 : -1.0, a = -1.0 / (s + n.z), c = n.x * n.y * a; t = vec3(1.0 + s * n.x * n.x * a, s * c, -s * n.x); b = vec3(c, s + n.y * n.y * a, -n.y); }

uvec3 pcg3(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 hash3(ivec3 p){ return vec3(pcg3(uvec3(p + 65536)) >> 8u) * (1.0 / 16777216.0); }
float hash1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
`;

// Reading what a part should look like: eight texels a part.
//  0: opacity, finding amount, seed, section applies (0/1) + 2 for every open end
//  1: tint colour, tint strength
//  2: long axis, half length       3: middle axis, half width      4: short axis, half thickness
//  5: centre, bounding radius      6: mean fibre direction, fading step (see FADE)      7: closed (0/1), tissue code, movement field, core (-1) or row of its rings (section.js)
export const PART = /* glsl */`
uniform sampler2D uPart, uEnds;
vec4 partData(int pid, int k){ return texelFetch(uPart, ivec2((pid & 31) * 8 + k, pid >> 5), 0); }
// A part that ends in the open dissolves there: 0 at the end, 1 a little way off. n: how many such places it has, at: a point of it at rest.
// Each is a ball round a point, or a plane through it within some distance of it. See PartStore.fade.
float ends(int pid, int n, vec3 at){ float f = 1.0;
  for (int k = 0; k < n; k++) { ivec2 q = ivec2((pid & 31) * 16 + k * 2, pid >> 5); vec4 a = texelFetch(uEnds, q, 0), b = texelFetch(uEnds, q + ivec2(1, 0), 0); vec3 d = at - a.xyz; float l = length(d); f *= b.w > 0.0 ? mix(smoothstep(0.0, 1.0, dot(d, b.xyz) / a.w), 1.0, smoothstep(0.8, 1.0, l / b.w)) : smoothstep(0.15, 1.0, l / a.w); }
  return f * f; } // squared: on a dark ground the eye still sees one part in a hundred
`;

// Movement. The page may hand createEngine its own version of these two; this one keeps everything still.
//  moved: where a resting point of a part goes      turned: how the tissue there is turned and stretched
const STILL = /* glsl */`
vec3 moved(int pid, vec3 p){ return p; }
mat3 turned(int pid, vec3 p){ return mat3(1.0); }`;

// One vertex stage for every pass that draws tissue, so depth, colour, shadow and pick always agree.
export const tissueVert = (move = STILL) => HEAD + PART + /* glsl */`
in vec3 position; in vec2 aNrm; in vec4 aFib; in vec4 aMisc; in vec3 aDel; in vec4 aDelN;
uniform mat4 uVP; uniform vec4 uClip;
invariant gl_Position;
int gPid; vec4 gState; vec3 gAt; // gAt: the point before any movement, finding included
${move}
vec3 place(){
  gPid = int(aMisc.z * 255.0 + 0.5) + int(aMisc.w * 255.0 + 0.5) * 256;
  gState = partData(gPid, 0);
  gAt = position + aDel * gState.y; vec3 p = moved(gPid, gAt);
  gl_Position = uVP * vec4(p, 1.0);
  return p;
}`;

// Dither pattern for fading parts. From sample to sample the threshold moves on by the part's own step. Two parts with the
// same step would keep the same offset at a pixel for good, and where they overlap their grain would never average out.
// step: what is after the point is the step. The whole number before it is the group: the same eight steps serve
// several groups, each running through the samples in an order of its own. Handed out by Pipeline.spread().
export const FADE = /* glsl */`
uniform sampler2D uBlue; uniform float uFrame;
float blueAt(ivec2 p, int k){ return texelFetch(uBlue, (p + ivec2(k * 23, k * 41)) & 63, 0).r; }
int shuffled(int n, int g){ int b = n >> 4, x = ((n & 15) ^ (b * 7 + g * 5)) & 15; x = (x * 5 + b + g * 3) & 15; x ^= x >> 2; x = (x * 13 + g) & 15; x ^= x >> 1; return b * 16 + x; }
bool faded(float opacity, float seed, float step_, vec2 px){
  if (opacity >= 0.999) return false; int g = int(step_), n = int(uFrame + 0.5); if (g > 0) n = shuffled(n, g);
  float t = texelFetch(uBlue, (ivec2(px) + ivec2(seed * 997.0, seed * 613.0)) & 63, 0).r;
  return fract(t + float(n) * fract(step_) + seed) >= opacity;
}`;

export const DEPTH = /* glsl */`
uniform sampler2D tDepth; uniform mat4 uInvVP; uniform vec2 uRes; uniform vec4 uNF; // near, far, cm per pixel at 1 cm, unused
float viewZ(float d){ return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
vec3 worldAt(vec2 px, float d){ vec4 h = uInvVP * vec4(px / uRes * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return h.xyz / h.w; }
`;
