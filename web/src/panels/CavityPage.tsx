import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { useScene } from "../state/store";
import { sceneFrames } from "../state/playback";
import { useRuntime } from "../state/runtime";
import { cavityStyle, markerColor } from "../viewer/shapes";
import { Appearance } from "../ui/Appearance";
import { IconButton } from "../ui/controls";
import { SectionLink } from "../ui/SectionLink";
import { Tag } from "../ui/Tag";
import { PoseEditor } from "./PoseEditor";
import type { CavityDocument } from "../types";

/**
 * What a cavity's page puts in the panel's header: the way back and whose page
 * it is at the leading edge, the eye its row carried at the trailing one.
 *
 * Every level of the panel is one header over one body, so a cavity's page is
 * left the way a section is, from the top. Back goes to the list the page was
 * opened from, on the leading edge where a return belongs; Home, beside the
 * panel's own button, goes past the list to every section.
 */
export function CavityPageHeading({ cavity }: { cavity: CavityDocument }) {
  const leave = useScene((state) => state.leaveCavity);
  const style = useCavityStyle(cavity);
  const settings = useScene((state) => state.settings);
  return (
    <>
      <IconButton title="Back to cavities (Esc)" onClick={leave} size={36}>
        <ArrowLeft size={16} strokeWidth={1.75} />
      </IconButton>
      <h2 className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium text-ink">
        <Tag
          label={cavity.label}
          color={markerColor(style.color, settings)}
          hidden={style.hidden}
          ariaLabel={style.hidden ? `${cavity.label}, hidden` : cavity.label}
        />
        <span className="font-mono text-[11px] font-normal tabular-nums text-ink-faint">
          {cavity.radius.toFixed(2)} Å
        </span>
      </h2>
    </>
  );
}

export function CavityEyeButton({ cavity }: { cavity: CavityDocument }) {
  const setOverride = useScene((state) => state.setOverride);
  const style = useCavityStyle(cavity);
  return (
    <IconButton
      title={style.hidden ? `Show ${cavity.label}` : `Hide ${cavity.label}`}
      onClick={() => setOverride(cavity.label, { hidden: !style.hidden })}
      size={36}
    >
      {style.hidden ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
    </IconButton>
  );
}

function useCavityStyle(cavity: CavityDocument) {
  const settings = useScene((state) => state.settings);
  const override = useScene((state) => state.cavityOverrides[cavity.label]);
  const document = useScene((state) => state.document);
  return cavityStyle(cavity, document, settings, override);
}

/**
 * One cavity, and whatever sits in it, as the whole of the panel.
 *
 * The guest comes first because it is what a page is opened for: a pose is six
 * numbers, their tracks and a gizmo, and each track is only as useful as it is
 * long. How the marker is drawn follows it, under its own title. In a sequence
 * whose framework moves, the marker is the reference frame's cavity drawn over
 * every frame, and the title says so rather than letting it be read as the
 * cavity of the frame on screen.
 */
export function CavityPage({ cavity }: { cavity: CavityDocument }) {
  const runtime = useRuntime();
  const settings = useScene((state) => state.settings);
  const override = useScene((state) => state.cavityOverrides[cavity.label]);
  const setOverride = useScene((state) => state.setOverride);
  const hasGuest = useScene((state) => state.document.guests.some((guest) => guest.label === cavity.label));
  const document = useScene((state) => state.document);
  const style = cavityStyle(cavity, document, settings, override);
  const followed = useScene((state) => Boolean(state.document.frames?.cavityTrack));
  const reference = Boolean(sceneFrames(runtime)?.movingFramework) && !followed;
  return (
    <div data-cavity-page={cavity.label} className="grid gap-4 pt-1">
      {hasGuest && (
        <section className="grid gap-2">
          <h3 className="text-[11px] text-ink-faint">Guest</h3>
          <PoseEditor label={cavity.label} />
        </section>
      )}
      <section className="grid gap-1">
        <h3
          className="text-[11px] text-ink-faint"
          aria-description={reference ? "The cavity found on the reference frame, drawn over every frame" : undefined}
        >
          {reference ? "Reference-frame marker" : followed ? "Marker, followed through the frames" : "Marker"}
        </h3>
        <Appearance
          name={cavity.label}
          color={style.color}
          drawn={markerColor(style.color, settings)}
          opacity={style.opacity}
          onColor={(color) => setOverride(cavity.label, { color })}
          onOpacity={(opacity) => setOverride(cavity.label, { opacity })}
        />
        <div className="flex justify-end">
          <SectionLink tab="cavities" fold="cavities.markers">
            Marker settings
          </SectionLink>
        </div>
      </section>
    </div>
  );
}
