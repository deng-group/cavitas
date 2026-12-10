import { SettingHeader } from "../settings/SettingHeader";


import { Row, Segmented, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { contextShown, isSequence } from "../../document/context";

import { PERIODIC_CONTEXT_INFO } from "./StructureGeometry";
import type { useStructureState } from "./StructureState";
export function NeighbourSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, patch } = context;
// A single frame opens with periodic context off (user, 2026-11-06) and can turn it on (user, 2026-12-07); with no run
// to cover, its copies are those within the padding: its switch turns "manual" coverage on and off, leaving the bonds
// completed across faces as they were, and the coverage choice is not shown.
const sequence = isSequence(context.document);
const shown = contextShown(settings, context.document);
const oneCell = settings.repeat.a.count * settings.repeat.b.count * settings.repeat.c.count === 1;
return (<Fold
        id="structure.neighbours"
        title="Neighbouring cells"
        value={settings.periodicOpacity.toFixed(2)}
      >
        {oneCell && <p className="fold-reason">One cell is drawn, so these three fade nothing until Repeat draws more.</p>}
        <div className={`grid gap-0.5 ${oneCell ? "fold-inactive" : ""}`}>
        <SliderRow settingKey="periodicOpacity"
          value={settings.periodicOpacity}
          onChange={(periodicOpacity) => patch({ periodicOpacity })}
        />
        <SliderRow settingKey="periodicGuestOpacity"
          value={settings.periodicGuestOpacity}
          onChange={(periodicGuestOpacity) => patch({ periodicGuestOpacity })}
        />
        {/* The cavities' copies in the other cells: a shortcut to the pinned copy opacity (Cavities, Copies). */}
        <SliderRow settingKey="periodicCavityOpacity" label="Cavities"
          value={settings.periodicCavityOpacity ?? settings.cavityOpacity * settings.periodicOpacity}
          onChange={(periodicCavityOpacity) => patch({ periodicCavityOpacity })}
        />
        </div>
        <Row settingKey="completeBondsAcrossFaces"
        >
          <Toggle
            checked={settings.completeBondsAcrossFaces}
            onChange={(completeBondsAcrossFaces) => patch({ completeBondsAcrossFaces })}
            ariaLabel="Complete bonds across cell faces"
          />
        </Row>
        <Fold
          id="structure.periodic-context"
          inactive={!shown}
          title="Periodic context"
          info={PERIODIC_CONTEXT_INFO}
          value={shown ? settings.periodicContextOpacity.toFixed(2) : "off"}
          control={
            <SettingHeader settingKey="showPeriodicContext"><Toggle
              checked={shown}
              onChange={(on) => patch(sequence ? { showPeriodicContext: on } : { showPeriodicContext: true, periodicContext: on ? "manual" : "auto" })}
              ariaLabel="Draw periodic context"
            /></SettingHeader>
          }
        >
          <SliderRow settingKey="periodicContextOpacity"
            value={settings.periodicContextOpacity}
            onChange={(periodicContextOpacity) => patch({ periodicContextOpacity })}
          />
          <Row settingKey="showGuestPeriodicContext"
          >
            <Toggle
              checked={settings.showGuestPeriodicContext}
              onChange={(showGuestPeriodicContext) => patch({ showGuestPeriodicContext })}
              ariaLabel="Draw guests in periodic context"
            />
          </Row>
          {sequence && <Row settingKey="periodicContext"
          >
            <Segmented<"auto" | "manual">
              value={settings.periodicContext}
              options={[
                { value: "auto", label: "Auto" },
                { value: "manual", label: "Manual" },
              ]}
              onChange={(periodicContext) => patch({ periodicContext })}
              ariaLabel="Periodic context coverage"
            />
          </Row>}
          {(settings.periodicContext === "manual" || !sequence) && (
            <SliderRow settingKey="boundaryPadding"
              value={settings.boundaryPadding}
              onChange={(boundaryPadding) => patch({ boundaryPadding })}
              min={0}
              max={10}
              step={0.1}
            />
          )}
        </Fold>
      </Fold>);
}
