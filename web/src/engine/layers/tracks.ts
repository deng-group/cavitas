/** Layer identity and event presence share TrackedMarkers (spec/engine/correspondence.md).
 * Geometry anchors remain live: a site always uses the atom's displayed position.
 */
import { TrackedMarkers } from '../tracked-markers';
import { prepareMarker } from '../marker-types';
import { LABEL_PENALTY_FACTOR } from '../marker-smoothing';
import { smoother } from '../smoother';
import type { BoundFrame, BoundLayer } from './binding';
import type { Mat3 } from '../../types';
const identity: Mat3 = [[1,0,0],[0,1,0],[0,0,1]];
export const pointKeys = ['centers','points','vertices','starts','ends'];
export function compatible(a: any, b: any): boolean {
  if (!a || !b || a.primitive !== b.primitive) return false;
  for (const key of pointKeys) if ((a[key]?.length ?? 0) !== (b[key]?.length ?? 0)) return false;
  for (const key of ['triangles','segments']) if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
  if (a.primitive === 'field-surface' && JSON.stringify(a.field.shape) !== JSON.stringify(b.field.shape)) return false;
  if (a.primitive === 'labels' && a.entries.length !== b.entries.length) return false;
  return true;
}
interface Prepared { frames: (BoundFrame|null)[]; markers: TrackedMarkers<any> }
const cache = new WeakMap<BoundLayer, Map<number, Prepared>>();
export function tracks(layer: BoundLayer, damping: number): Prepared {
  let variants = cache.get(layer); if (!variants) cache.set(layer, variants = new Map());
  const previous = variants.get(damping); if (previous) return previous;
  const frames = layer.frames.map(f => f && ({...f, primitives: f.primitives.map(p => ({...p}))}));
  if (damping > 0 && frames.length > 2) fit(frames, damping);
  const lists = frames.map(f => f && f.primitives.map(p => prepareMarker({id:p.id, parents:p.parents??[],
    anchor:{cartesian:[0,0,0]},radius:1,payload:p}, {matrix:identity})));
  const markers = new TrackedMarkers({count:frames.length,followed:frames.length>1,lattice:{matrix:identity,inverse:identity},
    frame: i => lists[i] ?? null,
    links: i => {
      const before = frames[i]?.primitives ?? [], after = frames[i+1]?.primitives ?? [];
      return after.flatMap(p => (layer.description.time.mode === 'series' ? p.parents : before.some(q => q.id === p.id) ? [p.id] : [])
        .filter((id: string) => compatible(before.find(q => q.id === id),p)).map((id:string) => [id,p.id] as const));
    }});
  // Cache chronological correspondence outside presentation, including reverse seeks.
  for (let i=0;i+1<frames.length;i++) if(frames[i]&&frames[i+1]) markers.step(i);
  const value = {frames,markers}; variants.clear(); variants.set(damping,value); return value;
}
function fit(frames: (BoundFrame|null)[], damping: number): void {
  const ids = new Set(frames.flatMap(f => f?.primitives.map(p => p.id) ?? []));
  for (const id of ids) {
    const rows = frames.map(f => f?.primitives.find(p => p.id === id));
    let start=0;
    while(start<rows.length) {
      while(start<rows.length&&!rows[start])start++;
      let end=start+1; while(end<rows.length&&compatible(rows[start],rows[end]))end++;
      if(end-start>2) {
        const first=rows[start];
        const keys = [...pointKeys.filter(k=>first[k]), ...['corner','center'].filter(k=>first[k])];
        if(first.primitive==='labels') keys.push('entries');
        for(const key of keys) {
          const anchors = rows.slice(start,end).map(p => key==='entries' ? p.entries.map((e:any)=>e.at) : Array.isArray(p[key]) ? p[key] : [p[key]]);
          for(let point=0;point<anchors[0].length;point++) for(const space of ['fractional','cartesian']) {
            if(!anchors.every(a=>a[point]?.[space]))continue;
            const fitted=[0,1,2].map(axis=>smoother(anchors.map(a=>a[point][space][axis]),{damping,penaltyFactor:key==='entries'?LABEL_PENALTY_FACTOR:1}));
            anchors.forEach((a,index)=>a[point]={ [space]:fitted.map(v=>v[index]) });
          }
          anchors.forEach((a,index)=>{
            const p=rows[start+index];
            p[key]=key==='entries' ? p.entries.map((e:any,j:number)=>({...e,at:a[j]})) : ['corner','center'].includes(key)?a[0]:a;
          });
        }
      }
      start=end;
    }
  }
}
