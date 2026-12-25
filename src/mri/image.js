// image.js: turns a labelled volume into pictures that look like scan slices. Everything here is simulated.
//
// Three steps, all on the graphics chip:
//   1. gather: each picture point averages many samples through a slice about 3 mm thick, water and fat kept apart;
//   2. finish: slight blur, fat shifted a little against water, uneven coil brightness, fine noise;
//   3. show: enlarge smoothly and apply brightness and contrast.
// Step 1 and 2 run when a slice moves. Changing the contrast or the zoom only repeats step 3.

const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;

const GATHER = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D; precision highp usampler3D;
uniform usampler3D tA, tB; uniform sampler3D tCanal, tNoise; uniform sampler2D tTable;
uniform vec3 uMid, uU, uV, uN;      // middle of the picture and its axes, cm from the corner of the box
uniform vec2 uSize, uDots;          // width and height in cm, picture points
uniform float uThick, uCell, uAmount, uFat; uniform ivec3 uN3; uniform int uSamples;
uniform vec3 uCanalLo, uCanalSize; uniform float uCanal, uSkin; uniform ivec4 uKeys; // labels: csf, cord, inner cord, fat
in vec2 uv; out vec4 o;
uvec3 mixer(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 rnd(uvec3 v) { return vec3(mixer(v) >> 8u) / 16777216.; }
float n1(vec3 q, float cell, float s) { return texture(tNoise, q / (cell * 16.) + s).r; }
float n2(vec3 q, float cell, float s) { return texture(tNoise, q / (cell * 16.) + s).g; }
void main() {
  ivec2 dot2 = ivec2(gl_FragCoord.xy); vec3 mid = uMid + uU * (uv.x - .5) * uSize.x + uV * (uv.y - .5) * uSize.y; vec2 step2 = uSize / uDots;
  vec3 shift = rnd(uvec3(dot2, 7u)); vec2 sum = vec2(0.); float body = 0.;
  for (int i = 0; i < uSamples; i++) {
    vec3 r = fract(shift + float(i) * vec3(.8191725, .6710436, .5497005)), w = rnd(uvec3(dot2, 64 + i)) - .5;
    vec3 q = mid + uU * (r.x - .5) * step2.x * 1.1 + uV * (r.y - .5) * step2.y * 1.1 + uN * (r.z - .5) * uThick;
    ivec3 c = ivec3(floor(q / uCell + w));
    if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, uN3))) continue;
    bool other = (float(i) + .5) < uAmount * float(uSamples); int l = int(other ? texelFetch(tB, c, 0).r : texelFetch(tA, c, 0).r);
    vec4 a; bool line = false; vec3 p = q - uN * (r.z - .5) * uThick * .7; // the fine texture runs a little through the slice, or its thickness would wipe it out
    if (uCanal > .5) {                 // the cord and its sac come from distances, so that thin lines stay whole
      vec3 f = (q - uCanalLo) / uCanalSize;
      if (all(greaterThan(f, vec3(0.))) && all(lessThan(f, vec3(1.)))) {
        vec4 s = (texture(tCanal, f) * 255. - 128.) / 420.; float sac = other ? s.b : s.g; bool soft = l == uKeys.x || l == uKeys.y || l == uKeys.z;
        if (s.r > 0.) { if (l != uKeys.z) l = uKeys.y; } else if (sac > 0.) { if (texelFetch(tTable, ivec2(l, 2), 0).r < .5) l = uKeys.x; }
        else if (sac > -.04 && texelFetch(tTable, ivec2(l, 2), 0).r < .5) line = true; else if (soft) l = uKeys.w;
      }
    }
    if (l == 0) continue;
    body += 1.; if (line) { sum.x += .04; continue; }
    a = texelFetch(tTable, ivec2(l, 0), 0); vec4 b = texelFetch(tTable, ivec2(l, 1), 0); float water = a.x, fat = a.y, k = a.w; int g = int(a.z + .5);
    if (g == 1) {                      // muscle: thin streaks of fat along the fibres
      float al = dot(q, b.xyz); vec3 ac = q - b.xyz * al, s = ac / (.17 * 16.) + b.xyz * al / (1.9 * 16.);
      float t = texture(tNoise, s + b.w).r, u = texture(tNoise, s * .43 + b.w + .37).g, streak = smoothstep(.60, .78, t * .7 + u * .42) * .34 * k;
      water *= (1. + .22 * (u - .5)) * (1. - streak); fat += uFat * streak * .8;
    } else if (g == 2) {               // fat: a few long, faint strands, never a net
      float s1 = abs(texture(tNoise, p / (2.7 * 16.) + .13).b - .5), g1 = texture(tNoise, p / (1.6 * 16.) + .31).a, s2 = abs(texture(tNoise, p.zxy / (2.0 * 16.) + .57).g - .5), g2 = texture(tNoise, p.yzx / (1.3 * 16.) + .77).r;
      float s = max(smoothstep(.016, .0, s1) * smoothstep(.46, .60, g1), .75 * smoothstep(.018, .0, s2) * smoothstep(.50, .64, g2)); fat *= 1. - .8 * k * s - .16 * k * (g1 - .5) - .12 * (n2(p, 2.4, .2) - .5);
    } else if (g == 3) {               // marrow: a fine sponge over slow unevenness
      float t = (n1(p, .13, .1) - .5) * 1.5 + (n2(p, .3, .4) - .5) * .9 + (n2(p, 1.3, .6) - .5) * 1.1; water *= 1. + k * t; fat *= 1. + k * t;
    } else if (g == 4) { float t = n1(q, .22, b.w) - .5 + .6 * (n2(q, .6, b.w) - .5); water *= 1. + 2. * k * t; fat *= 1. + 2. * k * t; }
    else if (g == 5) { float t = n1(q, .2, .3); water *= 1. + k * (t - .5); fat *= 1. + 3. * k * (t - .4); }
    else if (g == 6) { float al = dot(q, b.xyz); float t = texture(tNoise, (q - b.xyz * al) / (.1 * 16.) + b.xyz * al / (1.6 * 16.)).r - .5; water *= 1. + 1.6 * k * t; }
    sum += vec2(max(water, 0.), max(fat, 0.));
  }
  o = vec4(sum / float(uSamples), body / float(uSamples), 1.);
}`;

const FINISH = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D tIn; uniform vec2 uDots, uSize; uniform vec3 uMid, uU, uV, uCoil, uCoilBox; uniform vec4 uBand; uniform vec2 uShift; uniform float uNoise, uFall; uniform int uSeed;
in vec2 uv; out vec4 o;
uvec3 mixer(uvec3 v) { v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
void main() {
  vec2 d = 1. / uDots; float w = 0., f = 0., total = 0.;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {   // a soft point with a slight dark rim, as a scanner leaves it
    float r = float(x * x + y * y), k = exp(-r / .62) - .055 * exp(-r / 2.6); vec2 at = uv + vec2(x, y) * d;
    w += k * texture(tIn, at).r; f += k * texture(tIn, at + uShift * d).g; total += k;
  }
  float s = max(0., (w + f) / total); vec3 q = uMid + uU * (uv.x - .5) * uSize.x + uV * (uv.y - .5) * uSize.y, e = (q - uCoil) / uCoilBox;
  float coil = mix(1., 1.1 / (1. + .62 * dot(e, e)), uFall); s *= coil;
  if (uBand.w > 0.) s *= mix(1., uBand.w, smoothstep(uBand.z, uBand.z + .9, dot(vec3(0., uBand.xy), q)));
  uvec3 h = mixer(uvec3(ivec3(gl_FragCoord.xy, uSeed))); vec3 u = (vec3(h >> 8u) + .5) / 16777216.;
  vec2 g = sqrt(-2. * log(u.x)) * vec2(cos(6.2831853 * u.y), sin(6.2831853 * u.y)) * uNoise;
  o = vec4(length(vec2(s + g.x, g.y)), 0., 0., 1.);
}`;

const SHOW = `#version 300 es
precision highp float;
uniform sampler2D tIn; uniform vec2 uDots, uPan; uniform vec2 uScale; uniform vec2 uWindow; // black point, white point
in vec2 uv; out vec4 o;
vec4 w4(float t) { float a = t * t, b = a * t; return vec4(-.5 * b + a - .5 * t, 1.5 * b - 2.5 * a + 1., -1.5 * b + 2. * a + .5 * t, .5 * b - .5 * a); }
void main() {
  vec2 at = (uv - .5) * uScale + .5 + uPan; if (any(lessThan(at, vec2(0.))) || any(greaterThan(at, vec2(1.)))) { o = vec4(0., 0., 0., 1.); return; }
  vec2 x = at * uDots - .5, i = floor(x); vec4 a = w4(x.x - i.x), b = w4(x.y - i.y); float s = 0.;
  for (int v = 0; v < 4; v++) for (int u = 0; u < 4; u++) s += a[u] * b[v] * texelFetch(tIn, clamp(ivec2(i) + ivec2(u - 1, v - 1), ivec2(0), ivec2(uDots) - 1), 0).r;
  o = vec4(vec3(clamp((s - uWindow.x) / (uWindow.y - uWindow.x), 0., 1.)), 1.);
}`;

export class Scanner {
  constructor() {
    const c = this.canvas = document.createElement('canvas'), gl = this.gl = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 is needed for the slices');
    this.half = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')); this.limit = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE);
    const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.gather = this.program(GATHER); this.finish = this.program(FINISH); this.show = this.program(SHOW); this.noise = this.texture3(gl.RGBA8, 64, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, noiseBlock(64), gl.LINEAR, gl.REPEAT);
    this.targets = {}; this.region = null;
  }
  program(frag) {
    const gl = this.gl, p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const at = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(p, i); at[u.name] = { where: gl.getUniformLocation(p, u.name), type: u.type }; }
    return { p, set: (o) => { gl.useProgram(p); for (const k in o) { const u = at[k]; if (!u) continue; const v = o[k]; switch (u.type) { case gl.FLOAT: gl.uniform1f(u.where, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(u.where, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(u.where, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(u.where, v); break; case gl.INT: gl.uniform1i(u.where, v); break; case gl.INT_VEC3: gl.uniform3iv(u.where, v); break; case gl.INT_VEC4: gl.uniform4iv(u.where, v); break; default: gl.uniform1i(u.where, v); } } } };
  }
  texture3(inner, w, h, d, format, type, data, filter, wrap) {
    const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_3D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texStorage3D(gl.TEXTURE_3D, 1, inner, w, h, d);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap], [gl.TEXTURE_WRAP_R, wrap]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    if (data) { const per = data.length / d, rows = Math.max(1, Math.floor(4e6 / per)); for (let z = 0; z < d; z += rows) { const n = Math.min(rows, d - z); gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, z, w, h, n, format, type, data, z * per); } }
    return t;
  }
  target(name, w, h) {
    const gl = this.gl, was = this.targets[name]; if (was && was.w === w && was.h === h) return was; if (was) { gl.deleteTexture(was.t); gl.deleteFramebuffer(was.f); }
    const t = gl.createTexture(), f = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, this.half ? gl.RGBA16F : gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return this.targets[name] = { t, f, w, h };
  }
  bind(list) { const gl = this.gl; list.forEach(([kind, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(kind, t); }); }

  /** Takes a region as the worker delivers it. */
  load(region) {
    const gl = this.gl, { n, normal, other, canal } = region; this.unload();
    const block = (data) => this.texture3(gl.R8UI, n[0], n[1], n[2], gl.RED_INTEGER, gl.UNSIGNED_BYTE, data, gl.NEAREST, gl.CLAMP_TO_EDGE);
    this.A = block(normal); this.B = other ? block(other) : this.A;
    this.canal = canal ? this.texture3(gl.RGBA8, canal.n[0], canal.n[1], canal.n[2], gl.RGBA, gl.UNSIGNED_BYTE, canal.data, gl.LINEAR, gl.CLAMP_TO_EDGE) : null;
    this.region = region; this.kind = null;
  }
  unload() { const gl = this.gl; for (const t of new Set([this.A, this.B, this.canal])) if (t) gl.deleteTexture(t); this.A = this.B = this.canal = null; this.region = null; }

  /** Rows of numbers per label for this kind of picture. */
  setKind(kind, rows, fat) {
    const gl = this.gl; if (this.table) gl.deleteTexture(this.table); this.table = gl.createTexture(); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, this.table); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 256, 3); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 3, gl.RGBA, gl.FLOAT, rows);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); this.kind = kind; this.fat = fat;
  }

  /** Steps 1 and 2 for one of the three slices, through point q (cm from the corner of the box). Each plane has its right, its up, the way to the viewer, a middle and a size. */
  scan(name, q, { amount = 0, look }) {
    const gl = this.gl, r = this.region, p = r.planes[name], size = [p.w, p.h], dots = size.map((s) => Math.round(s / look.pixel)), deep = p.n.reduce((s, v, a) => s + v * (q[a] - p.mid[a]), 0), mid = p.mid.map((v, a) => v + p.n[a] * deep);
    const a = this.target(name + '_a', ...dots), b = this.target(name + '_b', ...dots), c = r.canal;
    gl.disable(gl.BLEND); this.bind([[gl.TEXTURE_3D, this.A], [gl.TEXTURE_3D, this.B], [gl.TEXTURE_3D, this.canal ?? this.noise], [gl.TEXTURE_3D, this.noise], [gl.TEXTURE_2D, this.table]]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, a.f); gl.viewport(0, 0, a.w, a.h);
    this.gather.set({ tA: 0, tB: 1, tCanal: 2, tNoise: 3, tTable: 4, uMid: mid, uU: p.u, uV: p.v, uN: p.n, uSize: size, uDots: dots, uThick: look.thick, uCell: r.h, uAmount: amount, uFat: this.fat, uN3: r.n, uSamples: look.samples, uCanal: c ? 1 : 0, uCanalLo: c ? c.lo : [0, 0, 0], uCanalSize: c ? c.n.map((v) => v * c.h) : [1, 1, 1], uKeys: r.keys });
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.bind([[gl.TEXTURE_2D, a.t]]); gl.bindFramebuffer(gl.FRAMEBUFFER, b.f);
    this.finish.set({ tIn: 0, uDots: dots, uSize: size, uMid: mid, uU: p.u, uV: p.v, uCoil: look.coil, uCoilBox: look.coilBox, uFall: look.fall, uBand: name === 'sagittal' && look.band ? look.band : [0, 0, 0, 0], uShift: look.shift ?? [0.5, 0], uNoise: look.noise, uSeed: Math.round(deep * 50) + 4096 * name.length });
    gl.drawArrays(gl.TRIANGLES, 0, 3); b.size = size; return b;
  }

  /** Step 3: draws a finished slice into a 2D canvas. `cm` is how much of the body the longer way of the box covers. */
  draw(name, ctx, x, y, w, h, { zoom = 1, pan = [0, 0], black = 0, white = 1 }) {
    const gl = this.gl, b = this.targets[name + '_b'], c = this.canvas; if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
    const fit = Math.min(w / b.size[0], h / b.size[1]) * zoom, scale = [w / (fit * b.size[0]), h / (fit * b.size[1])];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, c.height - h, w, h); this.bind([[gl.TEXTURE_2D, b.t]]);
    this.show.set({ tIn: 0, uDots: [b.w, b.h], uScale: scale, uPan: pan, uWindow: [black, white] }); gl.drawArrays(gl.TRIANGLES, 0, 3);
    ctx.drawImage(c, 0, 0, w, h, x, y, w, h); return fit; // canvas points per cm
  }
  dispose() { this.unload(); const gl = this.gl; for (const k in this.targets) { gl.deleteTexture(this.targets[k].t); gl.deleteFramebuffer(this.targets[k].f); } gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

/** A block of smooth noise that repeats without a seam: four different fields, each with 16 bumps along a side. */
function noiseBlock(n) {
  const out = new Uint8Array(n * n * n * 4), cells = 16, step = n / cells, ease = (t) => t * t * t * (t * (t * 6 - 15) + 10); let seed = 20431; const next = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 3266489917 | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296; };
  for (let c = 0; c < 4; c++) {
    const G = Array.from({ length: cells ** 3 }, () => { let x, y, z, l; do { x = next() * 2 - 1; y = next() * 2 - 1; z = next() * 2 - 1; l = Math.hypot(x, y, z); } while (l > 1 || l < 0.05); return [x / l, y / l, z / l]; }), g = (i, j, k) => G[(i % cells) + cells * ((j % cells) + cells * (k % cells))];
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const fx = (x + 0.5) / step, fy = (y + 0.5) / step, fz = (z + 0.5) / step, i = fx | 0, j = fy | 0, k = fz | 0, a = fx - i, b = fy - j, d = fz - k, u = ease(a), v = ease(b), w = ease(d), h = (p, q, r) => { const e = g(i + p, j + q, k + r); return e[0] * (a - p) + e[1] * (b - q) + e[2] * (d - r); }, m = (s, t, f) => s + (t - s) * f;
      const s = m(m(m(h(0, 0, 0), h(1, 0, 0), u), m(h(0, 1, 0), h(1, 1, 0), u), v), m(m(h(0, 0, 1), h(1, 0, 1), u), m(h(0, 1, 1), h(1, 1, 1), u), v), w); out[(x + n * (y + n * z)) * 4 + c] = Math.max(0, Math.min(255, 127.5 + s * 175));
    }
  }
  return out;
}
