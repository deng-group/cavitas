import type { SurfaceMesh } from "../src/engine/field-surface/reference";
/** Include displacement in the key: small periodic grids can have parallel edges between the same vertices. */
export function periodicEdges(mesh:SurfaceMesh):Map<string,number[]> {
  const edges=new Map<string,number[]>();
  const point=(p:number[])=>p.map(x=>Math.round(((x%1+1)%1)*1e9)%1e9);
  const key=(a:number[],b:number[])=>JSON.stringify([point(a),point(b),b.map((x,i)=>Math.round((x-a[i])*1e9))]);
  for(const triangle of mesh.fractional)for(let i=0;i<3;i++){
    const a=triangle[i],b=triangle[(i+1)%3],forward=key(a,b),reverse=key(b,a),sign=forward<reverse?1:-1,k=sign===1?forward:reverse;
    const incidence=edges.get(k)??[0,0];incidence[0]++;incidence[1]+=sign;edges.set(k,incidence);
  }
  return edges;
}
