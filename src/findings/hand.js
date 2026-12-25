// hand.js: the site "Tingling". The areas lie on the skin as soft stains and have no colour until the page asks for them. Their shapes, colours, views and labels
// come from data/<body>/skin.*, made by tools/skin/zones.py. What the page says about them is in ledger.js. The marked area of the tingling is an illustration, and it is
// drawn differently from the areas of nerves and roots, because no report says what causes it.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts, info: { views, show, cuts, anchors, measures, notes, extra, zones } } = await loadModel(dataUrl, undefined, 'skin'), own = [...parts].filter(([, { meta }]) => meta.overlay);
  for (const [id, { meta, geometry }] of own) engine.addPart({ id, geometry, tissue: meta.sys, overlay: true, group: null });
  return {
    id: 'hand', partIds: own.map(([id]) => id), views, show, cuts, anchors, measures, notes, extra,
    zones: zones.map(({ id, label, part, tint, strength }) => ({ id, label, set: on => engine.setTint(part, on ? tint : null, on ? strength : 0, 300) }))
  };
}
