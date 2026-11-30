import type { Cell, SceneDocument, Settings } from "../types";
import type { Viewer } from "./gl/viewer";
import { volumeLayer } from "./gl/volume-layer";
import { emptyLayer } from "./gl/shapes";
import { volumeModes } from "./volume";
import { retire } from "./viewport-helpers";
import { cellOrigin } from "./origin";
import { planeOf } from "./cut-plane";
import type { ViewportContext } from "./viewport-context";

/** The density layer drawn again for the document, settings and cells given (`spec/rendering/volume-data.md`). */
export function redrawVolume(ctx: ViewportContext, viewer: Viewer, document: SceneDocument, settings: Settings, cells: readonly Cell[]): void {
  retire(ctx.volumeRef.current);
  if (ctx.volumeRef.current) viewer.subject.remove(ctx.volumeRef.current.root);
  const record = document.volume;
  const mode = settings.volumeMode;
  ctx.volumeRef.current = record && settings.showVolume && volumeModes(record).includes(mode)
    ? volumeLayer({ record, lattice: document.lattice, origin: cellOrigin(settings), cells, plane: planeOf(document.lattice, settings, cells) },
      mode, { color: settings.volumeColor, opacity: settings.volumeOpacity, dot: record.dot })
    : emptyLayer();
  viewer.subject.add(ctx.volumeRef.current.root);
  // The far cells' volume carries the density's surfaces too.
  ctx.sceneRef.current?.farCavities(document, settings);
}
