// Save what is on the stage as a picture. The engine draws the model only, so the names, the notes and the word "Illustration" are drawn on
// top here, where they stand on the stage. A caption goes underneath, and the slices can go in between.
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

const WIDE = 1640;   // px, the least width of a saved picture, on a phone too

/** `must` are the first words of a note that is folded on this screen. They stand on the picture, and the rest of the note in the caption. */
export async function makePicture({ scene, stage, labels, gauge, tags, must, caption, slices }) {
  const width = stage.clientWidth, height = stage.clientHeight, k = Math.max(2, WIDE / width, Math.min(3, 2400 / width));
  const css = getComputedStyle(document.documentElement), tone = name => css.getPropertyValue(`--${name}`).trim();
  // names and notes look as they do on this screen
  const look = getComputedStyle(stage.querySelector('.label')), size = parseFloat(look.fontSize), left = parseFloat(look.paddingLeft), top = parseFloat(look.paddingTop);
  let notes = place(tags, stage, left);

  const shot = await createImageBitmap(await scene.snapshot(Math.round(width * k), Math.round(height * k)));
  const strip = slices && await createImageBitmap(slices), low = strip ? Math.round(strip.height * width / strip.width) : 0;
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d'), face = i => `${i ? 400 : 600} ${i ? 15 : 17}px ${FONT}`;
  if (must) { c.font = `400 13px ${FONT}`; notes = !must.length ? [] : notes.map(note => { const name = must.join('. '), rows = wrap(c, name, note.w - 2 * left + 1); return { ...note, name, w: Math.max(...rows.map(row => c.measureText(row).width)) + 2 * left, h: rows.length * 16.25 + 2 * top + 1 }; }); }
  const lines = caption.flatMap((text, i) => { c.font = face(i); return wrap(c, text, width - 32).map(line => ({ line, font: face(i) })); });
  const foot = 20 + lines.length * 23;
  canvas.width = Math.round(width * k); canvas.height = Math.round((height + low + foot) * k);
  c.scale(k, k);
  c.fillStyle = tone('tray'); c.fillRect(0, 0, width, height + low + foot);
  c.drawImage(shot, 0, 0, width, height);
  if (strip) c.drawImage(strip, 0, height, width, low);
  c.lineJoin = c.lineCap = 'round'; c.textBaseline = 'middle';

  const trace = points => { c.beginPath(); points.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); };
  for (const label of labels) {
    c.strokeStyle = tone('tray'); c.globalAlpha = 0.55; c.lineWidth = 4; trace(label.path); c.globalAlpha = 1;
    c.strokeStyle = tone(label.tone); c.lineWidth = label.bar ? 1.25 : label.strong ? 2.25 : 1.5; trace(label.path);
    c.lineWidth = label.bar ? 2.75 : 2.25;
    if (label.bar) label.bar.forEach(trace); else { c.beginPath(); c.arc(label.x, label.y, 7, 0, Math.PI * 2); c.stroke(); }
  }
  /** Words on a flat plate, broken into lines as on the screen. */
  function plate({ px, py, w, h, name, note, strong, tone: line }) {
    c.fillStyle = tone('tray'); c.beginPath(); c.roundRect(px, py, w, h, 6); c.fill();
    if (strong) { c.fillStyle = tone(line); c.beginPath(); c.roundRect(px, py + h - 3, w, 3, [0, 0, 6, 6]); c.fill(); }
    let y = py + top;
    const write = (text, px16, colour, weight) => { c.font = `${weight} ${px16}px ${FONT}`; c.fillStyle = tone(colour); for (const line of wrap(c, text, w - 2 * left + 1)) { c.fillText(line, px + left, y + px16 * 0.625); y += px16 * 1.25; } };
    write(name, size, 'text', strong ? 600 : 400);
    if (note) write(note, 13, 'quiet', 400);
  }
  compass(gauge); labels.forEach(plate); notes.forEach(plate);

  /** Which side is which, and the scale, where they stand on the stage. */
  function compass({ plate: { x, y, w, h }, middle, bar, size, arms }) {
    c.fillStyle = tone('tray'); c.beginPath(); c.roundRect(x, y, w, h, 10); c.fill();
    c.lineWidth = 1.5; c.textAlign = 'center';
    for (const { end, at, text, far } of arms) {
      c.strokeStyle = c.fillStyle = tone(far ? 'quiet' : 'text'); trace([middle, end]);
      c.font = `400 13px ${FONT}`; c.fillText(text, ...at);
    }
    c.strokeStyle = c.fillStyle = tone('text'); trace([[bar.x, bar.y], [bar.x, bar.y + bar.h], [bar.x + bar.w, bar.y + bar.h], [bar.x + bar.w, bar.y]]);
    c.fillText(size.text, size.x + size.w / 2, size.y + size.h / 2); c.textAlign = 'left';
  }

  c.textBaseline = 'alphabetic'; c.fillStyle = tone('text');
  lines.forEach(({ line, font }, i) => { c.font = font; c.fillText(line, 16, height + low + 28 + i * 23); });
  shot.close(); strip?.close?.();
  return new Promise((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(new Error('The picture could not be made')), 'image/png'));
}

/** The notes keep their places next to each other and move up into the corner, because the row of sites above them is not in the picture. */
function place(tags, stage, edge) {
  const area = stage.getBoundingClientRect(), boxes = tags.map(node => node.getBoundingClientRect()), up = Math.min(...boxes.map(({ top }) => top)) - edge;
  return boxes.map(({ left, top, width, height }, i) => ({ px: left - area.left, py: top - up, w: width, h: height, name: tags[i].firstChild.textContent }));
}

function wrap(c, text, width) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (lines.at(-1) && c.measureText(longer).width > width) lines.push(word); else lines[lines.length - 1] = longer;
  }
  return lines;
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob), link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
