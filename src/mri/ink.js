// ink.js: everything written on a slice. It is drawn into the picture itself, so it stays there when the picture is saved.
export const SIMULATED = 'Simulated from the 3D model, not a scan';   // on every slice, always
export const ILLUSTRATION = 'Illustration';                           // added while a change is shown, because no report gives its size

export const NAMES = { axial: 'Axial', sagittal: 'Sagittal', coronal: 'Coronal' }, KINDS = { t1: 'T1', t2: 'T2', pdfs: 'Fat-suppressed' };
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** The letters a radiologist expects at the edge of a picture: right, left, anterior, posterior, superior, inferior. Two letters where the slice runs at an angle. */
export function letters(d) {
  return [[Math.abs(d[0]), d[0] > 0 ? 'L' : 'R'], [Math.abs(d[1]), d[1] > 0 ? 'S' : 'I'], [Math.abs(d[2]), d[2] > 0 ? 'A' : 'P']].filter(([v]) => v > 0.45).sort((a, b) => b[0] - a[0]).map(([, l]) => l).join('');
}

/** The state of the model in words. */
export const amountWords = (a) => (a <= 0 ? 'Without findings' : a >= 1 ? 'With findings' : `${Math.round(a * 100)}% towards the findings`);

/**
 * Writes on one slice. `s` is canvas points per CSS pixel, `scale` canvas points per cm of the body.
 * `cross` is { at: [x, y], lines: [[dx, dy], ...] } in canvas points, or null. `edge` is the room the slider takes on the right, in CSS pixels.
 */
export function write(ctx, { x, y, w, h, s, scale, plane, u, v, kind, amount, level, cross, edge = 8 }) {
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.translate(x, y);
  if (cross) { // two thin lines that leave the crossing itself free
    const far = w + h, gap = 9 * s, draw = (style, width) => { ctx.strokeStyle = style; ctx.lineWidth = width; ctx.beginPath(); for (const [dx, dy] of cross.lines) for (const q of [1, -1]) { ctx.moveTo(cross.at[0] + dx * gap * q, cross.at[1] + dy * gap * q); ctx.lineTo(cross.at[0] + dx * far * q, cross.at[1] + dy * far * q); } ctx.stroke(); };
    draw('rgba(0,0,0,.34)', 3 * s); draw('rgba(236,244,240,.62)', s);
  }
  const small = w < 270 * s, size = (small ? 11 : 12) * s, pad = 8 * s, line = size * 1.36; ctx.lineJoin = 'round'; ctx.textBaseline = 'alphabetic';
  const text = (t, px, py, align = 'left', weight = 500, px2 = size) => { ctx.font = `${weight} ${px2}px ${FONT}`; ctx.textAlign = align; ctx.lineWidth = 3 * s; ctx.strokeStyle = 'rgba(0,0,0,.78)'; ctx.strokeText(t, px, py); ctx.fillStyle = '#eef3f1'; ctx.fillText(t, px, py); };
  text(NAMES[plane], pad, pad + size * 0.86, 'left', 650); if (level) text(level, pad, pad + size * 0.86 + line);
  text(KINDS[kind], w - pad, pad + size * 0.86, 'right', 650); text(amountWords(amount), w - pad, pad + size * 0.86 + line, 'right');
  const words = amount > 0 ? [ILLUSTRATION, SIMULATED] : [SIMULATED]; words.forEach((t, i) => text(t, pad, h - pad - (words.length - 1 - i) * line, 'left', t === ILLUSTRATION ? 650 : 500));
  // a bar for size, as long as it can be in about a third of the picture
  const mm = [50, 20, 10, 5, 2, 1].find((l) => l / 10 * scale <= Math.min(w * 0.3, 110 * s)) ?? 1, len = mm / 10 * scale, by = h - pad - line - 3 * s, bx = w - Math.max(edge, 8) * s;
  for (const [c, l] of [['rgba(0,0,0,.78)', 4 * s], ['#eef3f1', 1.5 * s]]) { ctx.strokeStyle = c; ctx.lineWidth = l; ctx.beginPath(); ctx.moveTo(bx - len, by - 3 * s); ctx.lineTo(bx - len, by + 3 * s); ctx.moveTo(bx - len, by); ctx.lineTo(bx, by); ctx.moveTo(bx, by - 3 * s); ctx.lineTo(bx, by + 3 * s); ctx.stroke(); }
  text(`${mm} mm`, bx - len / 2, by - 6 * s, 'center');
  const big = size * 1.12, neg = (d) => d.map((q) => -q), mid = h / 2 + big * 0.35;
  text(letters(neg(u)), pad, mid, 'left', 650, big); text(letters(u), w - Math.max(edge, 8) * s, mid, 'right', 650, big); text(letters(v), w / 2, pad + big * 0.86, 'center', 650, big); text(letters(neg(v)), w / 2, h - pad - words.length * line, 'center', 650, big);
  ctx.restore();
}
