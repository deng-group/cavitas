import { useScene } from "../../state/store";
import { useViewerHandle } from "../../viewer/handle";
import { Button, Note, Row, Section, Segmented, Toggle } from "../../ui/controls";
import { forgetEverything } from "../../state/memory";
import type { Settings } from "../../types";

/**
 * How this device keeps the panel's settings, and the way back to their defaults (Settings › Preferences).
 *
 * These were the foot of the Scene app, under the camera and the canvas they have nothing to do with; they are about
 * every viewer on the device, so they stand with the other settings that are (user, 2026-11-07: "move cache,
 * interaction, and cloud into something called setting, which also include things like if auto save preference ...,
 * reset preferences").
 */
export function PreferencesTab() {
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const resetSettings = useScene((state) => state.resetSettings);
  const handle = useViewerHandle();

  return (
    <>
      <Section>
        <h3 className="pt-1 text-[11px] font-medium text-ink-faint">Saving</h3>
        <Row settingKey="rememberSettings">
          <Toggle
            checked={settings.rememberSettings}
            onChange={(rememberSettings) => {
              if (!rememberSettings) forgetEverything();
              patch({ rememberSettings });
            }}
            ariaLabel="Remember viewer settings on this device"
          />
        </Row>
        <Row settingKey="syncSettings"
          info="Style shares how things are drawn — sizes, colours, light, haze, marker style, labels — with every open viewer on this device, while what is in the picture — the repeat, the probe, which markers, polyhedra and cross-face atoms are drawn — stays with each cell's Python call. All shares every setting but the panel's own, over what each cell's Python call named, and a viewer opened meanwhile opens on it; the link button beside Home switches it. Off sets two pictures differently side by side. Whichever is chosen here is chosen in every open viewer."
        >
          <Segmented<Settings["syncSettings"]>
            value={settings.syncSettings}
            options={[
              { value: "off", label: "Off" },
              { value: "style", label: "Style" },
              { value: "all", label: "All" },
            ]}
            onChange={(syncSettings) => patch({ syncSettings })}
            ariaLabel="Share settings across every open viewer"
          />
        </Row>
      </Section>
      <Section>
        <h3 className="pt-1 text-[11px] font-medium text-ink-faint">Reset</h3>
        <div data-python="restore-defaults"><Button
          variant="outline"
          onClick={() => {
            resetSettings();
            handle?.resetCamera();
          }}
          className="w-full"
        >
          Restore defaults
        </Button></div>
        <Note>
          Every setting and the camera go back to their defaults{settings.rememberSettings ? ", and are saved so on this device" : ""}.
        </Note>
      </Section>
    </>
  );
}
