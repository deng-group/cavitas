/** Follow one atom through the run: its positions in Å, each step taken the short way round the cell. */
async function unwrapped(run, site) {
  const points = [];
  const frames = [];
  let before = null;
  let point = [0, 0, 0];
  for (let frame = 0; frame < run.frames; frame++) {
    const positions = await run.positions(frame);
    const cell = await run.cell(frame);
    const now = [0, 1, 2].map((axis) => positions[3 * site + axis]);
    if (now.some(Number.isNaN)) continue;
    const step = before === null ? now : shortest(cell, [0, 1, 2].map((axis) => now[axis] - before[axis]));
    point = point.map((value, axis) => value + step[axis]);
    before = now;
    points.push(point);
    frames.push(frame);
  }
  return { points, frames };
}

/** The shortest of a displacement's copies in the cells around. */
function shortest(cell, step) {
  const [a, b, c] = cell;
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const volume = dot(a, cross(b, c));
  const turns = [cross(b, c), cross(c, a), cross(a, b)].map((face) => Math.round(dot(step, face) / volume));
  return step.map((value, axis) => value - turns[0] * a[axis] - turns[1] * b[axis] - turns[2] * c[axis]);
}

export default {
  id: "org.example.diffusion-paths",
  name: "Diffusion Paths",
  engineApi: ">=0.2 <0.3",
  async activate(api) {
    const settings = api.settings({
      radius: {
        type: "number",
        default: 0.1,
        minimum: 0.02,
        maximum: 1,
        label: "Path radius",
      },
      before: {
        type: "integer",
        default: 200,
        minimum: 1,
        maximum: 5000,
        label: "Frames shown",
      },
    });
    const draw = async (site) => {
      const { points, frames } = await unwrapped(api.run, site);
      if (points.length < 2) return;
      const path = api.shapes.tube(points, {
        frames,
        radius: settings.radius,
        before: settings.before,
        periodicity: "unwrapped",
      });
      await api.layers.set("path", path);
    };
    api.on("click", (hit) => {
      if (hit?.kind === "atom") return draw(hit.site);
    });
    await draw(0);
  },
};
