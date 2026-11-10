/** Prepared atom transfers; absent or hidden contributions do not scan atoms. */
import type { LayerSet } from './set';
import { channelNumber, mappedColor, rgb } from './paint';
export interface AtomEffect { color?: number[]; colorStrength?: number; size?: number; opacity?: number; visibility?: number }
export function atomEffects(layers: LayerSet, time:number): Map<number,AtomEffect>|null {
  let result:Map<number,AtomEffect>|null=null;
  for(const layer of layers.entries.values()) {
    const d=layer.description;if(d.visible===false||d.window?.mode==='absolute'&&(time<d.window.start||time>d.window.end))continue;
    const i=d.time.mode==='static'?0:Math.max(0,Math.min(layer.frames.length-1,Math.floor(time))),t=d.time.mode==='static'?0:time-i;
    const a=layer.frames[i]?.atomChannels??[],b=layer.frames[Math.min(i+1,layer.frames.length-1)]?.atomChannels??[];
    if(!a.length&&(!t||!b.length))continue;
    result??=new Map();
    const read=(channels:any[])=>{const map=new Map<string,{c:any,v:number}>();for(const c of channels)for(let j=0;j<c.values.length;j++)map.set(`${c.target}:${c.sites?.[j]??j}`,{c,v:c.values[j]});return map;};
    const before=read(a),after=t?read(b):before;
    for(const key of new Set([...before.keys(),...after.keys()])) {
      const [target,index]=key.split(':'),site=Number(index),left=before.get(key),right=after.get(key),entry=result.get(site)??{};
      result.set(site,entry);
      const c=(left??right)!.c, strength=left&&right?1:left?1-t:t;
      const compatible=left&&right&&JSON.stringify({...left.c,values:null,sites:null})===JSON.stringify({...right.c,values:null,sites:null});
      if(target==='color') {
        const color=compatible?rgb(mappedColor(left!.v+t*(right!.v-left!.v),c.mapping)):
          left&&right?rgb(mappedColor(left.v,left.c.mapping)).map((v,k)=>v+t*(rgb(mappedColor(right.v,right.c.mapping))[k]-v)):rgb(mappedColor((left??right)!.v,c.mapping));
        entry.color=color;entry.colorStrength=strength;
      } else {
        const value=compatible?channelNumber(c,left!.v+t*(right!.v-left!.v)):left&&right?channelNumber(left.c,left.v)+t*(channelNumber(right.c,right.v)-channelNumber(left.c,left.v)):channelNumber(c,(left??right)!.v);
        (entry as any)[target]=1+strength*(value-1);
      }
    }
  }
  return result;
}
export function hasAtomEffects(layers:LayerSet,time:number):boolean {
  for(const layer of layers.entries.values()) {
    const d=layer.description;if(d.visible===false||d.window?.mode==='absolute'&&(time<d.window.start||time>d.window.end))continue;
    const at=d.time.mode==='static'?0:Math.max(0,Math.min(layer.frames.length-1,Math.floor(time)));
    if(layer.frames[at]?.atomChannels.length||time%1&&layer.frames[Math.min(at+1,layer.frames.length-1)]?.atomChannels.length)return true;
  }return false;
}
