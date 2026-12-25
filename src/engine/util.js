// util.js: small helpers shared by the engine files.
import * as THREE from 'three';

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => (t === 1 ? b : a + (b - a) * t); // lands exactly on b
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// Low-discrepancy sequences: every new sample lands in the largest gap left by the ones before it.
export const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const G2 = 1.32471795724474602596, A1 = 1 / G2, A2 = 1 / (G2 * G2);
export const r2 = i => [(0.5 + A1 * i) % 1, (0.5 + A2 * i) % 1];
const G4 = 1.16730397826141868426; // plastic-number relative for four dimensions
export const r4 = i => [1, 2, 3, 4].map(k => (0.5 + i / G4 ** k) % 1);

const vert = /* glsl */`precision highp float;
in vec3 position; out vec2 vUv;
void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export function passMaterial(fragmentShader, uniforms, extra = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader, uniforms,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...extra
  });
}

// Draws one screen-covering triangle with a given material.
export class Screen {
  constructor(renderer) {
    this.renderer = renderer;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(g); this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = false; this.scene.add(this.mesh);
    this.camera = new THREE.Camera();
  }
  draw(material, target = null, layer = 0) {
    this.mesh.material = material;
    this.renderer.setRenderTarget(target, layer);
    this.renderer.render(this.scene, this.camera);
  }
  dispose() { this.mesh.geometry.dispose(); }
}

export function makeTarget(w, h, { count = 1, type = THREE.HalfFloatType, format = THREE.RGBAFormat, filter = THREE.NearestFilter, depth = null, types, formats } = {}) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    count, type, format, minFilter: filter, magFilter: filter, generateMipmaps: false,
    depthBuffer: !!depth, stencilBuffer: depth === 'stencil', colorSpace: THREE.NoColorSpace
  });
  rt.textures.forEach((t, i) => { if (types) t.type = types[i]; if (formats) t.format = formats[i]; });
  if (depth) {
    const d = depth === 'stencil'
      ? new THREE.DepthTexture(w, h, THREE.UnsignedInt248Type)
      : new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    d.format = depth === 'stencil' ? THREE.DepthStencilFormat : THREE.DepthFormat;
    d.minFilter = d.magFilter = THREE.NearestFilter; rt.depthTexture = d;
  }
  return rt;
}

// Limit drawing to the lower-left part of a target, so the working size can change without new memory.
export function setArea(rt, w, h) { rt.viewport.set(0, 0, w, h); rt.scissor.set(0, 0, w, h); rt.scissorTest = true; }

// Deletes programs once the browser has noticed that they were built (0x91B1 asks for that without waiting). Deleted earlier, each one
// gives a warning in Chrome. It happens when a page is left right after it was opened.
export function bury(gl, programs) { const rest = programs.filter(p => { if (!gl.isContextLost() && !gl.getProgramParameter(p, 0x91B1)) return true; gl.deleteProgram(p); return false; }); if (rest.length) setTimeout(bury, 60, gl, rest); }
