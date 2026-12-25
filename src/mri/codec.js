// codec.js: packs a volume of tissue labels into very few bytes, and unpacks it in the page.
//
// Neighbouring voxels are nearly always the same tissue, so each voxel is told as "same as this neighbour?", a yes or no
// whose likelihood is learnt from how its neighbours agree with one another. The yes and no answers go through a range coder.
// Packing (Node, tools/mri/build.mjs) and unpacking (the page's worker) share this file, so they cannot drift apart.

const ONE = 65536, TOP = 0xffffffff;

class Odds { // a likelihood for each situation, learnt quickly and slowly at once
  constructor(n) { this.a = new Uint16Array(n).fill(32768); this.b = new Uint16Array(n).fill(32768); }
  p(c) { const v = (this.a[c] + this.b[c]) >> 1; return v < 24 ? 24 : v > 65512 ? 65512 : v; }
  learn(c, bit) { if (bit) { this.a[c] += (65535 - this.a[c]) >> 4; this.b[c] += (65535 - this.b[c]) >> 7; } else { this.a[c] -= this.a[c] >> 4; this.b[c] -= this.b[c] >> 7; } }
}

class Writer {
  constructor() { this.lo = 0; this.hi = TOP; this.out = new Uint8Array(1 << 20); this.n = 0; }
  put(b) { if (this.n === this.out.length) { const o = new Uint8Array(this.out.length * 2); o.set(this.out); this.out = o; } this.out[this.n++] = b; }
  bit(bit, odds, c) {
    const mid = this.lo + Math.floor((this.hi - this.lo) * odds.p(c) / ONE); odds.learn(c, bit);
    if (bit) this.hi = mid; else this.lo = mid + 1;
    while (((this.lo ^ this.hi) & 0xff000000) === 0) { this.put(this.hi >>> 24); this.lo = (this.lo << 8) >>> 0; this.hi = ((this.hi << 8) | 255) >>> 0; }
    return bit;
  }
  end() { for (let i = 0; i < 4; i++) { this.put(this.lo >>> 24); this.lo = (this.lo << 8) >>> 0; } return this.out.slice(0, this.n); }
}

class Reader {
  constructor(bytes) { this.lo = 0; this.hi = TOP; this.from = bytes; this.n = 0; this.x = 0; for (let i = 0; i < 4; i++) this.x = ((this.x << 8) | this.next()) >>> 0; }
  next() { return this.n < this.from.length ? this.from[this.n++] : 0; }
  bit(_, odds, c) {
    const mid = this.lo + Math.floor((this.hi - this.lo) * odds.p(c) / ONE), bit = this.x <= mid ? 1 : 0; odds.learn(c, bit);
    if (bit) this.hi = mid; else this.lo = mid + 1;
    while (((this.lo ^ this.hi) & 0xff000000) === 0) { this.lo = (this.lo << 8) >>> 0; this.hi = ((this.hi << 8) | 255) >>> 0; this.x = ((this.x << 8) | this.next()) >>> 0; }
    return bit;
  }
}

/**
 * One pass over a box of voxels, writing or reading. `V` holds the labels (read when writing, filled when reading).
 * With `base`, the other state of the same body, a voxel is first compared with its twin there.
 */
function run(coder, V, [nx, ny, nz], base, reading) {
  const xy = nx * ny, first = new Odds(1 << 11), second = new Odds(1 << 11), third = new Odds(256), twin = new Odds(1 << 7), tree = new Odds(65536), out = 0;
  let v = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    const W = x ? V[v - 1] : out, N = y ? V[v - nx] : out, P = z ? V[v - xy] : out;
    if (base) {
      const c = (x && V[v - 1] !== base[v - 1] ? 1 : 0) | (y && V[v - nx] !== base[v - nx] ? 2 : 0) | (z && V[v - xy] !== base[v - xy] ? 4 : 0) | (x + 1 < nx && base[v + 1] !== base[v] ? 8 : 0) | (y + 1 < ny && base[v + nx] !== base[v] ? 16 : 0) | (z + 1 < nz && base[v + xy] !== base[v] ? 32 : 0) | (x && base[v - 1] !== base[v] ? 64 : 0);
      if (coder.bit(reading ? 0 : V[v] === base[v] ? 1 : 0, twin, c)) { V[v] = base[v]; continue; }
    }
    const E = y && x + 1 < nx ? V[v - nx + 1] : N, D = z && y + 1 < ny ? V[v - xy + nx] : P, F = z && x + 1 < nx ? V[v - xy + 1] : P, Q = x && y ? V[v - nx - 1] : W, R = z && y ? V[v - xy - nx] : P, U = z && x ? V[v - xy - 1] : P, WW = x > 1 ? V[v - 2] : W;
    // the likeliest neighbour first: the slice before, unless the two in this slice agree with each other against it
    let a = P, b = W, k = 0; if (W === N && W !== P) { a = W; b = P; k = 1; } else if (W === P) { b = N; k = 2; if (N === P) { b = F !== P ? F : D !== P ? D : E; k = 3; } } else if (N === P) k = 4;
    const c = k | (F === a ? 8 : 0) | (D === a ? 16 : 0) | (E === a ? 32 : 0) | (Q === a ? 64 : 0) | (R === a ? 128 : 0) | (U === a ? 256 : 0) | (WW === a ? 512 : 0) | (z > 1 && V[v - 2 * xy] === a ? 1024 : 0);
    const is = reading ? 0 : V[v];
    if (coder.bit(is === a ? 1 : 0, first, c)) { V[v] = a; continue; }
    if (b !== a && coder.bit(is === b ? 1 : 0, second, c)) { V[v] = b; continue; }
    let e = F !== a && F !== b ? F : D !== a && D !== b ? D : E !== a && E !== b ? E : N !== a && N !== b ? N : -1;
    if (e >= 0 && coder.bit(is === e ? 1 : 0, third, k)) { V[v] = e; continue; }
    let node = 1; for (let i = 7; i >= 0; i--) node = (node << 1) | coder.bit((is >> i) & 1, tree, node | (a << 8)); // a new label, spelt out
    V[v] = node & 255;
  }
}

export function pack(V, n, base = null) { const w = new Writer(); run(w, V, n, base, false); return w.end(); }
export function unpack(bytes, n, base = null) { const V = new Uint8Array(n[0] * n[1] * n[2]); run(new Reader(bytes), V, n, base, true); return V; }

/** A smooth field of bytes (a distance map): each value is told as its difference from a guess made from its neighbours. */
export function packField(V, n) { const w = new Writer(); field(w, V, n, false); return w.end(); }
export function unpackField(bytes, n) { const V = new Uint8Array(n[0] * n[1] * n[2]); field(new Reader(bytes), V, n, true); return V; }
function field(coder, V, [nx, ny, nz], reading) {
  const xy = nx * ny, zero = new Odds(64), sign = new Odds(3), more = new Odds(64 * 24), tail = new Odds(9); let v = 0, was = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, v++) {
    const at = (i, j, k) => (x < i || y < j || z < k ? 0 : V[v - i - nx * j - xy * k]);
    let g = !z && !y ? at(1, 0, 0) : !z && !x ? at(0, 1, 0) : !x && !y ? at(0, 0, 1) : !z ? at(1, 0, 0) + at(0, 1, 0) - at(1, 1, 0) : !y ? at(1, 0, 0) + at(0, 0, 1) - at(1, 0, 1) : !x ? at(0, 1, 0) + at(0, 0, 1) - at(0, 1, 1)
      : at(1, 0, 0) + at(0, 1, 0) + at(0, 0, 1) - at(1, 1, 0) - at(1, 0, 1) - at(0, 1, 1) + at(1, 1, 1);
    g = g < 0 ? 0 : g > 255 ? 255 : g; const edge = g === 0 ? 1 : g === 255 ? 2 : 0, c = Math.min(15, was) + 16 * edge;
    let d = reading ? 0 : V[v] - g, m = Math.abs(d);
    if (coder.bit(m === 0 ? 1 : 0, zero, c)) { V[v] = g; was = (was * 3) >> 2; continue; }
    const s = edge ? 0 : coder.bit(d < 0 ? 1 : 0, sign, 0); let size = 1;
    while (size < 24 && coder.bit(m > size ? 1 : 0, more, Math.min(63, c) * 24 + size)) size++;
    if (size === 24) { let far = 0; for (let i = 7; i >= 0; i--) far = (far << 1) | coder.bit(((m - 24) >> i) & 1, tail, i); size += far; }
    const down = edge === 2 || (edge === 0 && s); V[v] = g + (down ? -size : size); was = Math.min(15, ((was * 3) >> 2) + Math.min(size, 4));
  }
}
