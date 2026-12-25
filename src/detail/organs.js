// organs.js: windpipe, voice box, throat, gullet and thyroid gland, with hyoid bone, cartilages and strap muscles in front of them. Shapes: data/<body>/organs.*, made by tools/organs/build.py.
// All of it is normal anatomy, so there is one state only. The new parts carry the region `organs`: a view hides them with 'region:organs': 0, a cut face still shows them.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts } = await loadModel(dataUrl, undefined, 'organs');
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, group: null }); // takes the place of the base part with the same id
  return { id: 'organs', partIds: [...parts.keys()] };
}
