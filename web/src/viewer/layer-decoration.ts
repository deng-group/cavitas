/** Public labels and keys use the shared engine planners and legend blocks. */
import type { LayerRenderer } from '../engine/layers/renderer';
import type { LayerSet } from '../engine/layers/set';
import { frameAt } from '../engine/layers/sample';
import { planElementText, type ElementTextSpec, type ElementSpot } from '../engine/labels';
import { colorBar, swatches } from '../engine/legend';
import { channelNumber } from '../engine/layers/paint';
import { plain, stack, titled, type Block } from './legend/blocks';
import { pagePen } from './legend/legend';
import { sceneLens, textWidth } from './mark-scene';
import { layoutLines, measureLabel, paintLabels } from './label-paint';
import { planLabels, type LabelMark, type LabelSpec } from './labels';
import { paintShownText, type ShownText } from './live-text';
import type { Viewer } from './gl/viewer';
import type { Vec3, Settings } from '../types';

export interface LayerDecoration { texts: ShownText[]; paint(painter: CanvasRenderingContext2D, pixels: number): void }
export function layerText(renderer: LayerRenderer | null, viewer: Viewer, settings: Settings, taken: ShownText[], copies: Vec3[], across?: number): LayerDecoration {
  const texts: ShownText[] = [], beside: LabelMark[] = [];
  if (!renderer?.labels.length) return {texts,paint(){}};
  const {inCamera,behind,lens}=sceneLens(viewer,across), face=getComputedStyle(document.body).fontFamily||'sans-serif';
  const ruler=document.createElement('canvas').getContext('2d')!, widthOf=(runs:any)=>textWidth(runs,face,ruler);
  const specs:ElementTextSpec[]=[],spots:ElementSpot[]=[];
  for(const {layer,sample} of renderer.labels) {
    const p=sample.primitive;
    p.entries.forEach((entry:any,i:number)=>{
      const id=`${layer}:${p.id}:${i}`, runs=entry.text.split('\n').flatMap((text:string,line:number)=>plain(text).map(run=>({...run,line})));
      specs.push({ids:[id],texts:[entry.text],runs:[runs],size:p.size,color:p.style?.color??null,periodic:true,leader:p.leader,halo:p.halo,haloWidth:p.haloWidth});
      for(const shift of copies) { const world=sample.points.entries[i].map((v,a)=>v+shift[a]) as Vec3, at=inCamera(world);if(!behind(at))spots.push({id,at,radius:0,own:shift.every(v=>v===0)}); }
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
export function layerLegend(layers:LayerSet, time:number, settings:Settings):Block|null {
  const pen=pagePen(settings.background), blocks:Block[]=[];
  for(const [id,layer] of layers.entries) {
    const d=layer.description;if(d.visible===false||d.window?.mode==='absolute'&&(time<d.window.start||time>d.window.end))continue;
    const frame=frameAt(layer,time); if(!frame)continue;
    const entries=[...frame.primitives.filter(p=>p.paint?.legend).map(p=>({...p.paint,legend:p.paint.legend})),...frame.atomChannels.filter(c=>c.legend)];
    for(const [i,entry] of entries.entries()) {
      const title=plain(entry.legend.label+(entry.legend.unit?` (${entry.legend.unit})`:''));
      if(entry.mapping) {
        const m=entry.mapping,[low,high]=m.range;
        blocks.push(colorBar({layout:'row',length:120,thickness:8,size:11,title},{scale:m.map,window:m.window??[0,1]},[0,.5,1].map(t=>({value:t,along:t,text:String(Number((m.scale==='log'?low*(high/low)**t:low+t*(high-low)).toPrecision(4)))})),1,pen));
      } else {
        const values=entry.target==='visibility'?[entry.threshold-1,entry.threshold]:entry.range;
        const key=swatches(values.map((v:number,j:number)=>({key:`${id}:${i}:${j}`,color:pen.ink,glyph:'disc' as const,runs:plain(String(v)),
          opacity:entry.target==='opacity'||entry.target==='visibility'?channelNumber(entry,v):1,diameter:entry.target==='size'?10*Math.sqrt(channelNumber(entry,v)):10})),{layout:'row',size:11},pen);
        blocks.push(titled(title,key,11,pen));
      }
    }
  }
  return blocks.length?stack(blocks,'column',8,'start','layers'):null;
}
