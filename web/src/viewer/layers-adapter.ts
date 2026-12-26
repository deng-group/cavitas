/** Connect the public engine layer renderer to one viewport's drawn positions. */
import type { ViewportContext } from "./viewport-context";
import { LayerRenderer } from "../engine/layers/renderer";
import { layersFor } from "../state/layers";
import { playheadTime } from "./playback";
import { useScene } from "../state/store";
import type { Vec3 } from "../types";
import { LayerAtoms } from "./layer-atoms";
import { LayerField } from "./layer-fields";
import { drawnBox } from "./fade";
import { cellOrigin } from "./origin";
import { keyEntries, layerText, layerLegend } from "./layer-decoration";
import { homesOf } from "./box-images";
import { crossing, type SurfaceMet } from "./field-hit";
import type { LiveKey } from "./live-key";
import type { ShownText } from "./live-text";
import { planeOf } from "./cut-plane";
import type { DrawnScene } from "./gl/scene";
import type { Positions } from "./gl/positions";
import type { DrawnSizes } from "./points/pick";
import { siteSize, siteSizes } from "../engine/layers/atom-paint";
import type { CoverScene } from "./covering";
import { pieceSolids } from "./covering-pieces";
import { namedSites, type NamedSites } from "./points/dashes";
import { isPointsScene } from "./points/scene";
import { sitesNamed } from "../engine/layers/points";
import { pointColumns } from "../engine/layers/rows";
import { Vector2 } from "three";
import type { DepthRange } from "./fog";
import type { LayerDrawContext } from "../engine/layers/renderer";

/** The uniforms of the first of a scene's own materials: where its atoms stand, its light and its haze. */
const slotsOf = (scene: DrawnScene | null) => (scene?.batches[0]?.material ?? scene?.materials[0])?.uniforms ?? null;

export function watchEngineLayers(ctx: ViewportContext) {
  const viewer = ctx.viewerRef.current!, layers = layersFor(ctx.runtime);
  let renderer: LayerRenderer | null = null;
  let time = 0;
  let stood: LayerDrawContext | null = null;
  const atoms = new LayerAtoms(layers); viewer.subject.add(atoms.root);
  const fields = new Map<string, LayerField>();
  const clearFields = () => { for (const field of fields.values()) field.dispose(); fields.clear(); };
  const place = new Float64Array(3) as unknown as Vec3;
  // A points scene's textures hold one texel, or packed frames only its own pass reads: the sites its layers name are read from textures of their own (`points/dashes.ts`).
  let named: { sites: NamedSites; from: Positions; scene: LayerDrawContext["scene"]; index: NamedSites["index"]; at(texel: number): Vec3 } | null = null;
  const forgetNamed = () => { named?.sites.dispose(); named = null; };
  const namedNow = (scene: DrawnScene, textures: Positions) => {
    if (named?.from !== textures) forgetNamed();
    if (!named) {
      const sites = [...layers.entries.values()].flatMap(({ frames }) => frames).flatMap((frame) => frame?.primitives ?? []).flatMap(pointColumns).flatMap(sitesNamed);
      const own = namedSites(sites, textures, ctx.positionsRef.current), slots = slotsOf(scene)!, { positions } = own;
      named = { sites: own, from: textures, index: own.index, at: (texel) => positions.siteAt(texel, place as unknown as Float64Array) as unknown as Vec3,
        scene: { ...slots, positionsBefore: { value: positions.before }, positionsFrom: { value: positions.from }, positionsTo: { value: positions.to }, positionsAfter: { value: positions.after },
          positionsShape: { value: new Vector2(...positions.shape) } } };
    }
    named.sites.sync();
    return named;
  };
  const sync = () => {
    atoms.invalidate(); forgetNamed();
    if (layers.entries.size && !renderer) {
      renderer = new LayerRenderer(layers); viewer.subject.add(renderer.root);
    } else if (!layers.entries.size && renderer) {
      clearFields(); viewer.subject.remove(renderer.root); renderer.dispose(); renderer = null;
    }
    renderer?.invalidate();
    viewer.invalidate();
  };
  const unsubscribe = layers.subscribe(sync); sync();
  return {
    draw() { if (!renderer) { atoms.draw(ctx.sceneRef.current, time); return; }
        const { document, settings } = useScene.of(ctx.runtime).getState();
        time = playheadTime(ctx.runtime);
        for (const layer of layers.entries.values()) layer.want(time);
        atoms.draw(ctx.sceneRef.current,time);
        const textures = ctx.texturesRef.current, cells = ctx.cellsRef.current, plane = planeOf(document.lattice, settings, cells);
        const far = textures && isPointsScene(ctx.sceneRef.current) ? namedNow(ctx.sceneRef.current, textures) : undefined;
        const firstCell = [0, 1, 2].map(axis => Math.min(...cells.map(cell => cell.index[axis])));
        stood = { time, damping: settings.smoothMotion ? settings.smoothMotionDamping : 0, matrix: document.lattice.matrix, inverse: document.lattice.inverse,
          ...drawnBox(cells, cellOrigin(settings)), plane, firstCell, cells: firstCell.map((first, axis) => Math.max(...cells.map(cell => cell.index[axis])) - first + 1),
          site(index) { return textures && !far ? textures.siteAt(index, place as unknown as Float64Array) as unknown as Vec3 : ctx.positionsRef.current.at(index)!; },
          ...(!isPointsScene(ctx.sceneRef.current) && { home: homesOf(ctx.runtime)(time) }),
          scene: far ? far.scene : slotsOf(ctx.sceneRef.current), named: far, color: settings.cellColor };
        renderer!.draw(stood);
        const used = new Set<string>();
        renderer!.fields.forEach(({ id, layer: { value, description }, part }, index) => {
          const { primitive: p, next, across, opacity } = part, key = `${id}:${p.id}:${index}`; used.add(key);
          let field = fields.get(key);
          if (!field) { field = new LayerField(); fields.set(key, field); renderer!.root.add(field.root); }
          const between = (read: (shape: any) => unknown) => { const own = Number(read(p)); return next ? own + across * (Number(read(next)) - own) : own; };
          field.update(p.field, next?.field, across, document.lattice,
            description.periodicity === "none" ? cells.filter(c => c.offset.every(v => v === 0)) : cells, settings.window.origin,
            plane, value(p.style?.color) ?? settings.cellColor, opacity * between(shape => value(shape.style?.opacity) ?? 1), between(shape => value(shape.field.level)));
        });
        for (const [key, field] of fields) if (!used.has(key)) { renderer!.root.remove(field.root); field.dispose(); fields.delete(key); }
    },
    /** The nearest level surface a line of sight meets: its layer, its shape, how far along, and whether light passes through it. */
    surfaceAt(from: Vec3, ray: readonly number[]): SurfaceMet | null {
      const { document, settings } = useScene.of(ctx.runtime).getState(), cells = ctx.cellsRef.current;
      let nearest: SurfaceMet | null = null;
      for (const { id, layer: { value, description }, part } of renderer?.fields ?? []) {
        const { primitive: p, next, across } = part, own = Number(value(p.field.level));
        const level = next ? own + across * (Number(value(next.field.level)) - own) : own;
        const opacity = part.opacity * Number(value(p.style?.opacity) ?? 1);
        if (!opacity) continue;
        const away = crossing({ field: p.field, next: next?.field, across, level }, document.lattice, description.periodicity === "none" ? cells.filter(c => c.offset.every(v => v === 0)) : cells,
          settings.window.origin, planeOf(document.lattice, settings, cells), from, ray);
        if (away !== null && (!nearest || away < nearest.away)) nearest = { layer: id, shape: p.id, away, seeThrough: opacity < 1 };
      }
      return nearest;
    },
    /** How deep the shapes drawn past the displayed cells reach along a direction, for the camera to stand clear of them. */
    reach: ((x: number, y: number, z: number) => {
      const box = renderer?.bounds;
      if (!box) return null;
      const ends = [x, y, z].map((share, axis) => [share * box.low[axis], share * box.high[axis]]);
      return { front: ends.reduce((sum, pair) => sum + Math.max(...pair), 0), back: ends.reduce((sum, pair) => sum + Math.min(...pair), 0) };
    }) as DepthRange,
    /** How large the layers' values draw each atom, or undefined where they draw every one as it is. */
    sizes: (): DrawnSizes | undefined => { const { drawn } = atoms; return drawn ? { of: (site) => siteSize(layers, time, site), largest: atoms.values.reach.largest } : undefined; },
    /** What stands on the picture beside the atoms as they are listed: the layers' shapes in camera space, and how many times its own size each atom is drawn. */
    covering(inCamera: (point: Vec3) => Vec3): Pick<CoverScene, "pieces" | "sizes"> {
      const context = stood, count = ctx.positionsRef.current.length;
      const site = (index: number): Vec3 | null => { const at = context!.named ? context!.named.at(index) : context!.site!(index); return at && at.every(Number.isFinite) ? [at[0], at[1], at[2]] : null; };
      return { pieces: renderer && context ? pieceSolids(renderer.pieces(), site, inCamera) : [], sizes: siteSizes(layers, playheadTime(ctx.runtime), count) };
    },
    hasText() { return Boolean(renderer?.labels.length); },
    text(taken: ShownText[], across?: number) { return layerText(renderer, stood, viewer, useScene.of(ctx.runtime).getState().settings, taken, ctx.cellsRef.current.map(c=>c.offset), across); },
    legend() { return layerLegend(keyEntries(layers,time),useScene.of(ctx.runtime).getState().settings); },
    drawKey(key: LiveKey) { key.draw(layers,time,useScene.of(ctx.runtime).getState().settings); },
    dispose() { unsubscribe(); forgetNamed(); atoms.dispose(); viewer.subject.remove(atoms.root); clearFields(); if (renderer) { viewer.subject.remove(renderer.root); renderer.dispose(); } },
  };
}
