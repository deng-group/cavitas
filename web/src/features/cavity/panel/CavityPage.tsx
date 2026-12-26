import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { ui, useScene } from "../../../feature/ui";
import type { CavityDocument } from "../document";
import { changeMarks, markDrawn } from "../by-hand";
import { cavityStyle, markerColor } from "../marks";
import { useCavities } from "./context";

const { Appearance, IconButton, MoleculePose, SectionLink, Tag } = ui;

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
  const leave = useScene((state) => state.closeItem);
  const style = useCavityStyle(cavity);
  const settings = useScene((state) => state.settings);
  const hidden = !markDrawn(settings, style);
  return (
    <>
      <IconButton title="Back to cavities (Esc)" onClick={leave} size={36}>
        <ArrowLeft size={16} strokeWidth={1.75} />
      </IconButton>
      <h2 className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium text-ink">
        <Tag
          label={cavity.label}
          color={markerColor(style.color, settings)}
          hidden={hidden}
          ariaLabel={hidden ? `${cavity.label}, hidden` : cavity.label}
        />
        <span className="font-mono text-[11px] font-normal tabular-nums text-ink-faint">
          {cavity.radius.toFixed(2)} Å
        </span>
      </h2>
    </>
  );
}

export function CavityEyeButton({ cavity }: { cavity: CavityDocument }) {
  const { api } = useCavities();
  const hidden = !useDrawn(cavity);
  return (
    <IconButton
      title={hidden ? `Show ${cavity.label}` : `Hide ${cavity.label}`}
      onClick={() => changeMarks(api.scene, [cavity.label], { hidden: !hidden })}
      size={36}
    >
      {hidden ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
    </IconButton>
  );
}

function useCavityStyle(cavity: CavityDocument) {
  const settings = useScene((state) => state.settings);
  const override = useScene((state) => state.cavityOverrides[cavity.label]);
  const document = useScene((state) => state.document);
  return cavityStyle(cavity, document, settings, override);
}

function useDrawn(cavity: CavityDocument): boolean {
  const style = useCavityStyle(cavity);
  return useScene((state) => markDrawn(state.settings, style));
}

/**
 * One cavity, and whatever sits in it, as the whole of the panel.
 *
 * The guest comes first because it is what a page is opened for: a pose is six
 * numbers, their tracks and a gizmo, and each track is only as useful as it is
 * long. How the marker is drawn follows it, under its own title. In a sequence
 * whose framework moves, the marker is the reference frame's cavity carried over
 * every frame, and the title says so rather than letting it be read as the
 * cavity of the frame on screen.
 */
export function CavityPage({ cavity }: { cavity: CavityDocument }) {
  const { api } = useCavities();
  const settings = useScene((state) => state.settings);
  const override = useScene((state) => state.cavityOverrides[cavity.label]);
  const hasGuest = useScene((state) => state.document.guests.some((guest) => guest.label === cavity.label));
  const document = useScene((state) => state.document);
  const style = cavityStyle(cavity, document, settings, override);
  const followed = useScene((state) => Boolean(state.document.frames?.cavityTrack));
  const carried = api.run.moving && !followed;
  return (
    <div data-python="cavity-overrides"><div data-cavity-page={cavity.label} className="grid gap-4 pt-1">
      {hasGuest && (
        <section className="grid gap-2">
          <h3 className="text-[11px] text-ink-faint">Guest</h3>
          <MoleculePose label={cavity.label} />
        </section>
      )}
      <section className="grid gap-1">
        <h3
          className="text-[11px] text-ink-faint"
          aria-description={carried ? "The cavity found on the reference frame, moved with the atoms around it on every other" : undefined}
        >
          {carried ? "Marker, carried by the framework" : followed ? "Marker, followed through the frames" : "Marker"}
        </h3>
        <Appearance
          name={cavity.label}
          color={style.color}
          drawn={markerColor(style.color, settings)}
          opacity={style.opacity}
          onColor={(color) => changeMarks(api.scene, [cavity.label], { color })}
          onOpacity={(opacity) => changeMarks(api.scene, [cavity.label], { opacity })}
        />
        <div className="flex justify-end">
          <SectionLink tab="cavities" fold="cavities.markers">
            Marker settings
          </SectionLink>
        </div>
      </section>
    </div></div>
  );
}
