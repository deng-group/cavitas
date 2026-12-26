/** WebGL counterpart of the scalar march's exact simplex intervals and votes.
 * Sources: periodic-tetra.ts; gpu/shader-surface.ts; engine/field-surface/reference.ts.
 */
export const LAYER_FIELD_VERTEX = /* glsl */ `
out vec2 ndc;
void main(){ndc=position.xy;gl_Position=vec4(position.xy,0,1);}
`;
export const LAYER_FIELD_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp usampler3D;
uniform sampler3D fieldA;
uniform sampler3D fieldB;
uniform usampler3D labelsA;
uniform usampler3D labelsB;
uniform sampler2D paletteA;
uniform sampler2D paletteB;
uniform sampler2D opaqueDepth;
uniform mat4 inverseProjection;
uniform mat4 projectionMatrix;
uniform mat4 inverseView;
uniform mat4 toView;
uniform mat3 toFractional;
uniform mat3 normalToView;
uniform vec3 shape;
uniform vec3 offset;
uniform vec3 low;
uniform vec3 high;
uniform vec3 tint;
uniform vec4 cutPlane;
uniform float cutOn;
uniform float level;
uniform float across;
uniform float opacity;
uniform float oit;
uniform float hasOpaqueDepth;
in vec2 ndc;
layout(location=0) out vec4 accum;
layout(location=1) out vec4 reveal;
// GLSL leaves % of a negative number undefined, and a card may answer with a sample across the grid.
ivec3 wrapGrid(ivec3 p){ivec3 size=ivec3(shape);return (p+1024*size)%size;}
float corner(ivec3 p){ivec3 at=wrapGrid(p).zyx;return mix(texelFetch(fieldA,at,0).r,texelFetch(fieldB,at,0).r,across);}
vec4 paint(ivec3 a,ivec3 b,ivec3 c,ivec3 d,vec4 weights,bool second){
 ivec3 points[4]=ivec3[4](a,b,c,d);uint ids[4];float scores[4];int count=0;
 for(int i=0;i<4;i++){
  ivec3 q=wrapGrid(points[i]).zyx;
  uvec2 v=second?texelFetch(labelsB,q,0).rg:texelFetch(labelsA,q,0).rg;
  if(v.r==0u)continue;
  int at=0;for(;at<count;at++){if(ids[at]==v.r)break;}
  if(at==count){ids[at]=v.r;scores[at]=0.;count++;}
  scores[at]+=weights[i]*max(uintBitsToFloat(v.g),1./255.);
 }
 float best=-1.;uint id=0u;
 for(int i=0;i<count;i++){if(scores[i]>best){best=scores[i];id=ids[i];}}
 if(id==0u)return vec4(tint,1);
 int width=second?textureSize(paletteB,0).x:textureSize(paletteA,0).x;
 ivec2 at=ivec2(int(id)%width,int(id)/width);
 return second?texelFetch(paletteB,at,0):texelFetch(paletteA,at,0);
}
void main(){
 vec4 nearPoint=inverseProjection*vec4(ndc,-1,1),farPoint=inverseProjection*vec4(ndc,1,1);
 vec3 eye=nearPoint.xyz/nearPoint.w,ray=normalize(farPoint.xyz/farPoint.w-eye);
 vec3 origin=(inverseView*vec4(eye,1)).xyz-offset,dir=normalize((inverseView*vec4(ray,0)).xyz);
 vec3 o=toFractional*origin,d=toFractional*dir;
 vec3 safe=vec3(abs(d.x)<1e-15?1e-15:d.x,abs(d.y)<1e-15?1e-15:d.y,abs(d.z)<1e-15?1e-15:d.z);
 vec3 first=(low-o)/safe,last=(high-o)/safe,lo=min(first,last),hi=max(first,last);
 float t=max(max(lo.x,lo.y),max(lo.z,0.)),far=min(min(hi.x,hi.y),hi.z);
 if(cutOn>.5){float side=dot(cutPlane.xyz,origin+offset)-cutPlane.w,rate=dot(cutPlane.xyz,dir);
  if(abs(rate)<1e-12){if(side>0.)discard;}else if(rate>0.)far=min(far,-side/rate);else t=max(t,-side/rate);
 }
 if(far<=t)discard;
 float entered=t;o+=d*entered;far-=entered;t=0.;
 vec4 sum=vec4(0);float loss=0.,previous=-1e30,nearest=1.;bool previousFace=false;
 vec3 rate=d*shape;float speed=max(max(abs(rate.x),abs(rate.y)),max(abs(rate.z),1e-10));
 int limit=int(8.*(shape.x+shape.y+shape.z))+32;
 float opaque=hasOpaqueDepth>.5?texelFetch(opaqueDepth,ivec2(gl_FragCoord.xy),0).r:1.;
 for(int step=0;step<limit&&t<far;step++){
  vec3 p=(o+d*t)*shape-.5,nearby=round(p),biased=p;
  for(int i=0;i<3;i++)if(abs(p[i]-nearby[i])<2e-5)biased[i]=nearby[i]+sign(rate[i])*2e-5;
  ivec3 a=ivec3(floor(biased));vec3 w=p-vec3(a),sorting=w+rate*(2e-5/speed);ivec3 axes=ivec3(0,1,2);
  if(sorting[axes.x]<sorting[axes.y]){int q=axes.x;axes.x=axes.y;axes.y=q;}
  if(sorting[axes.y]<sorting[axes.z]){int q=axes.y;axes.y=axes.z;axes.z=q;}
  if(sorting[axes.x]<sorting[axes.y]){int q=axes.x;axes.x=axes.y;axes.y=q;}
  ivec3 b=a,c=a;b[axes.x]++;c[axes.x]++;c[axes.y]++;ivec3 endCorner=a+1;
  vec4 weights=vec4(1.-w[axes.x],w[axes.x]-w[axes.y],w[axes.y]-w[axes.z],w[axes.z]);float end=far;
  for(int i=0;i<3;i++)if(abs(rate[i])>1e-12){float boundary=float(a[i])+(rate[i]>0.?1.:0.);float at=t+(boundary-p[i])/rate[i];if(at>t+2e-6/speed)end=min(end,at);}
  for(int i=0;i<3;i++)for(int j=i+1;j<3;j++){float delta=rate[i]-rate[j];if(abs(delta)>1e-12){float at=t-(w[i]-w[j])/delta;if(at>t+2e-6/speed)end=min(end,at);}}
  vec4 values=vec4(corner(a),corner(b),corner(c),corner(endCorner));
  vec3 gradient=(values.y-values.x)*vec3(b-a)+(values.z-values.y)*vec3(c-b)+(values.w-values.z)*vec3(endCorner-c);
  float slope=dot(gradient,rate),crossing=t+(level-dot(weights,values))/(abs(slope)<1e-30?1e-30:slope);
  float ra=dot(rate,vec3(b-a)),rb=dot(rate,vec3(c-b)),rc=dot(rate,vec3(endCorner-c));
  vec4 bary=weights+(crossing-t)*vec4(-ra,ra-rb,rb-rc,rc);
  bool face=min(min(abs(bary.x),abs(bary.y)),min(abs(bary.z),abs(bary.w)))<4e-5;
  bool duplicate=face&&previousFace&&crossing-previous<=16.*1.1920929e-7*max(abs(crossing),1.);
  int equal=0;for(int i=0;i<4;i++)if(values[i]==level)equal++;
  bool polygon=any(greaterThan(values,vec4(level)))||equal>=3;
  if(polygon&&any(lessThan(values,vec4(level)))&&any(greaterThanEqual(values,vec4(level)))&&abs(slope)>1e-20&&crossing>=t-1e-6&&crossing<=end+1e-6&&crossing>previous&&!duplicate){
   vec3 world=origin+dir*(entered+crossing)+offset;vec4 view=toView*vec4(world,1),clip=projectionMatrix*view;
   float depth=.5+.5*clip.z/clip.w;
   if(depth<=opaque+1e-7){
    vec4 colour=mix(paint(a,b,c,endCorner,bary,false),paint(a,b,c,endCorner,bary,true),across);
    vec3 n=normalize(normalToView*(-gradient*shape));if(n.z<0.)n=-n;
    vec3 light=normalize(vec3(-.45,.55,.70));float lambert=max(dot(n,light),0.);
    float highlight=pow(max(dot(n,normalize(light+vec3(0,0,1))),0.),48.);
    vec3 shaded=min(colour.rgb*(.5+.5*lambert)+vec3(.35*highlight),vec3(1));
    float edge=1.-n.z,alpha=clamp(opacity*colour.a*(1.+.6*edge*edge),0.,.995);
    float z=-view.z/200.,weight=clamp(alpha*.03/(1e-5+z*z*z*z),1e-2,3e3);
    sum+=vec4(shaded*alpha*weight,alpha*weight);loss+=-log(1.-alpha);if(alpha>0.)nearest=min(nearest,depth);
    // Past 99% covered, what lies behind moves the pixel by under one part in a hundred, as in gpu/shader-density.ts.
    if(loss>4.6)break;
   }
   previous=crossing;previousFace=face;
  }
  t=end;
 }
 if(sum.a<=0.)discard;gl_FragDepth=nearest;
 if(oit>.5){accum=sum;reveal=vec4(loss,0,0,0);}else{accum=vec4(sum.rgb/sum.a,1.-exp(-loss));reveal=vec4(0);}
}
`;
