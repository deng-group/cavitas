/** The a, b, c display in the bottom-left corner, turning with the scene: each lattice vector an arrow in the viewer's axis colours, or ⊙ and ⊗ when it points at or away from the eye. */
import { rotate } from "../../viewer/quaternion";

import "../api";

const api = cavitasEmbed;
const COLOURS = ["#dc635f", "#4ca068", "#2878c7"];
const LENGTH = 28;
api.after.push((g) => {
  const x0 = 20 + 56;
  const y0 = api.h - api.bottom - 20 - 56;
  const arms = [0, 1, 2].map((axis) => {
    const v = api.lattice(axis);
    const length = Math.hypot(v[0], v[1], v[2]) || 1;
    return { axis, v: rotate(api.q, [v[0] / length, v[1] / length, v[2] / length]) };
  });
  arms.sort((a, b) => a.v[2] - b.v[2]);
  g.lineWidth = 2;
  g.font = "600 13px system-ui,sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (const { axis, v } of arms) {
    g.strokeStyle = g.fillStyle = COLOURS[axis];
    const across = Math.hypot(v[0], v[1]);
    const tip = [x0 + LENGTH * v[0], y0 - LENGTH * v[1]];
    if (across < 0.3) {
      g.beginPath();
      g.arc(x0, y0, 6, 0, 7);
      g.stroke();
      if (v[2] > 0) {
        g.beginPath();
        g.arc(x0, y0, 2, 0, 7);
        g.fill();
      } else {
        g.beginPath();
        g.moveTo(x0 - 4, y0 - 4);
        g.lineTo(x0 + 4, y0 + 4);
        g.moveTo(x0 + 4, y0 - 4);
        g.lineTo(x0 - 4, y0 + 4);
        g.stroke();
      }
      g.fillText("abc"[axis], x0 - 12, y0 + 14);
      continue;
    }
    const ux = v[0] / across;
    const uy = -v[1] / across;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(tip[0], tip[1]);
    g.stroke();
    g.beginPath();
    g.moveTo(tip[0] + 7 * ux, tip[1] + 7 * uy);
    g.lineTo(tip[0] - 4 * uy, tip[1] + 4 * ux);
    g.lineTo(tip[0] + 4 * uy, tip[1] - 4 * ux);
    g.closePath();
    g.stroke();
    g.fillText("abc"[axis], tip[0] + 16 * ux, tip[1] + 16 * uy);
  }
});
