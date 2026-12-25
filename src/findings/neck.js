// neck.js: the neck. Its shapes, views, cuts, labels and measured lines come from data/<body>/neck.*, made by tools/neck/build.py.
// What the page says about them is in ledger.js.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts, info: { views, show, cuts, anchors, measures, notes, extra } } = await loadModel(dataUrl, undefined, 'neck');
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, overlay: Boolean(meta.overlay), fades: meta.fades, group: 'neck' });
  return { id: 'neck', partIds: [...parts.keys()], views, show, cuts, anchors, measures, notes, extra };
}
