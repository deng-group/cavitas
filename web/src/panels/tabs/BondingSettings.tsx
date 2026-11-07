

import { Note, Row, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import type { useStructureState } from "./StructureState";
export function BondingSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, patch, document, declinedSummary } = context;
return (<Fold
        id="structure.bonding"
        title="Bonding"
        value={document.bonding?.description ?? "bonds perceived by the page"}
      >
        <SliderRow settingKey="stretchedBondThreshold"
          value={settings.stretchedBondThreshold}
          onChange={(stretchedBondThreshold) => patch({ stretchedBondThreshold })}
          min={0.02}
          max={0.5}
          step={0.01}
        />
        <Row settingKey="showDeclinedBonds"
        >
          <Toggle
            checked={settings.showDeclinedBonds}
            onChange={(showDeclinedBonds) => patch({ showDeclinedBonds })}
            ariaLabel="Dash the contacts the bonding rule declined"
          />
        </Row>
        {settings.showDeclinedBonds && (
          <SliderRow settingKey="declinedBondThreshold"
            value={settings.declinedBondThreshold}
            onChange={(declinedBondThreshold) => patch({ declinedBondThreshold })}
            min={0.01}
            max={document.declinedEnvelope ?? 0.25}
            step={0.01}
          />
        )}
        <Note>
          Reference: {document.bonding?.strainReference ?? "not recorded in this older scene"}.
          Greying is presentational and never changes which pairs are bonded.
        </Note>
        <Note>{declinedSummary}</Note>
      </Fold>);
}
