/** Layer identity and event presence share TrackedMarkers (spec/engine/correspondence.md).
 * Geometry anchors remain live: a site always uses the atom's displayed position.
 */
import { TrackedMarkers } from '../tracked-markers';
import { prepareMarker } from '../marker-types';
import { LABEL_PENALTY_FACTOR } from '../marker-smoothing';
import { smoother } from '../smoother';
import type { BoundFrame, BoundLayer } from './binding';
import { CARTESIAN, FRACTIONAL, whereAt, type Points } from './points';
import type { Mat3 } from '../../types';
const identity: Mat3 = [[1,0,0],[0,1,0],[0,0,1]];
const POINT_KEYS = ['centers','points','guides','vertices','starts','ends','corner','center','anchors'];
const same = (a?: ArrayLike<number>, b?: ArrayLike<number>): boolean => {
  if (a === b) return true;
  if (a?.length !== b?.length) return false;
  for (let index = 0; index < (a?.length ?? 0); index++) if (a![index] !== b![index]) return false;
  return true;
};
export function compatible(a: any, b: any): boolean {
  if (!a || !b || a.primitive !== b.primitive) return false;
  for (const key of POINT_KEYS) if (a[key]?.count !== b[key]?.count) return false;
  for (const key of ['triangles','segments','paths']) if (!same(a[key], b[key])) return false;
  if (a.primitive === 'field-surface' && !same(a.field.shape, b.field.shape)) return false;
  return true;
}
/** `markers` is absent where every frame holds the same shapes, read from arrays a frame at a time. */
interface Prepared { frames: readonly (BoundFrame|null)[]; markers: TrackedMarkers<any>|null }
const cache = new WeakMap<BoundLayer, { damping: number; prepared: Prepared }>();
export function tracks(layer: BoundLayer, damping: number): Prepared {
  if (layer.framed) return {frames:layer.frames,markers:null};
  const previous = cache.get(layer); if (previous?.damping === damping) return previous.prepared;
  const frames = damping > 0 && layer.frames.length > 2 ? fit(layer.frames, damping) : layer.frames;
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
  const prepared = {frames,markers}; cache.set(layer, {damping,prepared}); return prepared;
}
/** The frames with every compatible stretch of a shape's fractional and Cartesian points smoothed over time. */
function fit(source: readonly (BoundFrame|null)[], damping: number): (BoundFrame|null)[] {
  const frames = source.map(f => f && ({...f, primitives: f.primitives.map(p => ({...p}))}));
  const ids = new Set(frames.flatMap(f => f?.primitives.map(p => p.id) ?? []));
  for (const id of ids) {
    const rows = frames.map(f => f?.primitives.find(p => p.id === id));
    let start=0;
    while(start<rows.length) {
      while(start<rows.length&&!rows[start])start++;
      let end=start+1; while(end<rows.length&&compatible(rows[start],rows[end]))end++;
      if(end-start>2) for(const key of POINT_KEYS) if(rows[start][key])
        smoothed(rows.slice(start,end).map(p=>p[key]),damping,key==='anchors'?LABEL_PENALTY_FACTOR:1).forEach((points,index)=>{rows[start+index][key]=points;});
      start=end;
    }
  }
  return frames;
}
function smoothed(columns: Points[], damping: number, penaltyFactor: number): Points[] {
  const fitted = columns.map(points => Float64Array.from(points.xyz));
  for(let point=0;point<columns[0].count;point++) {
    const where = whereAt(columns[0],point);
    if(where!==FRACTIONAL&&where!==CARTESIAN||!columns.every(points=>whereAt(points,point)===where))continue;
    for(let axis=0;axis<3;axis++) smoother(columns.map(points=>points.xyz[point*3+axis]),{damping,penaltyFactor}).forEach((value,frame)=>{fitted[frame][point*3+axis]=value;});
  }
  return columns.map((points,frame)=>({...points,xyz:fitted[frame]}));
}
