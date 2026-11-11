/** The viewer's keys, while the scene has focus: Space plays or stops, ← → step, F and C fit the cell, X, Y and Z look along a, b and c, I looks along the body diagonal. */

import "../api";

const api = cavitasEmbed;
api.cv.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  const [a, b, c] = [0, 1, 2].map(api.lattice);
  if (key === " " && api.toggle) api.toggle();
  else if ((key === "arrowleft" || key === "arrowright") && api.stepBy && !api.playing) api.stepBy(key === "arrowleft" ? -1 : 1);
  else if (key === "f" || key === "c") api.fit();
  else if (key === "x") api.look(a, c);
  else if (key === "y") api.look(b, a);
  else if (key === "z") api.look(c, b);
  else if (key === "i") api.look([a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]], c);
  else return;
  event.preventDefault();
});
