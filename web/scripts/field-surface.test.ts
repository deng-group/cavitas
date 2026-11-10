import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractSurface, extractTetrahedron, vote } from "../src/engine/field-surface/reference";
import { periodicEdges } from "./field-surface-topology";
const vectors=JSON.parse(readFileSync(new URL("../../tests/data/field-surface-vectors.json",import.meta.url),"utf8"));

describe("shared independently constructed field-surface vectors",()=>{
  for(const vector of vectors.cases) it(vector.name,()=>{
    const actual=vector.kind==="tetrahedron" ? extractTetrahedron(vector) : extractSurface(vector);
    expect(actual.regions).toEqual(vector.expected.regions);
    for(const key of ["fractional","positions","normals"] as const){
      const got=actual[key].flat(2), expected=vector.expected[key].flat(2);
      expect(got.length).toBe(expected.length);
      for(let i=0;i<got.length;i++) expect(Math.abs(got[i]-expected[i]),`${key}[${i}]`).toBeLessThanOrEqual(vectors.provenance.tolerance);
    }
  });
  for(const [i,vector] of vectors.votes.entries()) it(`categorical tie ${i}`,()=>{
    expect(vote(vector.weights,vector.labels,vector.strengths)).toBe(vector.expected);
  });
  it("refuses malformed fields without modifying input",()=>{
    const field={shape:[2,1,1],cell:[[1,0,0],[0,1,0],[0,0,1]],values:[0,1],level:.5};
    const before=JSON.stringify(field);extractSurface(field);expect(JSON.stringify(field)).toBe(before);
    expect(()=>extractSurface({...field,shape:[0,1,1]})).toThrow();
    expect(()=>extractSurface({...field,values:[0,NaN]})).toThrow();
    expect(()=>extractSurface({...field,labels:[0,1.5]})).toThrow();
    expect(()=>extractSurface({...field,strengths:[0,-1]})).toThrow();
    expect(()=>extractSurface({...field,cell:[[1,0,0],[1,0,0],[0,0,1]]})).toThrow();
  });
});

describe("periodic shared-vector topology",()=>{
  for(const vector of vectors.cases.filter((c:{kind:string})=>c.kind==="periodic"))it(vector.name,()=>{
    const mesh=extractSurface(vector);
    for(const [edge,incidence] of periodicEdges(mesh))expect(incidence,edge).toEqual([2,0]);
  });
});
