

import { Note } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { FindCavitiesButton, NoCavities } from "../FindCavities";
import { CavityHeader } from "../CavityHeader";
import { SectionLink } from "../../ui/SectionLink";

import type { useStructureState } from "./StructureState";
export function CavitySettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, cavities } = context;
return (<Fold
        id="structure.cavities"
        title="Cavity markers"
        // A section with nothing in it has no value to state, and "none" was a
        // reading nobody could act on. The press that would give it one takes
        // that place instead; see `panels/FindCavities.tsx`.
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
