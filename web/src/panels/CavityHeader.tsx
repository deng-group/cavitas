import { SettingHeader } from "./settings/SettingHeader";
import { Check } from "../ui/controls";
import { useScene } from "../state/store";

/**
 * The cavities' two on/off answers on the header of every fold that draws them: whether the cavities are drawn at
 * all, and whether they are tagged, each reachable with the fold closed (user, 2026-11-07: "both the layer ... and the
 * cavity tag can have their selection on the foldable"). Check marks rather than switches, so two fit beside the
 * fold's title. The channels have no tags, so there the tag mark is not offered.
 */
export function CavityHeader() {
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const tagged = settings.cavityMode !== "channels";
  return (
    <SettingHeader settingKey="showCavities" also={["labelCavities"]}>
      <span className="inline-flex items-center gap-1">
        <Check
          label="Marker"
          checked={settings.showCavities}
          onChange={(showCavities) => patch({ showCavities })}
          ariaLabel="Draw cavity markers"
        />
        {tagged && (
          <Check
            label="Tags"
            checked={settings.labelCavities}
            disabled={!settings.showCavities}
            onChange={(labelCavities) => patch({ labelCavities })}
            ariaLabel="Show cavity labels"
          />
        )}
      </span>
    </SettingHeader>
  );
}
