// Where to look before a site brings its own views, and where its marker sits. All of it is read off the base anatomy each time
// the page opens, so it still fits if the model's body changes. `mark` is the marker, `on` the part it goes with, and `side` the side on which
// its name has empty space next to the whole arm. A place is a share of the way across a named part, and
// distances are shares of the length of the upper arm bone.
/** The view of the whole arm, which the page also opens on: which way it looks, and how far off it is in lengths of the arm from the neck to the
    fingertips. Both are the same on every screen. Only the lens follows the screen. */
export const OPENING = { from: [-0.3, 0.04, 1], far: 2.96 };
const BARE = { 'sys:skin': 0, 'sys:fat': 0, extensor_retinaculum_r: 0.5 };
const join = boxes => boxes.reduce(([lo, hi], [a, b]) => [lo.map((v, i) => Math.min(v, a[i])), hi.map((v, i) => Math.max(v, b[i]))]);
/** A point in a box, 0 to 1 from right to left, from the foot end to the head end, and from back to front. */
const at = ([lo, hi], x = 0.5, y = 0.5, z = 0.5) => [x, y, z].map((k, i) => lo[i] + (hi[i] - lo[i]) * k);

export function placesIn(parts) {
  const all = [...parts.values()].filter(({ bbox }) => bbox);
  /** The box round some parts. If this model has none of them, the box round everything. */
  const box = (...ids) => { const some = ids.map(id => parts.get(id)?.bbox).filter(Boolean); return join(some.length ? some : all.map(({ bbox }) => bbox)); };
  const bones = all.filter(({ sys, side, region }) => sys === 'bone' && side !== 'L' && (region.includes('neck') || !region.includes('trunk')));
  const arm = bones.length ? join(bones.map(({ bbox }) => bbox)) : box();

  const upper = box('humerus_r'), rod = upper[1][1] - upper[0][1], share = (...k) => k.map(v => v * rod);
  const spine = at(box('c7')), neck = box('c3', 'c4', 'c5', 'c6', 'c7'), band = box('flexor_retinaculum_r'), tall = neck[1][1] - neck[0][1];
  const hand = box('metacarpal_1_r', 'metacarpal_5_r', 'phalanx_1_dist_r', 'phalanx_2_dist_r', 'phalanx_3_dist_r', 'phalanx_5_dist_r');

  // The hand hangs well to the side of the body, so the middle of the picture lies nearer to the arm than to the ribs. That keeps the hand clear of
  // the directions in the corner of a phone, and the ribs clear of the tools on a computer.
  const long = arm[1][1] - arm[0][1], whole = { target: [arm[0][0] + 0.19 * long, arm[0][1] + 0.48 * long, at(upper)[2]], from: OPENING.from, far: OPENING.far * long, show: BARE };

  return {
    whole, opening: whole,   // tools/first.mjs asks for the opening view by this name
    neck: { side: 'right', mark: at(box('disc_c6_c7'), 0.3, 0.6, 1), on: 'disc_c6_c7', target: at(neck), from: [-0.8, 0.16, 1], extent: [0.85 * tall, 0.85 * tall], show: { ...BARE, 'sys:muscle': 0, 'sys:vein': 0, 'sys:artery': 0.2 } },
    shoulder: { side: 'left', mark: at(upper, 0.8, 0.93, 0.6), on: 'humerus_r', target: at(upper, 1, 0.88, 0.3), from: [-0.75, 0.25, 1], extent: share(0.28, 0.26), show: BARE },
    wrist: { side: 'right', mark: at(band, 0.5, 0.5, 1), on: 'flexor_retinaculum_r', target: at(band, 0.6, 0.4, 0.3), from: [-0.2, 0.12, 1], extent: share(0.165, 0.18), show: { ...BARE, 'sys:muscle': 0.2, 'sys:vein': 0 } },
    arteries: { side: 'left', mark: at(box('brachial_artery_r')), on: 'brachial_artery_r', box: arm, from: [-0.3, 0.04, 1], show: { ...BARE, 'sys:muscle': 0, 'sys:vein': 0, 'sys:nerve': 0.2 } },
    hand: { side: 'right', mark: at(box('phalanx_5_prox_r'), 0.5, 0.4, 1), on: 'phalanx_5_prox_r', target: at(hand), from: [-0.1, 0.06, 1], extent: share(0.23, 0.31), show: {} }
  };
}
