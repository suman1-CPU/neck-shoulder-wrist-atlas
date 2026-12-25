// greys.js: how bright each tissue is on the three kinds of picture, from 0 (black) to 255 (white).
// The order is always T1, T2, fat-suppressed proton density. `worn` is the look of the same tissue where a report describes a change.
// `fat` is the share of the brightness that comes from fat. `grain` and `rough` choose the fine texture and its strength.
// All of these are estimates for a simulated picture. Those of the neck were compared, as shares of the fat in the same picture,
// with published neck scans: PMC6745074, PMC3766194, PMC6291476 (T1), PMC11625174, PMC6291476, PMC8901165, PMC10461270,
// PMC2842176 (T2), and for the discs PMC3611065 and PMC5282844. No scan is part of this project.

export const KINDS = ['t1', 't2', 'pdfs'];

export const TISSUES = {
  air:          { grey: [0, 0, 0] },
  airway:       { grey: [3, 3, 3] },
  lung:         { grey: [12, 14, 12], grain: 'speckle', rough: 0.8 },
  skin:         { grey: [95, 70, 70] },
  fat:          { grey: [235, 230, 25], fat: 1, grain: 'fat', rough: 0.3 },
  septum:       { grey: [150, 125, 45], fat: 0.5 },                                  // the thin sheet of tissue that runs through the fat under the skin
  muscle:       { grey: [85, 35, 80], grain: 'muscle', rough: 1 },
  tongue:       { grey: [100, 60, 80], grain: 'muscle', rough: 2.2 },
  cortex:       { grey: [12, 8, 12] },
  marrow:       { grey: [152, 135, 45], fat: 0.7, grain: 'marrow', rough: 0.26 },     // vertebrae and ribs
  marrow_limb:  { grey: [225, 205, 35], fat: 0.95, grain: 'marrow', rough: 0.24 },   // shoulder, arm and wrist
  body_vein:    { grey: [112, 170, 110], fat: 0.2 },
  annulus:      { grey: [45, 14, 40] },
  disc:         { grey: [92, 120, 175], worn: [92, 60, 120], rim: [70, 24, 76], grain: 'speckle', rough: 0.12 },
  flavum:       { grey: [60, 45, 60], grain: 'speckle', rough: 0.2 },
  interspinous: { grey: [110, 95, 45], fat: 0.5, grain: 'muscle', rough: 2.4 },
  ligament:     { grey: [14, 10, 14] },
  facet:        { grey: [85, 95, 125] },
  dura:         { grey: [12, 8, 12] },
  csf:          { grey: [42, 245, 180], grain: 'speckle', rough: 0.04 },
  cord:         { grey: [88, 95, 140], grain: 'speckle', rough: 0.05 },
  cord_grey:    { grey: [86, 104, 146], grain: 'speckle', rough: 0.05 },           // the normal inner pattern of the cord, hardly brighter
  root:         { grey: [90, 100, 110] },
  ganglion:     { grey: [90, 115, 130] },
  nerve:        { grey: [90, 100, 110], grain: 'speckle', rough: 0.15 },
  plexus:       { grey: [120, 175, 110], fat: 0.4 },
  artery:       { grey: [8, 6, 20], grain: 'speckle', rough: 0.6 },
  vein:         { grey: [40, 45, 120], grain: 'speckle', rough: 0.35 },
  larynx:       { grey: [70, 48, 85], grain: 'speckle', rough: 0.3 },
  lining:       { grey: [85, 100, 115] },
  thyroid:      { grey: [98, 80, 150], grain: 'speckle', rough: 0.14 },             // hardly brighter than muscle on T1 (PMC6291476)
  salivary:     { grey: [150, 115, 95], fat: 0.35, grain: 'gland', rough: 0.3 },
  gullet:       { grey: [88, 58, 105], grain: 'speckle', rough: 0.3 },
  // shoulder
  tendon:       { grey: [12, 8, 12], worn: [70, 50, 95], grain: 'fibre', rough: 0.35 },
  labrum:       { grey: [12, 8, 12] },
  cartilage:    { grey: [100, 50, 105] },
  film:         { grey: [85, 105, 118] },                                            // a trace of joint fluid, thinner than a voxel
  fold:         { grey: [62, 42, 72], grain: 'speckle', rough: 0.2 },                // the joint's lining where it lies folded
  capsule:      { grey: [15, 10, 15], worn: [60, 45, 130] },
  chl:          { grey: [15, 10, 15], worn: [45, 30, 75] },                          // coracohumeral ligament
  interval:     { grey: [200, 192, 30], worn: [90, 70, 125], fat: 0.9, wornFat: 0, grain: 'fat', rough: 0.25 },
  ac_gap:       { grey: [85, 70, 100], worn: [60, 45, 80], grain: 'speckle', rough: 0.2 },
  // wrist
  retinaculum:  { grey: [12, 8, 12] },
  sheath:       { grey: [95, 95, 70], fat: 0.35 },                                   // the soft lining between the tendons
  median:       { grey: [90, 100, 110], worn: [90, 120, 117], grain: 'fibre', rough: 0.3 }
};

const GRAINS = { none: 0, muscle: 1, fat: 2, marrow: 3, speckle: 4, gland: 5, fibre: 6 };
const mix = (a, b, t) => a + (b - a) * t;

/** Three rows of four numbers per label for the picture maker: [water, fat, grain, roughness], [fibre direction, seed] and [may lie inside the sac]. Brightness runs from 0 to 1. */
export function table(labels, kind, axes) {
  const k = KINDS.indexOf(kind), T = new Float32Array(256 * 12);
  labels.forEach((l, i) => {
    const t = TISSUES[l.tissue]; if (!t) throw new Error('no grey for ' + l.tissue);
    const worn = l.worn ?? 0; let g = mix(t.grey[k], (t.worn ?? t.grey)[k], worn); if (t.rim) g = mix(t.rim[k], g, l.wet ?? 1);
    const f = mix(t.fat ?? 0, t.wornFat ?? t.fat ?? 0, worn), seed = l.tone ?? (i * 0.61803) % 1; if (t.grain === 'muscle') g *= 0.96 + 0.08 * seed; // no two muscles are quite alike
    T.set([g / 255 * (1 - f), g / 255 * f, GRAINS[t.grain ?? 'none'], t.rough ?? 0], i * 4);
    const d = l.dir ? axes.map((a) => a[0] * l.dir[0] + a[1] * l.dir[1] + a[2] * l.dir[2]) : [0, 1, 0], n = Math.hypot(...d) || 1; T.set([d[0] / n, d[1] / n, d[2] / n, seed], 1024 + i * 4); T[2048 + i * 4] = ['root', 'nerve', 'ganglion'].includes(l.tissue) ? 1 : 0;
  });
  return T;
}
export const fatGrey = (kind) => TISSUES.fat.grey[KINDS.indexOf(kind)] / 255;

/** The same greys for the cut face of the 3D model, by the engine's tissue names. */
export function cutGreys(kind) {
  const k = KINDS.indexOf(kind), of = (t, w) => TISSUES[t][w && TISSUES[t].worn ? 'worn' : 'grey'][k] / 255, two = (t) => ({ normal: of(t), affected: of(t, true) });
  return { bone: two('marrow'), cartilage: two('cartilage'), disc: two('disc'), muscle: two('muscle'), tendon: two('tendon'), ligament: two('chl'), capsule: two('capsule'), retinaculum: two('retinaculum'), bursa: two('fat'), nerve: two('median'), cord: two('cord'), dura: { normal: of('csf'), affected: of('csf') }, artery: two('artery'), vein: two('vein'), fat: two('fat'), skin: two('skin'), gland: two('thyroid'), mucosa: two('lining') };
}
