/** One layer of completion: the far atom of every drawn bond the lattice box cuts, each sent as the atom it copies and the cells it is moved by. */

import "../api";

const api = cavitasEmbed;
for (let i = 0; i < (api.D.n ?? 0); i++) {
  const atom = api.read(api.D.w ?? 1);
  const code = api.read(7);
  const shift = [Math.floor(code / 25) - 2, (Math.floor(code / 5) % 5) - 2, (code % 5) - 2];
  api.E.push(api.E[atom]);
  api.copies.push(atom);
  api.X.push([0, 1, 2].map((k) => api.X[atom][k] + (shift[0] * api.D.L[k] + shift[1] * api.D.L[3 + k] + shift[2] * api.D.L[6 + k])));
}
