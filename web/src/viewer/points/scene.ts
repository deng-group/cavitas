/**
 * A scene drawn through the points path, standing where the viewport keeps a built scene (`gl/scene.ts`
 * `DrawnScene`): one mesh with no WebGL draw, whose material carries the uniforms the viewer's hooks write (fog band,
 * light, opacity, veil) and whose `userData.points` is what WebGPU draws (`gpu/backend.ts`). No group, row or brick is
 * made: `groups` and `batches` are empty, and the readers that walk them ask `pointsOf` instead.
 */
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, ShaderMaterial, Vector3, type Object3D } from "three";
import type { Cell, SceneDocument, Settings, Vec3 } from "../../types";
import { channels } from "../../lib/color";
import { drawStyleFor } from "../../lib/draw-style";
import { elementColorValue } from "../../lib/colors";
import { atomRadius } from "../drawn";
import { planeOf } from "../cut-plane";
import type { Band } from "../fog";
import type { Detail } from "../gl/detail";
import type { DrawnScene } from "../gl/scene";
import { shared } from "../gl/imposters";
import { HIDDEN_PIXELS } from "../gl/primitives";
import { lightDirectionFor, lightFloorFor } from "../shading";
import { pointsSource, type PointsRun, type PointsSource } from "./source";
import type { Positions } from "../gl/positions";
import type { Layout } from "./device-profile";

/** How the points look this rebuild: each element's colour and radius, the sticks' radius, and the coverage pass. */
export interface PointsLooks {
  readonly elements: readonly { symbol: string; radius: number; colour: readonly [number, number, number] }[];
  readonly largest: number;
  readonly stickRadius: number;
  readonly coverage: boolean;
}

/** What a frame of a points scene draws: the source on the card, its looks, and the cut plane in the mesh's space. */
export interface PointsShown {
  readonly source: PointsSource;
  readonly looks: PointsLooks;
  /** Mutable so a cut change updates the plane in place, without rebuilding the scene (`cutPlane`). */
  plane: { readonly normal: Vec3; readonly offset: number } | null;
  /** The layout every frame is drawn with, set by the device test alone (`points/device-test.ts`). */
  layout?: Layout;
}

export interface PointsScene extends DrawnScene {
  readonly drawnPoints: PointsShown;
  /** Move the cut plane on the standing scene: one uniform, no rebuild (`spec/rendering/cut-plane.md`). */
  cutPlane(plane: { readonly normal: Vec3; readonly offset: number } | null): void;
}

export const isPointsScene = (scene: DrawnScene | null | undefined): scene is PointsScene =>
  Boolean(scene && "drawnPoints" in scene);

/** One source a document, kept while the geometry it was read for stands: a restyle or a cut does not read it again. */
const sources = new WeakMap<SceneDocument, { key: string; source: PointsSource }>();
const geometryKey = (settings: Settings): string =>
  JSON.stringify([settings.window, settings.completeBondsAcrossFaces, settings.stretchedBondThreshold]);

function sourceFor(document: SceneDocument, settings: Settings, run?: PointsRun): PointsSource {
  const key = geometryKey(settings) + (run ? " played" : "");
  const known = sources.get(document);
  if (known?.key === key) return known.source;
  const source = pointsSource(document, settings, run);
  sources.set(document, { key, source });
  return source;
}

/** The colour and radius of each element, as `atomRows` gives them. */
function looksOf(source: PointsSource, document: SceneDocument, settings: Settings): PointsLooks {
  const { radii, scale, stick } = drawStyleFor(settings, document, { guest: false, part: undefined });
  const elements = source.symbols.map((symbol) => {
    const value = elementColorValue(symbol, settings.saturation);
    return { symbol, radius: atomRadius(symbol, radii, scale, stick),
      colour: [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255] as const };
  });
  return { elements, largest: Math.max(0, ...elements.map((element) => element.radius)), stickRadius: stick, coverage: true };
}

/** The cut plane a points scene draws against, in the shader's space, or null with no cut. */
export function cutPlaneOf(lattice: SceneDocument["lattice"], settings: Pick<Settings, "cut" | "window">, cells: Cell[]): { readonly normal: Vec3; readonly offset: number } | null {
  const cut = planeOf(lattice, settings, cells);
  return cut ? { normal: cut.normal, offset: cut.normal[0] * cut.point[0] + cut.normal[1] * cut.point[1] + cut.normal[2] * cut.point[2] } : null;
}

/**
 * The scene `pointsRefusals` accepted, drawn through the points path. A played run's material reads `textures`, the
 * position frames its playback binds and weighs, as every scene's materials do, and `run` says how its frames are
 * packed (`points/frames.ts`).
 */
export function pointsScene(document: SceneDocument, settings: Settings, cells: Cell[], textures?: Positions, run?: PointsRun): PointsScene {
  const source = sourceFor(document, settings, run);
  const looks = looksOf(source, document, settings);
  const plane = cutPlaneOf(document.lattice, settings, cells);
  const shown: PointsShown = { source, looks, plane };
  const material = new ShaderMaterial({
    uniforms: { ...shared({ lightFloor: lightFloorFor(settings.rendering), lightDirection: lightDirectionFor(settings.light), useSites: 0,
      ...(textures && run ? { positionsBefore: textures.before, positionsFrom: textures.from, positionsTo: textures.to, positionsAfter: textures.after,
        positionsShape: textures.shape } : {}),
      groupOpacity: settings.frameworkOpacity, hideAtomBelow: HIDDEN_PIXELS, stickRadius: looks.stickRadius }) },
    vertexShader: "void main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }",
    fragmentShader: "void main() { gl_FragColor = vec4(0.0); }",
  });
  material.userData.imposter = "points";
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0], 3));
  geometry.setDrawRange(0, 0);
  const middle = new Vector3(...source.lower.map((low, axis) => (low + source.upper[axis]) / 2));
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.center.copy(middle);
  geometry.boundingSphere!.radius = middle.distanceTo(new Vector3(...source.upper)) + looks.largest;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.userData.points = shown;
  const root: Object3D = new Group();
  root.add(mesh);
  const corners = (dx: number, dy: number, dz: number) => {
    let front = -Infinity, back = Infinity;
    for (let corner = 0; corner < 8; corner += 1) {
      const along = (corner & 1 ? source.upper : source.lower)[0] * dx + (corner & 2 ? source.upper : source.lower)[1] * dy
        + (corner & 4 ? source.upper : source.lower)[2] * dz;
      front = Math.max(front, along);
      back = Math.min(back, along);
    }
    return { front, back };
  };
  const detail: Detail = {
    prepare: async () => {},
    meshes: [],
    group: () => ({ atoms: () => undefined, bonds: () => undefined, opacity: () => undefined }),
    plan: () => ({ full: true, cost: 0, whole: 0 }),
    full: () => undefined,
    depthRange: corners,
    boxRange: corners,
    values: () => undefined,
    second: () => undefined,
    atoms: source.points,
    onPlan: null,
    dispose: () => undefined,
  };
  const fogColor = new Vector3(1, 1, 1);
  return {
    drawnPoints: shown,
    root,
    batches: [],
    restock: () => undefined,
    cells,
    groups: [],
    detail,
    materials: [material],
    opacity: (_key, alpha) => (material.uniforms.groupOpacity.value = alpha),
    uniform(name, value) {
      const slot = material.uniforms[name];
      if (slot) slot.value = value;
    },
    fog(band: Band | null, color: string, defaultLevel = band?.level ?? 0) {
      const rgb = channels(color) ?? [255, 255, 255];
      fogColor.set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      material.uniforms.fogColor.value = fogColor;
      material.uniforms.fogLevel.value = band ? defaultLevel : 0;
      material.uniforms.fogNear.value = band ? band.near : 0;
      material.uniforms.fogFar.value = band ? band.far : 1;
    },
    light(floor, direction) {
      material.uniforms.lightFloor.value = floor;
      (material.uniforms.lightDirection.value as Vector3).set(...direction);
    },
    outline: () => undefined,
    farLayers: () => undefined,
    guestEdge: () => undefined,
    edgeOpacity: () => undefined,
    blended: () => undefined,
    veil: (_key, amount) => (material.uniforms.groupVeil.value = amount),
    shown: (_key, on) => (material.visible = on),
    looks: () => ({ opacity: material.uniforms.groupOpacity.value as number, veil: material.uniforms.groupVeil.value as number,
      blended: false, shown: material.visible, fog: [fogColor.x, fogColor.y, fogColor.z] }),
    cutPlane(next) {
      shown.plane = next;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      root.clear();
    },
  };
}
