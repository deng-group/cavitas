/** Paired rounds are the independent samples: frames within a rotating pose cycle are correlated. */
export function stats(values) {
 if (!values.length || values.some(x => !Number.isFinite(x))) throw Error('Expected finite, nonempty measurements');
 const a=[...values].sort((a,b)=>a-b);
 const q=p=>{const x=(a.length-1)*p,i=Math.floor(x);return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(x-i);};
 const median=q(.5),deviations=values.map(x=>Math.abs(x-median)).sort((a,b)=>a-b);
 return {n:a.length,mean:values.reduce((s,x)=>s+x,0)/a.length,median,p10:q(.1),p90:q(.9),min:a[0],max:a.at(-1),iqr:q(.75)-q(.25),mad:(deviations[Math.floor((deviations.length-1)/2)]+deviations[Math.ceil((deviations.length-1)/2)])/2};
}
export function summarize(blocks, rounds) {
 const summary=[];
 for(const name of [...new Set(blocks.map(b=>b.name))]) {
  const rows=blocks.filter(b=>b.name===name), paired=[];
  for(let round=0;round<rounds;round++) {
   const arm=backend=>rows.filter(b=>b.round===round&&b.backend===backend).flatMap(b=>b.elapsed);
   const gl=stats(arm('webgl')),gpu=stats(arm('webgpu'));
   paired.push({round,webgl:gl,webgpu:gpu,ratio:gpu.mean/gl.mean,medianRatio:gpu.median/gl.median});
  }
  const cycles=[];
  for(const round of paired)for(const cycle of [...new Set(rows.filter(r=>r.round===round.round).map(r=>r.cycle))]){
   const arm=backend=>stats(rows.filter(r=>r.round===round.round&&r.cycle===cycle&&r.backend===backend).flatMap(r=>r.elapsed));
   const gl=arm('webgl'),gpu=arm('webgpu');cycles.push({round:round.round,cycle,ratio:gpu.mean/gl.mean,medianRatio:gpu.median/gl.median});
  }
  const ratios=paired.map(p=>p.ratio), spread=stats(ratios);
  // Deterministic bootstrap of ROUND ratios, never of the many correlated individual frames.
  let seed=20261107;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  const boot=[],medianBoot=[];
  for(let sample=0;sample<10000;sample++){
   let mean=0,median=0;
   for(let i=0;i<rounds;i++){const p=paired[Math.floor(random()*rounds)];mean+=p.ratio;median+=p.medianRatio;}
   boot.push(mean/rounds);medianBoot.push(median/rounds);
  }
  boot.sort((a,b)=>a-b);medianBoot.sort((a,b)=>a-b);
  const confidence95=[boot[249],boot[9749]],medianConfidence95=[medianBoot[249],medianBoot[9749]];
  const verdict=rounds<5?'insufficient-rounds':confidence95[1]<=1&&medianConfidence95[1]<=1?'at-least-as-fast':confidence95[0]>1||medianConfidence95[0]>1?'slower':'uncertain';
  summary.push({name,paired,cycles,ratio:spread,confidence95,medianConfidence95,verdict});
 }
 return summary;
}
