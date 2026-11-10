/** Connect the public engine layer renderer to one viewport's drawn positions. */
import type { ViewportContext } from "./viewport-context";
import { LayerRenderer } from "../engine/layers/renderer";
import { layersFor } from "../state/layers";
import { currentPlayback } from "./playback";
import { frameIndex } from "../state/frame-list";
import { useScene } from "../state/store";
import type { Vec3 } from "../types";
import { LayerAtoms } from "./layer-atoms";
import { hasAtomEffects } from "../engine/layers/atom-paint";
import { LayerField } from "./layer-fields";
import { drawnBox } from "./fade";
import { cellOrigin } from "./origin";
import { layerText, layerLegend } from "./layer-decoration";
import type { ShownText } from "./live-text";
import { planeOf } from "./cut-plane";

export function watchEngineLayers(ctx: ViewportContext) {
  const viewer = ctx.viewerRef.current!, layers = layersFor(ctx.runtime);
  let renderer: LayerRenderer | null = null;
  let time = 0, channelMode = false;
  const atoms = new LayerAtoms(layers); viewer.subject.add(atoms.root);
  const fields = new Map<string, LayerField>();
  const clearFields = () => { for (const field of fields.values()) field.dispose(); fields.clear(); };
  const site = new Float64Array(3);
  const sync = () => {
    atoms.invalidate();
    if (layers.entries.size && !renderer) {
      renderer = new LayerRenderer(layers); viewer.subject.add(renderer.root);
    } else if (!layers.entries.size && renderer) {
      clearFields(); viewer.subject.remove(renderer.root); renderer.dispose(); renderer = null;
    }
    viewer.invalidate();
  };
  const unsubscribe = layers.subscribe(sync); sync();
  return {
    draw() { if (!renderer) { if(channelMode) {channelMode=false;ctx.setRestored(n=>n+1);} atoms.draw(ctx.sceneRef.current, time); return; }
        const { document, settings } = useScene.of(ctx.runtime).getState();
        const standing = currentPlayback(ctx.runtime)?.standing(); time = standing ? standing.from + (standing.to - standing.from) * standing.phase : frameIndex(ctx.runtime);
        const channels = hasAtomEffects(layers,time); if(channels!==channelMode) {channelMode=channels;ctx.setRestored(n=>n+1);}
        atoms.draw(ctx.sceneRef.current,time);
        const crop = drawnBox(ctx.cellsRef.current, cellOrigin(settings));
        renderer!.draw({ time, damping: settings.smoothMotion ? settings.smoothMotionDamping : 0, matrix: document.lattice.matrix, inverse: document.lattice.inverse, ...crop,
          plane: planeOf(document.lattice, settings, ctx.cellsRef.current),
          site(index) { return ctx.texturesRef.current ? Array.from(ctx.texturesRef.current.siteAt(index, site)) as Vec3 : ctx.positionsRef.current.at(index)!; },
          copies: ctx.cellsRef.current.map(cell => cell.offset),
          shared: ctx.texturesRef.current ? ctx.sharedUniforms(ctx.texturesRef.current, settings) : {}, color: settings.cellColor });
        const used = new Set<string>();
        renderer!.fields.forEach(({ layer, sample }, index) => {
          const p = sample.primitive, key = `${layer}:${p.id}:${index}`; used.add(key);
          let field = fields.get(key);
          if (!field) { field = new LayerField(); fields.set(key, field); renderer!.root.add(field.root); }
          const d = layers.entries.get(layer)!.description;
          const cells = d.periodicity === "none" ? ctx.cellsRef.current.filter(c => c.offset.every(v => v === 0)) : ctx.cellsRef.current;
          field.update(p.field, p.fieldBlend?.field, p.fieldBlend?.mix ?? 0, document.lattice, cells, settings.window.origin,
            planeOf(document.lattice, settings, ctx.cellsRef.current), p.style?.color ?? settings.cellColor, sample.opacity * (p.style?.opacity ?? 1));
        });
        for (const [key, field] of fields) if (!used.has(key)) { renderer!.root.remove(field.root); field.dispose(); fields.delete(key); }
    },
    hasDecoration() { if(!renderer)return false; return !!renderer?.labels.length || [...layers.entries.values()].some(l => l.description.time.mode === "static" ? l.frames[0]?.atomChannels.some(c=>c.legend) || l.frames[0]?.primitives.some(p=>p.paint?.legend) : l.frames.some(f=>f?.atomChannels.some(c=>c.legend)||f?.primitives.some(p=>p.paint?.legend))); },
    text(taken: ShownText[], across?: number) { const settings = useScene.of(ctx.runtime).getState().settings; return layerText(renderer, viewer, settings, taken, ctx.cellsRef.current.map(c=>c.offset), across); },
    legend() { return layerLegend(layers,time,useScene.of(ctx.runtime).getState().settings); },
    dispose() { unsubscribe(); atoms.dispose(); viewer.subject.remove(atoms.root); clearFields(); if (renderer) { viewer.subject.remove(renderer.root); renderer.dispose(); } },
  };
}
