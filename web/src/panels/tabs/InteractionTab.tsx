import { useScene } from "../../state/store";
import { Row, Segmented, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { Shortcuts } from "../Shortcuts";
import { KEY } from "../../lib/platform";
import { plainScrollIsPage } from "../../viewer/wheel";
import type { AltScroll, CtrlScroll, PlainScroll, RotationPivot, ScrollGesture } from "../../types";

/**
 * What a scroll, a drag and a key do over the scene (`spec/panel/interaction.md`).
 *
 * In a notebook a plain scroll is the notebook's until the scene has focus.
 * A focused Auto scroll pans; Ctrl / ⌘ scroll and a pinch zoom. Every
 * binding is a setting, and the list at the foot prints them as they are set.
 */
export function InteractionTab() {
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const page = plainScrollIsPage(settings.plainScroll);

  return (
    <>
      <Fold id="interaction.scroll" title="Scroll" value={page ? "page" : "scene"}>
        <Row settingKey="plainScroll">
          <Segmented<PlainScroll>
            value={settings.plainScroll}
            options={[
              { value: "auto", label: "Auto", title: "Pan when the scene has focus; otherwise scroll the notebook" },
              { value: "page", label: "Page", title: "The page scrolls and the scene stays" },
              { value: "scene", label: "Scene", title: "The scroll moves the scene, as Two fingers says" },
            ]}
            onChange={(plainScroll) => patch({ plainScroll })}
            ariaLabel="What a plain scroll over the scene does"
          />
        </Row>
        <Row settingKey="scroll">
          <Segmented<ScrollGesture>
            value={settings.scroll}
            options={[
              { value: "auto", label: "Auto", title: "Zoom from a wheel, pan from a trackpad" },
              { value: "zoom", label: "Zoom", title: "Always zoom" },
              { value: "pan", label: "Pan", title: "Always pan; pinch to zoom" },
            ]}
            onChange={(scroll) => patch({ scroll })}
            ariaLabel="What two fingers or a scroll over the scene do"
          />
        </Row>
        <Row settingKey="ctrlScroll" label={`${KEY.bypass} scroll`}>
          <Segmented<CtrlScroll>
            value={settings.ctrlScroll}
            options={[
              { value: "zoom", label: "Zoom" },
              { value: "pan", label: "Pan" },
            ]}
            onChange={(ctrlScroll) => patch({ ctrlScroll })}
            ariaLabel={`What ${KEY.bypass} and scroll do`}
          />
        </Row>
        <Row settingKey="altScroll" label={`${KEY.fog} scroll`}>
          <Segmented<AltScroll>
            value={settings.altScroll}
            options={[
              { value: "fog", label: "Fog", title: "Raise or clear the depth fog" },
              { value: "off", label: "Off" },
            ]}
            onChange={(altScroll) => patch({ altScroll })}
            ariaLabel={`What ${KEY.fog} and scroll do`}
          />
        </Row>
      </Fold>

      {/* Twist sits beside the turn rather than inside the scroll: a roll is not
          an alternative to panning or zooming, it happens alongside both. */}
      <Fold id="interaction.drag" title="Drag" value={settings.rotateAbout}>
        <Row settingKey="rotateAbout">
          <Segmented<RotationPivot>
            value={settings.rotateAbout}
            options={[
              { value: "center", label: "Centre", title: "Turn about the middle of what is on screen" },
              { value: "pointer", label: "Pointer", title: "Turn about the atom or bond the drag started on" },
            ]}
            onChange={(rotateAbout) => patch({ rotateAbout })}
            ariaLabel="What a drag turns the scene about"
          />
        </Row>
        <Row label="Pan" hint="Always this binding; it cannot be changed">
          <span className="font-mono text-[12px] text-ink-muted">{KEY.rightDrag}</span>
        </Row>
        <Row settingKey="twist">
          <Toggle
            checked={settings.twist}
            onChange={(twist) => patch({ twist })}
            ariaLabel="Twist two fingers to roll the scene"
          />
        </Row>
        <Row settingKey="dragCellEdges">
          <Toggle
            checked={settings.dragCellEdges}
            onChange={(dragCellEdges) => patch({ dragCellEdges })}
            ariaLabel="Drag the cell edges to repeat the cell"
          />
        </Row>
      </Fold>

      <Fold id="interaction.keys" title="Shortcuts">
        <Shortcuts />
      </Fold>
    </>
  );
}
