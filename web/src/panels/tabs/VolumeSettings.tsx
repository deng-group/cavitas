import { SettingHeader } from "../settings/SettingHeader";
import { ColorField, Note, Row, Segmented, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { volumeModes, type VolumeMode } from "../../viewer/volume";
import type { useStructureState } from "./StructureState";

const MODE_LABELS: Record<VolumeMode, { label: string; title: string }> = {
  cloud: { label: "Cloud", title: "Dots whose number per volume follows the density" },
  surface: { label: "Surfaces", title: "Nested translucent surfaces at fractions of the peak" },
  contours: { label: "Contours", title: "Each level's outline as seen from the camera" },
};

const percent = (value: number): string => `${(100 * value).toFixed(value < 0.1 ? 1 : 0)}%`;

/** The Density fold (`spec/panel/volume.md`): shown only for a document that carries a density. */
export function VolumeSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
  const { settings, patch, document } = context;
  const record = document.volume;
  if (!record) return null;
  const modes = volumeModes(record);
  const cloud = record.cloud;
  return (
    <Fold
      id="structure.volume"
      inactive={!settings.showVolume}
      title="Density"
      value={settings.showVolume ? MODE_LABELS[settings.volumeMode].label.toLowerCase() : "off"}
      control={
        <SettingHeader settingKey="showVolume"><Toggle
          checked={settings.showVolume}
          onChange={(showVolume) => patch({ showVolume })}
          ariaLabel="Draw the density"
        /></SettingHeader>
      }
    >
      <Row settingKey="volumeMode">
        <Segmented<VolumeMode>
          value={settings.volumeMode}
          options={modes.map((value) => ({ value, ...MODE_LABELS[value] }))}
          onChange={(volumeMode) => patch({ volumeMode })}
          ariaLabel="How the density is drawn"
        />
      </Row>
      <SliderRow settingKey="volumeOpacity" value={settings.volumeOpacity} onChange={(volumeOpacity) => patch({ volumeOpacity })} />
      <Row settingKey="volumeColor">
        <ColorField value={settings.volumeColor} onChange={(volumeColor) => patch({ volumeColor })} ariaLabel="The density's colour" />
      </Row>
      <Note>
        <span className="font-mono tabular-nums">{cloud.count}</span>{" "}
        {cloud.source === "samples" && cloud.of !== null && cloud.of !== cloud.count ? `of ${cloud.of} samples` : cloud.source}
        {record.surfaces?.length ? (
          <>
            ;{" "}
            {record.surfaces.map((surface) => `${percent(surface.fraction)} of peak encloses ${percent(surface.enclosed)}`).join(", ")}
          </>
        ) : null}
        . The darkness of a
        projection is not a density.
      </Note>
    </Fold>
  );
}
