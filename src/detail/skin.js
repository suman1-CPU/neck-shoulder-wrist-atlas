// skin.js: the skin of neck, chest, right shoulder, arm and hand with its nails, the fat beneath it, and the chest and back muscles of the left side, which are
// there only to fill the skin. Shapes: data/<body>/skin.*, made by tools/skin/build.py. The page shows whatever is marked `with: 'skin'`, and the fat, only while
// the skin is solid. The skin areas in the same file belong to src/findings/hand.js. All of it is normal anatomy, so there is one state only.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts } = await loadModel(dataUrl, undefined, 'skin'), own = [...parts].filter(([, { meta }]) => !meta.overlay);
  for (const [id, { meta, geometry }] of own) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, group: null }); // takes the place of the base part with the same id
  return { id: 'skin', partIds: own.map(([id]) => id) };
}
