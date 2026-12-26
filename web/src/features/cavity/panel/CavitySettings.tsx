import { ui, useScene } from "../../../feature/ui";
import { CavityHeader } from "./CavityHeader";
import { FindCavitiesButton, NoCavities } from "./FindCavities";

const { Fold, Note, SectionLink, SliderRow } = ui;

/** The cavities' part of the Structure page: whether the picture has them, and the way to how they are drawn. */
export function CavitySettings() {
const settings = useScene((state) => state.settings);
const cavities = useScene((state) => state.document.cavities.length);
return (<Fold
        id="structure.cavities"
        title="Cavity markers"
        // A section with nothing in it has no value to state, and "none" was a
        // reading nobody could act on. The press that would give it one takes
        // that place instead; see `FindCavities.tsx`.
        value={cavities ? (settings.showCavities ? settings.cavityOpacity.toFixed(2) : "off") : undefined}
        control={
          cavities ? (
            <CavityHeader />
          ) : (
            <FindCavitiesButton />
          )
        }
      >
        {cavities ? (
          <>
            <Note>
              How every marker is drawn — its style, its fill, its outline, its tags and where it
              is repeated — is with the cavities themselves, above the list it acts on.
            </Note>
            <div className="flex justify-end pt-1">
              <SectionLink tab="cavities" fold="cavities.markers">
                Marker settings
              </SectionLink>
            </div>
          </>
        ) : (
          <NoCavities />
        )}
      </Fold>);
}

/** The cavities' copies in the other cells: a shortcut to the pinned copy opacity (Cavities, Copies). */
export function CavityCopies() {
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  return (
    <SliderRow settingKey="periodicCavityOpacity" label="Cavities"
      value={settings.periodicCavityOpacity ?? settings.cavityOpacity * settings.periodicOpacity}
      onChange={(periodicCavityOpacity) => patch({ periodicCavityOpacity })}
    />
  );
}
