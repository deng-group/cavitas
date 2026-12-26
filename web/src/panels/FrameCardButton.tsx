import { frameCard } from "../lib/frame-card";
import { DEFAULT_SETTINGS } from "../state/defaults";
import { savedLayers } from "../state/layers";
import { framesInScene } from "../state/frame-list";
import { pickedPoints, usePicked } from "../state/picked";
import { usePlayback } from "../state/playback";
import { useRuntime } from "../state/runtime";
import { useScene } from "../state/store";
import { CopyButton } from "../ui/CopyButton";
import { useViewerHandle } from "../viewer/handle";

/**
 * Home's one copy: the frame on screen and where it is looked from, as the
 * frame card (`spec/panel/frame-card.md`). Everything is read at the press, so
 * the card names the frame, the camera and the atoms on screen then.
 */
export function FrameCardButton() {
  const runtime = useRuntime();
  const handle = useViewerHandle();
  const card = () => {
    const { document, title, settings } = useScene.of(runtime).getState();
    const atoms = usePicked.of(runtime).getState().atoms;
    const points = pickedPoints(atoms, runtime);
    const frame = framesInScene(runtime) ? Math.round(usePlayback.of(runtime).getState().index) : 0;
    return frameCard({
      document: { ...document, layers: savedLayers(runtime) },
      title,
      frame,
      atoms: atoms.map((atom, index) => ({ site: atom.site, image: atom.image, at: points[index] })),
      camera: handle?.camera(),
      settings,
      defaults: DEFAULT_SETTINGS,
    });
  };
  return (
    <div className="panel-corner">
      <CopyButton text={card} title="Copy frame card" done="Frame card copied" size={36} glyph={16} tooltip="left" />
    </div>
  );
}
