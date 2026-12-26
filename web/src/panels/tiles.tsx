import { Boxes, ChartSpline, createLucideIcon, Download, Eye, Layers, MousePointerClick, Puzzle, Settings2, Table2 } from "lucide-react";
import { useMemo, type ComponentType, type ReactNode } from "react";
import { placeOf, plainLayers, useFeatures, type ActiveFeature } from "../feature/registry";
import type { TileName } from "../feature/tile-names";
import { bootValue, useRuntime } from "../state/runtime";
import { useLayerList } from "../state/layers";
import type { PanelPlace } from "../state/store";
import { ExportTab } from "./tabs/ExportTab";
import { FeaturePage, LayersPage } from "./tabs/FeaturePage";
import { PropertiesTab } from "./tabs/PropertiesTab";
import { SceneTab } from "./tabs/SceneTab";
import { SelectionTab } from "./tabs/SelectionTab";
import { StructureTab } from "./tabs/StructureTab";
import { SummaryTab } from "./tabs/SummaryTab";

type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;

/** One tile of the panel's home: its place, its name, its icon and the page behind it. */
export interface Tile {
  /** What a host's `tiles` names it by. */
  name: string;
  key: PanelPlace;
  title: string;
  icon: Icon;
  /** Null for Settings, whose page is a list of pages the panel holds itself. */
  Panel: (() => ReactNode) | null;
}

const BUILT_IN: Partial<Record<TileName, Omit<Tile, "name" | "key">>> = {
  structure: { title: "Structure", icon: Boxes, Panel: StructureTab },
  selection: { title: "Selection", icon: MousePointerClick, Panel: SelectionTab },
  summary: { title: "Summary", icon: Table2, Panel: SummaryTab },
  properties: { title: "Properties", icon: ChartSpline, Panel: PropertiesTab },
  scene: { title: "Scene", icon: Eye, Panel: SceneTab },
  export: { title: "Export", icon: Download, Panel: ExportTab },
  settings: { title: "Settings", icon: Settings2, Panel: null },
};
const BUILT_IN_TILES: Tile[] = Object.entries(BUILT_IN).map(([name, tile]) => ({ name, key: name as TileName, ...tile! }));

const outlined = new Map<string, Icon>();
function iconOf({ icon }: ActiveFeature): Icon {
  if (!icon) return Puzzle;
  let drawn = outlined.get(icon);
  if (!drawn) outlined.set(icon, (drawn = createLucideIcon("feature", [["path", { d: icon, key: "outline" }]])));
  return drawn;
}

const LAYERS_TILE: Tile = { name: "layers", key: "layers", title: "Layers", icon: Layers, Panel: LayersPage };

/** Every page of this viewer's panel, and the tiles its home shows: the features cavitas comes with, the viewer's own, one for each other feature and one for plain layers, or those the host chose in its order. */
export function usePanelTiles(): { pages: readonly Tile[]; home: readonly Tile[] } {
  const chosen = bootValue<readonly string[]>(useRuntime(), "__CAVITAS_TILES__");
  const features = useFeatures((state) => state.features);
  const plain = plainLayers(useLayerList((state) => state.layers), features).length > 0;
  const listed = features.map(({ id, name, icon }) => `${id}\n${name}\n${icon ?? ""}`).join("\n");
  return useMemo(() => {
    const tileOf = (feature: ActiveFeature): Tile => ({ name: feature.tile ?? feature.id, key: placeOf(feature), title: feature.name, icon: iconOf(feature), Panel: () => <FeaturePage id={feature.id} /> });
    const pages = [...features.filter(({ tile }) => tile).map(tileOf), ...BUILT_IN_TILES, ...features.filter(({ tile }) => !tile).map(tileOf)];
    if (plain) pages.push(LAYERS_TILE);
    const home = chosen ? chosen.map((name) => pages.find((page) => page.name === name)).filter((page) => page !== undefined) : pages;
    return { pages, home };
    // A feature's page follows what it registers by itself; the tiles change only when a feature comes, goes or is renamed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, listed, plain]);
}
