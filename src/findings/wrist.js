// wrist.js: the right wrist and the palm. Its shapes, views, cuts and labels come from data/<body>/wrist.*, made by tools/wrist/build.mjs.
// What the page says about them is in ledger.js.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts, info: { remove = [], views, show, tints, cuts, anchors, measures, notes, extra } } = await loadModel(dataUrl, undefined, 'wrist');
  for (const id of remove) engine.removePart(id);
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, overlay: Boolean(meta.overlay), ...(meta.on ? { on: meta.on } : {}), group: 'wrist' });
  return { id: 'wrist', partIds: [...parts.keys()], views, show, tints, cuts, anchors, measures, notes, extra };
}
