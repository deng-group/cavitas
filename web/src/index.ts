export { mount } from "./library/mount";
export { smoother } from "./engine/smoother";
export type { SmootherOptions } from "./engine/smoother";
export { mountWorkspace } from "./workspace/mount";
export { defineCavitasStudio, defineCavitasViewer, defineCavitasWorkspace } from "./library/element";
export type { CavitasStudioElement, CavitasWorkspaceElement } from "./library/element";
export { kernelSource, staticSource } from "./library/source";
export type { Resource, SourceInfo, Source, Options, MountedRun, Handle, HandleEvents, SceneDocument, Settings, ViewState } from "./library/types";
export type {
  ChangingRun, LinkState, Question, WorkspaceHandle, WorkspaceHost, WorkspaceOptions, WorkspacePane, WorkspaceState,
} from "./workspace/types";
export { Replica, FIELD, reconnectDelay, servedView, tabId } from "./link/replica";
export type { Change, TabRecord, Source as LinkSource } from "./link/replica";
export { WorkspaceOps, Refusal } from "./link/ops";
export type { Model as WorkspaceModel } from "./workspace/model";
export { TRAVELLING_KEYS, pythonName, settingByName, check as checkSettings } from "./settings";
export { provideCloud } from "./state/cloud";
export type { CloudProvider, CloudLinkView, CloudChange, CloudCheck, CloudStep, CloudSetup } from "./state/cloud";

export { correspondence } from "./engine/correspondence";
export type { PositionedItem, CorrespondingItem, MatchingRule, CorrespondenceOptions } from "./engine/correspondence";
export { TrackedMarkers } from "./engine/tracked-markers";
export type { MarkerSource, BandSlot as MarkerSlot, SlotPlace as MarkerPlace } from "./engine/tracked-markers";
export { resolveAnchor, prepareMarker } from "./engine/marker-types";
export type { Anchor, AnchorFrame, MarkerElement, PreparedMarker } from "./engine/marker-types";
export { markerCopies } from "./engine/marker-copies";
export type { MarkerCopy, MarkerCell, CopyStyle } from "./engine/marker-copies";
export { markerArrival } from "./engine/marker-arrival";
export { smoothMarkerSeries, LABEL_PENALTY_FACTOR } from "./engine/marker-smoothing";
export { planElementText as labels } from "./engine/labels";
export type { ElementTextSpec, ElementSpot, ElementTextMark, ElementLabel } from "./engine/labels";
export * as colormaps from "./engine/colormaps";
export { colorBar as legend, swatches as categoryLegend } from "./engine/legend";
export type { ColorBarEntry, LegendTick, Swatch as LegendSwatch } from "./engine/legend";
export type { LayerDescription, LayerPatch, LayerOperation } from "./engine/layers/schema";
export type { Layers } from "./engine/layers/set";
export { ENGINE_API } from "./feature/version";
export { readComputeAnswer } from "./feature/answer";
export { runInstalled as runInstalledFeatures } from "./feature/installed";
export type { FeatureProvider, InstalledFeature, InstalledRunner } from "./feature/installed";
export type {
  ComputeArray, ComputeHost, ComputeOptions, ComputeRequest, ComputeResult, EventValues, Feature, FeatureApi, FeatureEvent, FeatureLayers, Features,
  FeatureSettings, Hit, Property, Residues, Run, RunChanges, SettingReference, Shapes,
} from "./feature/types";

/** What a feature is written with, built in or outside (`feature/public.ts`). */
export * from "./feature/public";
