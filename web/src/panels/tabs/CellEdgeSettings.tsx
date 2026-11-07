import { SettingHeader } from "../settings/SettingHeader";


import { ColorField, Row, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import type { useStructureState } from "./StructureState";
export function CellEdgeSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, patch } = context;
return (<Fold
        id="structure.cell"
        inactive={!settings.showUnitCell}
        title="Cell edges"
        value={
          settings.showUnitCell
            ? settings.cellWidth > 0
              ? `${settings.cellWidth.toFixed(2)} Å`
              : "hairline"
            : "off"
        }
        control={
          <SettingHeader settingKey="showUnitCell"><Toggle
            checked={settings.showUnitCell}
            onChange={(showUnitCell) => patch({ showUnitCell })}
            ariaLabel="Draw unit cell edges"
          /></SettingHeader>
        }
      >
        <Row settingKey="cellColor">
          <ColorField
            value={settings.cellColor}
            onChange={(cellColor) => patch({ cellColor })}
            ariaLabel="The colour the unit cell edges are drawn in"
          />
        </Row>
        <SliderRow settingKey="cellWidth"
          value={settings.cellWidth}
          onChange={(cellWidth) => patch({ cellWidth })}
          min={0}
          max={0.3}
          step={0.01}
        />
      </Fold>);
}
