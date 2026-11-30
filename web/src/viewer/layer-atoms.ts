/** Atom-channel replacement draws reuse the existing sphere/cylinder programs.
 * Only owned rows are replaced; the ordinary path does no atom work without channels.
 */
import { Object3D, type DataTexture, type Mesh, type ShaderMaterial } from 'three';
import { atomEffects, type AtomEffect } from '../engine/layers/atom-paint';
import type { LayerSet } from '../engine/layers/set';
import { atomMesh, bondMesh, originalRows, rowsOnCard } from './gl/instances';
import { preparedRows } from './gl/prepared-rows';
import type { DrawnScene, Batch } from './gl/scene';
interface Owned { texture:DataTexture; base:Float32Array; upload:DataTexture['onUpdate']; batches:{mesh:Mesh;material:ShaderMaterial;kind:string;source:ShaderMaterial}[] }
export class LayerAtoms {
  readonly root=new Object3D();
  private owned=new Map<DataTexture,Owned>();
  private scene:DrawnScene|null=null;
  private previousTime=NaN;
  private changed=true;
  constructor(private layers:LayerSet) {}
  invalidate():void {this.changed=true;}
  draw(scene:DrawnScene|null,time:number):void {
    if(!this.changed&&scene===this.scene&&time===this.previousTime) {this.uniforms();return;}
    this.changed=false;this.previousTime=time;
    const effects=atomEffects(this.layers,time);
    if(scene!==this.scene||!effects) {this.clear();this.scene=scene;}
    if(!effects||!scene)return;
    const seen=new Set<DataTexture>();
    for(const batch of scene.batches) {
      const texture=batch.material.uniforms.instanceRows.value as DataTexture;if(seen.has(texture))continue;seen.add(texture);
      let own=this.owned.get(texture);
      if(!own) {
        const raw=originalRows(texture);
        // Rows the page let go once the card held them come back first; the layer owns them at a later draw.
        if(!raw){const back=rowsOnCard(texture);if(back){void back().then(()=>this.invalidate());continue;}throw Error('layers.atomChannels: expected original prepared atom rows');}
        own={texture,base:raw.slice(),upload:texture.onUpdate,batches:[]};this.owned.set(texture,own);
      }
      this.replace(own,batch,effects);
    }
    this.uniforms();
  }
  private replace(own:Owned,batch:Batch,effects:Map<number,AtomEffect>):void {
    for(const held of own.batches){this.root.remove(held.mesh);held.mesh.geometry.dispose();held.material.dispose();}own.batches.length=0;
    const atom=batch.kind==='atoms',stride=atom?12:28,base=own.base,main=base.slice(),opaque:number[]=[],faint:number[]=[];
    for(let i=0;i<batch.count;i++) {
      const at=i*stride,a=effects.get(base[at]),b=atom?undefined:effects.get(base[at+1]);if(!a&&!b)continue;
      const row=Array.from(base.subarray(at,at+stride));
      const color=(effect:AtomEffect|undefined,offset:number)=>{if(effect?.color)for(let k=0;k<3;k++)row[offset+k]+=effect.colorStrength!*(effect.color[k]-row[offset+k]);};
      const alpha=(effect:AtomEffect|undefined)=>(effect?.opacity??1)*(effect?.visibility??1);
      if(atom){row[4]*=a?.size??1;color(a,5);row[8]*=alpha(a);row[11]=a?.color?0:row[11];main[at+8]=0;}
      else {color(a,12);color(b,16);row[3]*=Math.min(alpha(a),alpha(b));row[24]*=a?.size??1;row[25]*=b?.size??1;main[at+3]=0;}
      const opacity=row[atom?8:3]*batch.material.uniforms.groupOpacity.value;
      if(opacity>0)(opacity>=1?opaque:faint).push(...row);
    }
    own.texture.image.data=main;own.texture.onUpdate=()=>{};own.texture.needsUpdate=true;
    for(const [transparent,values] of [[false,opaque],[true,faint]] as const)if(values.length) {
      const count=values.length/stride,texels=new Float32Array(Math.ceil(Math.max(1,values.length/4)/2048)*2048*4);texels.set(values);
      const material=batch.material.clone();material.transparent=transparent;material.depthWrite=!transparent;material.needsUpdate=true;
      const rows=preparedRows<any>({length:count,texels}),mesh=(atom?atomMesh:bondMesh)(rows,material);
      this.root.add(mesh);own.batches.push({mesh:mesh as Mesh,material,kind:atom?'atoms':'bonds',source:batch.material});
    }
  }
  private uniforms():void {
    for(const own of this.owned.values())for(const held of own.batches)for(const [key,slot] of Object.entries(held.source.uniforms))if(key!=='instanceRows'&&key!=='rowsList'&&held.material.uniforms[key])held.material.uniforms[key].value=slot.value;
  }
  private clear():void {
    for(const own of this.owned.values()) {
      own.texture.image.data=own.base;own.texture.onUpdate=own.upload;own.texture.needsUpdate=true;
      for(const held of own.batches){this.root.remove(held.mesh);held.mesh.geometry.dispose();held.material.dispose();}
    }
    this.owned.clear();this.root.clear();
  }
  dispose():void {this.clear();}
}
