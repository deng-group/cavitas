import { useRuntime } from "../state/runtime";
import { ExternalLink, Link2Off, LoaderCircle, Maximize2, Minimize2 } from "lucide-react";
import { useScene } from "../state/store";
import { useSelection } from "../state/selection";
import { useCamera } from "../state/camera";
import { useImmersive } from "../state/immersive";
import { IconButton } from "../ui/controls";
import { openLinkedView } from "../link/open";
import { useOpening, type OpeningState } from "../link/opening";
import { isLinkedView } from "../link/sync";
import { isShell } from "../shell/protocol";
import { openSplitWindow } from "../shell/window-link";
import { LinkBadge } from "./LinkBadge";

/**
 * What the open control is called, and what it draws, in each reading of a press.
 *
 * The name is the tooltip and the tooltip is the whole of the help, so the
 * unreachable reading spells out what to do rather than naming the trouble and
 * leaving it there. Its lines arrive from Python, which is the side that knows
 * which routes it tried.
 */
function opening(state: OpeningState, advice: readonly string[]) {
  if (state === "opening") {
    return {
      Icon: LoaderCircle,
      spin: true,
      title: "Opening a window, and checking it can reach this scene",
    };
  }
  if (state === "unreachable") {
    return {
      Icon: Link2Off,
      spin: false,
      title: ["The window cannot reach this scene.", ...advice].join("\n"),
    };
  }
  return { Icon: ExternalLink, spin: false, title: "Open synchronized window" };
}

/**
 * The window's own control: full screen in a browser, a synchronized window
 * from a notebook, and the link's health in a window that is one.
 *
 * It ends the row in the top-left corner, after the list's toggle and the
 * transport, on a lone viewer and a split page alike. A split page is one
 * window over several scenes, so there it is the page's and no pane draws one;
 * the window it opens is the whole page.
 */
export function WindowButton({ className, floating }: { className: string; floating: boolean }) {
  const runtime = useRuntime();
  const patch = useScene((state) => state.patch);
  const chrome = useScene((state) => state.settings.showChrome);
  const cameraReady = useCamera((state) => state.ready);
  const press = useOpening((state) => state.state);
  const advice = useOpening((state) => state.advice);
  const immersive = useImmersive((state) => state.active);
  const toggleImmersive = useImmersive((state) => state.toggle);
  const standalone = window.self === window.top;
  const { Icon: PressIcon, spin, title: pressTitle } = opening(press, advice);
  const skin = `${className} ${floating ? "glass" : ""}`;

  if (!chrome) return null;

  const toggleFullscreen = () => {
    if (!immersive) {
      patch({ panelOpen: false });
      useSelection.of(runtime).getState().setOpen(false);
      if (standalone) {
        const request = document.documentElement.requestFullscreen?.();
        if (request) void request.catch(() => {});
      }
    } else if (standalone && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    toggleImmersive();
  };

  if (standalone) {
    return (
      <IconButton
        title={immersive ? "Exit full screen" : "Enter full screen"}
        onClick={toggleFullscreen}
        active={immersive}
        size={36}
        className={skin}
      >
        {immersive ? (
          <Minimize2 size={16} strokeWidth={1.75} aria-hidden />
        ) : (
          <Maximize2 size={16} strokeWidth={1.75} aria-hidden />
        )}
      </IconButton>
    );
  }
  if (isLinkedView()) return <LinkBadge className={className} floating={floating} />;
  return (
    <IconButton
      title={pressTitle}
      // A split page's window is the whole page, kept alike by the page itself.
      onClick={isShell(runtime) ? openSplitWindow : () => openLinkedView(runtime)}
      disabled={(!isShell(runtime) && !cameraReady) || press === "opening"}
      size={36}
      className={`${skin} ${press === "unreachable" ? "popout-unreachable" : ""}`}
    >
      <PressIcon size={16} strokeWidth={1.75} className={spin ? "animate-turn" : undefined} aria-hidden />
    </IconButton>
  );
}
