/** Each part's ring round its atoms and the sticks between them, in the part's edge colour and width. */

import "../api";

const api = cavitasEmbed;
for (const [colour, width, atoms] of api.D.q ?? []) {
  for (const atom of atoms) api.edge[atom] = [colour, width];
}
