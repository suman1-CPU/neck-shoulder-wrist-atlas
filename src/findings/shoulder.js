// shoulder.js: the right shoulder. Its shapes, views, cuts and labels come from data/<body>/shoulder.*, made by tools/shoulder/build.py.
// What the page says about them is in ledger.js.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts, info: { remove = [], views, show, cuts, anchors, measures, notes, extra } } = await loadModel(dataUrl, undefined, 'shoulder');
  for (const id of remove) engine.removePart(id);
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.look ?? meta.sys, closed: meta.closed, overlay: Boolean(meta.overlay), group: 'shoulder' });
  return { id: 'shoulder', partIds: [...parts.keys()], views, show, cuts, anchors, measures, notes, extra };
}
