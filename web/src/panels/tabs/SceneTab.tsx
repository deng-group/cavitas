import { SettingHeader } from "../settings/SettingHeader";
import { useScene } from "../../state/store";
import { useViewerHandle } from "../../viewer/handle";
import {
  ColorField,
  Note,
  Row,
  Segmented,
  SliderRow,
  TextField,
  Toggle,
} from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { CameraFields } from "../CameraFields";
import { AxesFold } from "../AxesFold";
import { THEMES, themed, type ThemeName } from "../../state/themes";
import { Transition } from "../Transition";
import { KEY } from "../../lib/platform";
import type { CameraPreset } from "../../viewer/camera";
import type { Projection, RenderStyle } from "../../types";

const BACKGROUNDS = ["#ffffff", "#f1f1f1", "#181818"];

const VIEWS: { value: CameraPreset; label: string; title: string }[] = [
  { value: "x", label: "X", title: "Look along the x axis" },
  { value: "y", label: "Y", title: "Look along the y axis" },
  { value: "z", label: "Z", title: "Look along the z axis" },
  { value: "iso", label: "ISO", title: "Isometric view" },
];

/**
 * The view and the surface it is drawn on, in four lines until one is opened.
 *
 * The camera is what this tab is for and starts open; the canvas is a
 * background and a haze, a line until it is opened. What a scroll, a drag and a
 * key do is the Interaction app's.
 */
export function SceneTab() {
  const settings = useScene((state) => state.settings);
  const title = useScene((state) => state.title);
  const setTitle = useScene((state) => state.setTitle);
  const patch = useScene((state) => state.patch);
  const handle = useViewerHandle();

  return (
    <>
      {/* Never put a frame control in this panel. Which frame is on screen is
          the frame list's question and the rail's: the list down the left edge
          names every frame and the rail scrubs between them, both of them
          reachable with this panel shut, and both of them there whether or not
          anybody opened Scene. A number field and a second scrub bar in here
          said the same thing a third time, one screen away from the list, and
          a playhead has one place. What stays is the transition — how a frame
          is *reached*, which is a setting and not a position. */}
      <Transition />

      <Fold id="scene.camera" title="Camera">
        {/* The numbers first, because they are the readout: the presets and the
            fit buttons below are ways of writing into them, and a control reads
            better above what it changes than below it. */}
        <CameraFields />
        <div data-python="camera-view"><Row label="Look along" hint="Turn the camera to look down an axis, or to the isometric view">
          <div className="action-group">
            {VIEWS.map((view) => (
              <button type="button" key={view.value} aria-description={view.title} onClick={() => handle?.preset(view.value)}>
                {view.label}
              </button>
            ))}
          </div>
        </Row></div>
        <div data-python="camera-fit"><Row label="Fit" hint="Frame everything drawn, or only the central cell">
          <div className="action-group">
            <button type="button" onClick={() => handle?.fit(false)}>All</button>
            <button type="button" onClick={() => handle?.fit(true)}>Central</button>
          </div>
        </Row></div>
        <Row settingKey="projection">
          <Segmented<Projection>
            value={settings.projection}
            options={[
              { value: "perspective", label: "Persp" },
              { value: "orthographic", label: "Ortho", title: "Head-on, without foreshortening" },
            ]}
            onChange={(projection) => patch({ projection })}
            ariaLabel="Camera projection"
          />
        </Row>
        <Row settingKey="spin">
          <Toggle
            checked={settings.spin}
            onChange={(spin) => patch({ spin })}
            ariaLabel="Spin the scene"
          />
        </Row>
      </Fold>

      <AxesFold />

      <Fold
        id="scene.canvas"
        title="Canvas"
        value={
          <span
            aria-hidden
            className="inline-block h-3 w-3 rounded-full ring-1 ring-line align-middle"
            style={{ background: settings.background }}
          />
        }
      >
        {/* Above the background, because it is the stronger of the two: the
            background is what the structure is drawn on and this is what the
            structure is drawn in. */}
        <Row settingKey="rendering">
          <Segmented<RenderStyle>
            value={settings.rendering}
            options={[
              {
                value: "shaded",
                label: "Full",
                title: "Full directional light: every sphere half in shadow",
              },
              {
                value: "soft",
                label: "Soft",
                title: "The same modelling, lifted off black",
              },
              {
                value: "matte",
                label: "Matte",
                title: "Almost flat colour, with the light only separating atoms",
              },
            ]}
            onChange={(rendering) => patch({ rendering })}
            ariaLabel="How hard the light falls across the atoms"
          />
        </Row>
        {/* Where it falls from, as the eye sees it: the highlight follows the
            light, and a figure turned to its best side may want it elsewhere. */}
        <SliderRow settingKey="light" settingPart="right"
          value={settings.light[0]}
          onChange={(right) => patch({ light: [Math.round(right), settings.light[1]] })}
          min={-90}
          max={90}
          step={1}
          decimals={0}
        />
        <SliderRow settingKey="light" settingPart="above"
          value={settings.light[1]}
          onChange={(up) => patch({ light: [settings.light[0], Math.round(up)] })}
          min={-90}
          max={90}
          step={1}
          decimals={0}
        />
        {/* Under the shading, because the two answer the same question from
            opposite ends: that one is how hard the light falls on a colour,
            this one is what the colour is before any light reaches it. */}
        <SliderRow settingKey="saturation"
          value={settings.saturation}
          onChange={(saturation) => patch({ saturation })}
          step={0.05}
        />
        <div data-python="theme"><Row label="Theme" hint="Sets the background, cell edges and guest edges at once; change any of them after">
          <div className="action-group">
            {(Object.keys(THEMES) as ThemeName[]).map((name) => (
              <button type="button" key={name} onClick={() => patch(themed(name))}>
                {name[0].toUpperCase() + name.slice(1)}
              </button>
            ))}
          </div>
        </Row></div>
        <Row settingKey="background" label="Background">
          <div className="swatch-row flex items-center gap-1.5">
            {BACKGROUNDS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={`Background ${color}`}
                aria-pressed={settings.background === color}
                onClick={() => patch({ background: color })}
                className={`h-5 w-5 rounded-full transition-[box-shadow,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-110 ${
                  settings.background === color
                    ? "ring-2 ring-ink ring-offset-1 ring-offset-surface"
                    : "ring-1 ring-line"
                }`}
                style={{ background: color }}
              />
            ))}
            <ColorField
              value={settings.background}
              onChange={(background) => patch({ background })}
              ariaLabel="Custom background colour"
            />
          </div>
        </Row>
        <Row settingKey="showBackground">
          <Toggle
            checked={settings.showBackground}
            onChange={(showBackground) => patch({ showBackground })}
            ariaLabel="Paint the background"
          />
        </Row>
        {/* The range runs to 10 rather than to 1 because the setting is a fog
            density, not a distance: every layer is veiled a little more than the
            one in front of it, and how much more is what this asks. The working
            part is the bottom third — past about 3 the curve has collapsed onto
            the front surface — and the rest is headroom for a scene stacked
            deeper than the ones this was tuned on. */}
        <SliderRow settingKey="fog"
          value={settings.fog}
          onChange={(fog) => patch({ fog })}
          max={10}
          step={0.05}
        />
        {settings.fog > 0 && settings.altScroll === "fog" && <Note>{KEY.fog}+scroll over the scene does the same thing.</Note>}
        {/* Beside the fog, because the two are the same job split by distance:
            the haze says which end of the structure is near, and this says
            which of two atoms at the same depth is in front. It matters most on
            the flattest shading, where the light has stopped saying it. */}
        <Row settingKey="showOutline"
        >
          <Toggle
            checked={settings.showOutline}
            onChange={(showOutline) => patch({ showOutline })}
            ariaLabel="Outline the atoms"
          />
        </Row>
        {settings.showOutline && settings.fog > 0 && (
          <Note>The contour fades with the haze, so the front layer keeps the crispest edge.</Note>
        )}
        <Row settingKey="ambientOcclusion">
          <Toggle
            checked={settings.ambientOcclusion}
            onChange={(ambientOcclusion) => patch({ ambientOcclusion })}
            ariaLabel="Ambient occlusion"
          />
        </Row>
        <Row settingKey="adaptiveResolution">
          <Toggle
            checked={settings.adaptiveResolution}
            onChange={(adaptiveResolution) => patch({ adaptiveResolution })}
            ariaLabel="Lower the resolution while the scene moves"
          />
        </Row>
        <Row settingKey="showPanelToggle">
          <Toggle
            checked={settings.showPanelToggle}
            onChange={(showPanelToggle) =>
              patch({ showPanelToggle, panelOpen: settings.panelOpen || !showPanelToggle })
            }
            ariaLabel="Show the panel toggle"
          />
        </Row>
        <Row settingKey="chromeOnHover">
          <Toggle
            checked={settings.chromeOnHover}
            onChange={(chromeOnHover) => patch({ chromeOnHover })}
            ariaLabel="Show the controls only on hover"
          />
        </Row>
        <Row settingKey="frameBesidePanel">
          <Toggle
            checked={settings.frameBesidePanel}
            onChange={(frameBesidePanel) => patch({ frameBesidePanel })}
            ariaLabel="Frame the scene beside the open panel"
          />
        </Row>
      </Fold>

      {/* The caption is edited by clicking it, which is the fastest way to it
          and the only one while the panel is shut. It is here as well because
          that affordance has to be found before it can be used, and because
          the switch beside it has nowhere else to live: a caption turned off
          leaves no words on the scene to click. Typing here and typing up
          there are the same act — one store, one caption. */}
      <Fold
        id="scene.title"
        title="Title"
        value={settings.showTitle ? undefined : "off"}
        control={
          <SettingHeader settingKey="showTitle"><Toggle
            checked={settings.showTitle}
            onChange={(showTitle) => patch({ showTitle })}
            ariaLabel="Show the scene title"
          /></SettingHeader>
        }
      >
        <div data-python="title"><TextField
          value={title}
          onChange={setTitle}
          ariaLabel="Scene title"
        /></div>
        <Note>It is drawn on the scene, so a capture carries it.</Note>
      </Fold>

    </>
  );
}
