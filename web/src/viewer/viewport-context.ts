import type { Object3DEventMap, Texture, TextureEventMap } from "three";
import type { Pose } from "../types";

import type { MarkerLayers } from "./gl/marker-layers";
import type { DrawnLayer } from "../state/scene-layers";

import { Object3D } from "three";

import { type DashSites } from "./points/dashes";

import type { CameraHome } from "./frame";

import { type Tag } from "./fog";

import { type Playback } from "./playback";

import { type Runtime } from "../state/runtime";

import { type MemberStep } from "./step";

import { type Viewer } from "./gl/viewer";

import { type Positions } from "./gl/positions";
import { type DrawnScene } from "./gl/scene";

import { type ShapeLayer } from "./gl/shapes";

import type { Cell, PointSet, SceneDocument, Settings, SitePoints, Vec3 } from "../types";

import type { RefObject, Dispatch, SetStateAction } from "react";
import type { MarkOverride, FramePoses } from "../types";
export interface ViewportContext {
  runtime: Runtime;
  hostRef: RefObject<HTMLDivElement | null>;
  viewerRef: RefObject<Viewer | null>;
  sceneRef: RefObject<DrawnScene | null>;
  fadesRef: RefObject<{ arriving: Map<string, { began: number; keys: Set<string>; }>; leaving: { layer: DrawnScene; began: number; undetail: () => void; }[]; count: number; tick: number; }>;
  unplanRef: RefObject<(() => void) | null>;
  unstreamRef: RefObject<(() => void) | null>;
  texturesRef: RefObject<Positions | null>;
  cellsRef: RefObject<Cell[]>;
  tagsRef: RefObject<Tag[]>;
  marksRef: RefObject<MarkerLayers | null>;
  /** Whether the marks on screen may be carried across to those of the scene now shown. */
  continuousRef: RefObject<boolean>;
  builtRef: RefObject<string>;
  markerRootRef: RefObject<Object3D<Object3DEventMap> | null>;
  markerRef: RefObject<number>;
  frameRef: RefObject<ShapeLayer | null>;
  dashesRef: RefObject<DashSites | null>;
  hullRef: RefObject<ShapeLayer | null>;
  volumeRef: RefObject<ShapeLayer | null>;
  sheetRef: RefObject<ShapeLayer | null>;
  builtCutRef: RefObject<{ cut: string; frame: number; }>;
  pendingRef: RefObject<boolean>;
  framedRef: RefObject<boolean>;
  homeRef: RefObject<CameraHome | null>;
  cameraRef: RefObject<number>;
  wasPlayingRef: RefObject<boolean>;
  playbackRef: RefObject<Playback | null>;
  cameFromRef: RefObject<number>;
  shownRef: RefObject<{ document: SceneDocument; positions: SitePoints; cursor: number; } | null>;
  stepRef: RefObject<number>;
  landsRef: RefObject<number>;
  runningStepRef: RefObject<{ step: MemberStep; settled: SitePoints; began: number; duration: number; } | null>;
  ready: boolean;
  setReady: Dispatch<SetStateAction<boolean>>;
  restored: number;
  setRestored: Dispatch<SetStateAction<number>>;
  compiledRef: RefObject<boolean>;
  document: SceneDocument;
  settings: Settings;
  boxPage: boolean;
  cutPage: boolean;
  cutDraft: { hkl: [number, number, number]; distance: number; } | null;
  boxMoving: boolean;
  boxDraft: Vec3 | null;
  immersive: boolean;
  overrides: Record<string, MarkOverride>;
  poses: Record<string, Pose>;
  framePoses: FramePoses;
  positions: SitePoints;
  playIndex: number;
  placedFrame: number;
  playing: boolean;
  seeking: boolean;
  positionsRef: { current: SitePoints; defer(work: () => SitePoints): void; };
  sceneLayers: readonly DrawnLayer[];
  structureKey: string;
  pointsOf: (withAround: () => boolean) => PointSet;
  worldPoints: PointSet;
  reachPoints: PointSet;
  requestDraw: (viewer: Viewer, { markers }?: { markers?: boolean; }) => void;
  reportCamera: (viewer: Viewer) => void;
  holdPositions: (sites: SitePoints) => void;
  fitScene: (viewer: Viewer, centralOnly: boolean) => void;
  atomsKey: string;
  opacityKey: string;
  layerKeys: string;
  frameKey: string;
  polyhedraKey: string;
  volumeKey: string;
  aroundRef: RefObject<{ value: number; target: number; tick: number; at: number; }>;
  showAround: (scene: DrawnScene) => void;
  endLeaving: (viewer: Viewer) => void;
  runFades: (viewer: Viewer) => void;
  standingLayers: () => ShapeLayer[];
  layersOf: (document: SceneDocument, settings: Settings) => readonly DrawnLayer[];
  drawFar: (document: SceneDocument, settings: Settings) => void;
  drawMarks: (rebuild?: boolean) => void;
  stepDuration: () => number;
  stepCurve: () => ((phase: number) => number);
  stopStep: () => void;
  runStep: (viewer: Viewer, scene: DrawnScene, textures: Positions, step: MemberStep, settled: SitePoints, duration: number, began?: number, curve?: (phase: number) => number) => void;
  sharedUniforms: (textures: Positions, { rendering, light }: Pick<Settings, "rendering" | "light">) => { positionsBefore: Texture<unknown, TextureEventMap>; positionsFrom: Texture<unknown, TextureEventMap>; positionsTo: Texture<unknown, TextureEventMap>; positionsAfter: Texture<unknown, TextureEventMap>; positionsShape: readonly [number, number]; lightFloor: number; lightDirection: [number, number, number]; };
  boxFrame: (document: SceneDocument, settings: Settings, editing: boolean, cells: Cell[], positions: SitePoints, textures: Positions) => ShapeLayer;
  sheetPolygon: (document: SceneDocument, settings: Settings, cells: Cell[]) => Vec3[];
  cutSheet: (document: SceneDocument, settings: Settings, cells: Cell[], textures: Positions) => ShapeLayer;
  drawn: boolean;
  setDrawn: Dispatch<SetStateAction<boolean>>;
}
