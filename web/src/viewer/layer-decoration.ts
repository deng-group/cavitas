/** Public labels and keys use the shared engine planners and legend blocks. */
import type { LayerDrawContext, LayerRenderer } from '../engine/layers/renderer';
import type { LayerSet } from '../engine/layers/set';
import { frameAt, labelPlaces, showing, standing } from '../engine/layers/sample';
import { planElementText, type ElementTextSpec, type ElementSpot } from '../engine/labels';
import { colorBar, swatches } from '../engine/legend';
import { channelNumber, read } from '../engine/layers/paint';
import { plain, stack, titled, type Block } from './legend/blocks';
import { pagePen } from './legend/legend';
import { sceneLens, textWidth } from './mark-scene';
import { layoutLines, measureLabel, paintLabels } from './label-paint';
import { planLabels, type LabelMark, type LabelSpec } from './labels';
import { paintShownText, type ShownText } from './live-text';
import type { Viewer } from './gl/viewer';
import type { Square } from './axes-layout';
import type { Vec3, Settings } from '../types';

export interface LayerDecoration { texts: ShownText[]; paint(painter: CanvasRenderingContext2D, pixels: number): void }
const legends = (frame: ReturnType<typeof frameAt>): any[] => frame ? [...frame.primitives.filter(p => p.paint?.legend).map(p => p.paint), ...frame.atomChannels.filter(c => c.legend)] : [];
const KEY_MARGIN = 12;
/** Draw the layers' key at a saved picture's bottom left, past the axis display where that stands there. */
export function paintKey(painter: CanvasRenderingContext2D, key: Block, height: number, axes: Square | null, pixels: number): void {
  const top = height - key.height - KEY_MARGIN, meets = axes !== null && axes.left < KEY_MARGIN + key.width && axes.top + axes.size > top;
  key.draw(painter, (meets ? axes.left + axes.size + KEY_MARGIN : KEY_MARGIN) * pixels, top * pixels, pixels);
}
export function layerText(renderer: LayerRenderer | null, stood: LayerDrawContext | null, viewer: Viewer, settings: Settings, taken: ShownText[], copies: Vec3[], across?: number): LayerDecoration {
  const texts: ShownText[] = [], beside: LabelMark[] = [];
  if (!renderer?.labels.length || !stood) return {texts,paint(){}};
  const {inCamera,behind,lens}=sceneLens(viewer,across), face=getComputedStyle(document.body).fontFamily||'sans-serif';
  const ruler=document.createElement('canvas').getContext('2d')!, widthOf=(runs:any)=>textWidth(runs,face,ruler);
  const specs:ElementTextSpec[]=[],spots:ElementSpot[]=[];
  for(const {id:layer,layer:bound,time,part} of renderer.labels) {
    const p=part.primitive;
    const {value,description}=bound, places=labelPlaces(part,bound,time,stood.damping,stood), leader=value(p.leader) as boolean;
    p.entries.forEach((entry:any,i:number)=>{
      const id=`${layer}:${p.id}:${i}`, runs=entry.text.split('\n').flatMap((text:string,line:number)=>plain(text).map(run=>({...run,line})));
      specs.push({ids:[id],texts:[entry.text],runs:[runs],size:value(p.size),color:value(p.style?.color)??null,periodic:true,leader,halo:value(p.halo),haloWidth:value(p.haloWidth)});
      for(const shift of copies) { if(description.periodicity==='none'&&shift.some(v=>v!==0))continue;const world=places[i].map((v,a)=>v+shift[a]) as Vec3, at=inCamera(world);if(!behind(at))spots.push({id,at,radius:0,own:shift.every(v=>v===0)}); }
    });
  }
  const planned=planElementText({specs,spots,lens,widthOf}), leaders=[...planned.beside];
  for(const mark of planned.texts) {
    const block=layoutLines(mark.runs,mark.size,line=>widthOf(line)*mark.size), box={left:mark.at[0]-block.width/2,top:mark.at[1]-block.middle,width:block.width,height:block.height};
    const overlap=taken.some(t=>box.left<t.box.left+t.box.width&&box.left+box.width>t.box.left&&box.top<t.box.top+t.box.height&&box.top+box.height>t.box.top);
    if(overlap) {
      const spec=specs.find(s=>s.ids.includes(mark.id))!, spot=spots.find(s=>s.id===mark.id)!;
      if(spec.leader)leaders.push({spec:{text:mark.text,runs:mark.runs,size:mark.size,color:mark.color,margin:4,leader:true,at:null,halo:spec.halo,haloWidth:spec.haloWidth,element:{id:mark.id,copy:mark.copy}},marker:{site:-1,at:spot.at,radius:0}});
    } else texts.push({kind:'label',text:mark.text,runs:mark.runs,at:mark.at,box,baseline:block.baseline,size:mark.size,color:mark.color,halo:mark.halo,haloEm:mark.haloEm,weight:400});
  }
  if(leaders.length) {
    const labels=leaders.map(v=>({...v.spec,sites:[]} as LabelSpec));
    beside.push(...planLabels({specs:labels,group:s=>[leaders[labels.indexOf(s)].marker],balls:leaders.map(v=>v.marker),rods:[],lens,marks:[],taken:[...taken,...texts].map(t=>t.box),measure:s=>measureLabel(s,face,ruler)}).labels);
  }
  return {texts,paint(painter,pixels){paintShownText(painter,texts,pixels);paintLabels(painter,beside,{pixels,ink:pagePen(settings.background).ink,ground:settings.background,face});}};
}
/** What the key says at a time: an entry a legend of a layer that shows, its settings read, the values themselves left out. */
export function keyEntries(layers:LayerSet, time:number):any[] {
  const entries:any[]=[];
  for(const [id,set] of layers.entries) {
    const stands=standing(set,time); if(!stands||!showing(stands.layer,stands.time))continue;
    const {layer}=stands;
    for(const [i,held] of legends(frameAt(layer,stands.time)).entries()) { const {values:_values,sites:_sites,...said}=read(held,layer.value); entries.push({...said,key:`${id}:${i}`}); }
  }
  return entries;
}
export function layerLegend(entries:readonly any[], settings:Settings):Block|null {
  if(!entries.length)return null;
  const pen=pagePen(settings.background), blocks:Block[]=[];
  for(const entry of entries) {
      const title=plain(entry.legend.label+(entry.legend.unit?` (${entry.legend.unit})`:''));
      if(entry.mapping) {
        const m=entry.mapping,[low,high]=m.range;
        blocks.push(colorBar({layout:'row',length:120,thickness:8,size:11,title},{scale:m.map,window:m.window??[0,1]},[0,.5,1].map(t=>({value:t,along:t,text:String(Number((m.scale==='log'?low*(high/low)**t:low+t*(high-low)).toPrecision(4)))})),1,pen));
      } else if(entry.palette) {
        blocks.push(titled(title,swatches(entry.palette.map((category:any,j:number)=>({key:`${entry.key}:${j}`,color:category.color,glyph:'disc' as const,runs:plain(category.label),opacity:1})),{layout:'row',size:11},pen),11,pen));
      } else {
        const values=entry.target==='visibility'?[entry.threshold-1,entry.threshold]:entry.range;
        const key=swatches(values.map((v:number,j:number)=>({key:`${entry.key}:${j}`,color:pen.ink,glyph:'disc' as const,runs:plain(String(v)),
          opacity:entry.target==='opacity'||entry.target==='visibility'?channelNumber(entry,v):1,diameter:entry.target==='size'?10*Math.sqrt(channelNumber(entry,v)):10})),{layout:'row',size:11},pen);
        blocks.push(titled(title,key,11,pen));
      }
  }
  return stack(blocks,'column',8,'start','layers');
}
