// looks.js: how each region is scanned. Lengths in cm. `coil` and `coilBox` place the brightest spot and how fast it fades,
// from the corner of the box. `band` darkens the front of the throat on side views, as scanners do to hide swallowing.
export const LOOKS = {
  neck: { pixel: 0.06, thick: 0.3, samples: 40, noise: 0.017, fall: 1.3, coil: [8, 6, 4], coilBox: [12, 14, 9], shift: [0, 0.45], band: [0, 1, 11.2, 0.5], t1: { noise: 0.016 }, pdfs: { noise: 0.02 } },
  shoulder: { pixel: 0.05, thick: 0.3, samples: 36, noise: 0.018, fall: 0.5, coil: [7.5, 9, 9], coilBox: [9, 9, 9], shift: [0.4, 0] },
  wrist: { pixel: 0.035, thick: 0.25, samples: 36, noise: 0.018, fall: 0.35, coil: [4, 4, 4], coilBox: [6, 9, 6], shift: [0.35, 0] }
};
