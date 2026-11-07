/** Conforming Freudenthal tetrahedra: every shared cube face uses the same diagonal, also across periodic faces. */
export function tetrahedron(f: readonly number[], shape: readonly number[]) {
  const p = f.map((x, i) => (x - Math.floor(x)) * shape[i] - 0.5), base = p.map(Math.floor), w = p.map((x, i) => x - base[i]);
  const axes = [0, 1, 2].sort((a, b) => w[b] - w[a] || a - b);
  const a = base.slice(), b = base.slice(), c = base.slice(), d = base.map(x => x + 1);
  b[axes[0]]++; c[axes[0]]++; c[axes[1]]++;
  return { corners: [a, b, c, d].map(q => q.map((x, i) => x < 0 ? x + shape[i] : x >= shape[i] ? x - shape[i] : x)),
    weights: [1-w[axes[0]], w[axes[0]]-w[axes[1]], w[axes[1]]-w[axes[2]], w[axes[2]]] };
}
export const TETRA_GLSL = /* glsl */ `
struct Tetra { ivec3 a; ivec3 b; ivec3 c; ivec3 d; vec4 w; };
Tetra tetra(vec3 f, vec3 shape) {
  vec3 p = fract(f) * shape - 0.5; ivec3 base = ivec3(floor(p)); vec3 w = fract(p);
  ivec3 axes = ivec3(0,1,2);
  if (w[axes.x] < w[axes.y]) { int t=axes.x; axes.x=axes.y; axes.y=t; }
  if (w[axes.y] < w[axes.z]) { int t=axes.y; axes.y=axes.z; axes.z=t; }
  if (w[axes.x] < w[axes.y]) { int t=axes.x; axes.x=axes.y; axes.y=t; }
  ivec3 b=base, c=base; b[axes.x]++; c[axes.x]++; c[axes.y]++;
  return Tetra(base,b,c,base+1,vec4(1.0-w[axes.x],w[axes.x]-w[axes.y],w[axes.y]-w[axes.z],w[axes.z]));
}
// tetra() and floor(fract(f)*shape) only produce the one-vertex halo [-1,shape].
ivec3 wrappedNeighbour(ivec3 p, ivec3 shape) {
  return p + ivec3(lessThan(p,ivec3(0)))*shape - ivec3(greaterThanEqual(p,shape))*shape;
}
`;
export const TETRA_WGSL = /* wgsl */ `
struct Tetra { a: vec3i, b: vec3i, c: vec3i, d: vec3i, w: vec4f };
fn tetra(f: vec3f, shape: vec3f) -> Tetra {
  let p=fract(f)*shape-0.5; let base=vec3i(floor(p)); let w=fract(p); var axes=vec3i(0,1,2);
  if (w[axes.x] < w[axes.y]) { let t=axes.x; axes.x=axes.y; axes.y=t; }
  if (w[axes.y] < w[axes.z]) { let t=axes.y; axes.y=axes.z; axes.z=t; }
  if (w[axes.x] < w[axes.y]) { let t=axes.x; axes.x=axes.y; axes.y=t; }
  var b=base; var c=base; b[axes.x]++; c[axes.x]++; c[axes.y]++;
  return Tetra(base,b,c,base+1,vec4f(1.0-w[axes.x],w[axes.x]-w[axes.y],w[axes.y]-w[axes.z],w[axes.z]));
}
// One-vertex halo only; tetra() first reduces f into its periodic unit cell.
fn wrappedNeighbour(p: vec3i, shape: vec3i) -> vec3i {
 let q=select(p,p+shape,p<vec3i(0)); return select(q,q-shape,q>=shape);
}
`;
