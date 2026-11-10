/** Resolve opaque depth before translucent depth masks; used only while density is shown. */
export const densityDepth = (samples: number): string => /* wgsl */ `
@group(0) @binding(0) var depths: ${samples > 1 ? "texture_depth_multisampled_2d" : "texture_depth_2d"};
@group(0) @binding(1) var<uniform> crop: vec4f;
@vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
 let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[i],0,1);
}
@fragment fn copy(@builtin(position) p:vec4f)->@location(0) f32 {
 var depth=1.0;for(var i=0;i<${samples};i++){depth=min(depth,textureLoad(depths,vec2i(p.xy+crop.xy),${samples > 1 ? "i" : "0"}));}return depth;
}`;
