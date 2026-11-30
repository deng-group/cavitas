import { useRuntime } from "../../state/runtime";
import { useSelection } from "../../state/selection";
import { useScene } from "../../state/store";

/**
 * Whether the scene's widgets are being edited, and the way in and out: going in shuts the panel and the list, so the
 * whole scene is the grid; coming out keeps the edit (Done) or puts the widgets back as they were (Cancel), and opens
 * again whichever of the panel and the list was open (`spec/panel/widgets.md`).
 */
export function useWidgetEditing(): { editing: boolean; start(): void; done(): void; cancel(): void } {
  const runtime = useRuntime();
  const editing = useScene((state) => state.widgetEdit !== null);
  const leave = (keep: boolean) => {
    const { strip } = useScene.of(runtime).getState().doneWidgets(keep);
    if (strip) useSelection.of(runtime).getState().setOpen(true);
  };
  return {
    editing,
    start: () => {
      const strip = useSelection.of(runtime).getState();
      useScene.of(runtime).getState().editWidgets(strip.open);
      strip.setOpen(false);
    },
    done: () => leave(true),
    cancel: () => leave(false),
  };
}
