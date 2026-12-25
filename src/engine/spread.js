// spread.js: the numbers that take the place of chance in the finished picture. Every sample needs about twenty: where in the
// pixel, which light, which way the light bounces, and so on. Scrambled Sobol points fill the range far more evenly than chance,
// also two, three and four at a time, so the same number of samples leaves less grain. Each block of four is shuffled by itself,
// so the blocks do not follow each other. (B. Burley 2020, Practical Hash-based Owen Scrambling; mixing by Laine and Karras.)
const flip = x => { x = (x << 16) | (x >>> 16); x = ((x & 0x00ff00ff) << 8) | ((x >>> 8) & 0x00ff00ff); x = ((x & 0x0f0f0f0f) << 4) | ((x >>> 4) & 0x0f0f0f0f); x = ((x & 0x33333333) << 2) | ((x >>> 2) & 0x33333333); return (((x & 0x55555555) << 1) | ((x >>> 1) & 0x55555555)) >>> 0; };
const scramble = (x, seed) => { x = (flip(x) + seed) | 0; for (const k of [0x6c50b47c, 0xb82f1e52, 0xc7afe638, 0x8d22f6e6]) x ^= Math.imul(x, k); return flip(x >>> 0); };
const hash = (a, b) => { let h = Math.imul(a + 0x9e3779b9 | 0, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15 | 0, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); return (h ^ h >>> 15) >>> 0; };
const BITS = [[0, []], [0, [1]], [1, [1, 3]], [1, [1, 3, 1]]].map(([a, m], d) => {
  const v = [], s = m.length; for (let i = 0; i < 32; i++) { if (!d || i < s) { v.push(((d ? m[i] : 1) << 31 - i) >>> 0); continue; } let x = v[i - s] ^ (v[i - s] >>> s); for (let k = 1; k < s; k++) if (a >> s - 1 - k & 1) x ^= v[i - k]; v.push(x >>> 0); } return v; });
const SEED = 39; // the best of forty for the groups of numbers that are used together

/** Number `d` of sample `i`, 0 to 1. Numbers 4n to 4n + 3 belong together. */
export function spread(i, d) { const block = hash(SEED, d >> 2), at = scramble(i, block); let x = 0; for (let b = 0; b < 32; b++) if (at >>> b & 1) x ^= BITS[d & 3][b]; return scramble(x >>> 0, hash(block, d & 3)) / 4294967296; }

// Which number does what. 0-15 go to the shaders, where every pixel adds its own offset.
export const USE = { shadow: 0, bounce: 4, near: [7, 14], mirror: 8, soak: 12, pixel: 16, lens: 18, light: 20 };
