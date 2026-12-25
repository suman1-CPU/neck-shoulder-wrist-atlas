// nerves.js: the nerves of the right arm from the neck to the wrist, the first stretch of the left ones, the scalene muscles, omohyoid and the front edge of
// trapezius beside them, and the arm muscles with their shallow grooves for nerves and vessels. Shapes: data/<body>/nerves.*, made by tools/nerves/build.mjs.
// All of it is normal anatomy, so there is one state only. A cut goes through the nerves as through everything else; a cut that leaves some of them whole names them itself (`spare`).
export async function build({ engine, loadModel, dataUrl }) {
  const { parts } = await loadModel(dataUrl, undefined, 'nerves');
  for (const [id, { meta, geometry }] of parts) engine.addPart({ id, geometry, tissue: meta.sys, closed: meta.closed, fades: meta.fades, group: null }); // takes the place of the base part with the same id. fades: where a nerve stops only because the model stops
  return { id: 'nerves', partIds: [...parts.keys()] };
}
