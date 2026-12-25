// muscles.js: the muscles close to the neck vertebrae in their natural size: splenius, semispinalis, multifidus, longissimus and iliocostalis at the back, levator scapulae at the side,
// longus colli and longus capitis in front, and sternocleidomastoid with the shallow bed of the internal jugular vein. Shapes: data/<body>/muscles.*, made by tools/muscles/.
// All of it is normal anatomy, so there is one state only.
export async function build({ engine, loadModel, dataUrl }) {
  const { parts } = await loadModel(dataUrl, undefined, 'muscles');
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, group: null }); // takes the place of the base part with the same id
  return { id: 'muscles', partIds: [...parts.keys()] };
}
