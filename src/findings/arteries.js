// arteries.js: the arteries of the arm with the veins beside them. Their shapes, views, cuts, labels and measured lines come from data/<body>/arteries.*, made by tools/arteries/build.mjs.
// What the page says about them is in ledger.js.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts, info: { views, show, tints, cuts, anchors, measures, notes, extra } } = await loadModel(dataUrl, undefined, 'arteries');
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, overlay: Boolean(meta.overlay), group: null });
  return { id: 'arteries', partIds: [...parts.keys()], views, show, tints, cuts, anchors, measures, notes, extra };
}
