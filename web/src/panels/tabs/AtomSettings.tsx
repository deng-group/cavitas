import { SettingHeader } from "../settings/SettingHeader";


import { AlertTriangle, RotateCcw } from "lucide-react";

import { sizesDepart } from "../../lib/sizes";

import { Button, ColorField, Note, Row, Segmented, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import { sitesOf } from "../../document/sites";

import { ATOM_PRESETS, ATOM_RADII_OPTIONS, PRESET_NOTE, LayerFold, OwnSizes, drawnSizes } from "./StructureSizes";
import { PartStyleControls } from "./StructureParts";
import { ContributedRow } from "../settings/SettingRow";
import { useContributed, writeContributed } from "../../feature/settings";
import { useRuntime } from "../../state/runtime";

import type { useStructureState } from "./StructureState";
export function AtomSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, patch, setPartStyle, document, resetAllPoses, frameworkElements, guestElements, scenePreset, hasGuests, edited } = context;
const runtime = useRuntime();
const contributed = [...useContributed((state) => state.settings).values()];
/** The features' own ways of drawing the atoms, and the one that is on. */
const offered = contributed.flatMap((setting) => setting.property.type === "boolean" && setting.property.drawing ? [{ ...setting, drawing: setting.property.drawing }] : []);
const chosen = offered.find((setting) => setting.value === true);
const drawn = chosen?.drawing.title ?? scenePreset;
return (<Fold
        id="structure.atoms"
        title="Atoms and bonds"
        value={drawn || `${settings.atomScale.toFixed(2)} · ${settings.stickRadius.toFixed(2)}`}
      >
        <div data-python="atom-drawing"><Segmented
          wide
          value={drawn}
          options={[...ATOM_PRESETS.map((preset) => ({
            value: preset.label,
            label: preset.label,
            title: preset.title,
          })), ...offered.map(({ drawing: { title, note } }) => ({ value: title, label: title, title: note }))]}
          onChange={(label) => {
            for (const { key, drawing } of offered) writeContributed(runtime, key, drawing.title === label);
            const preset = ATOM_PRESETS.find((entry) => entry.label === label);
            if (preset) {
              patch({
                atomRadii: preset.radii,
                atomScale: preset.scale,
                stickRadius: preset.stick,
              });
            }
          }}
          ariaLabel="How the atoms in this scene are drawn"
        /></div>
        <Note>{chosen?.drawing.note ?? PRESET_NOTE[scenePreset] ?? "A drawing of its own, from the two layers below."}</Note>
        {chosen && contributed.filter(({ namespace, key }) => namespace === chosen.namespace && key !== chosen.key).map((setting) => <ContributedRow key={setting.key} setting={setting} />)}
        <LayerFold
          id="structure.atoms.spheres"
          title="Atoms"
          size={settings.atomScale}
          onSize={(atomScale) => patch({ atomScale })}
          fallback={0.5}
        >
          <Row settingKey="atomRadii"
          >
            <Segmented
              value={settings.atomRadii}
              options={ATOM_RADII_OPTIONS}
              onChange={(atomRadii) => patch({ atomRadii })}
              ariaLabel="Radius table"
            />
          </Row>
          <SliderRow settingKey="atomScale"
            info={drawnSizes({
              symbols: sitesOf(document).symbols(),
              radii: settings.atomRadii,
              scale: settings.atomScale,
              stickRadius: settings.stickRadius,
            })}
            value={settings.atomScale}
            onChange={(atomScale) => patch({ atomScale })}
            min={0}
            max={1}
          />
        </LayerFold>
        <LayerFold
          id="structure.atoms.sticks"
          title="Bonds"
          size={settings.stickRadius}
          onSize={(stickRadius) => patch({ stickRadius })}
          fallback={0.12}
        >
          <SliderRow settingKey="stickRadius"
            value={settings.stickRadius}
            onChange={(stickRadius) => patch({ stickRadius })}
            min={0}
            max={0.4}
          />
          <Note>
            A joint is drawn at the bond's own radius whenever the atoms ask for less, so the bonds
            close their own ends and turning the atoms off leaves a licorice drawing.
          </Note>
        </LayerFold>
        {/* The two halves of the scene, under the sizes they are drawn at.
            Each holds what is true of that half and of nothing else in the
            picture -- how solid it is, whether a guest is traced, where a guest
            has been moved to -- and, first among the settings, the switch that
            lets it depart from the sizes above.

            They are inside this section rather than beside it because every one
            of those settings is an answer to the question this section asks.
            They used to sit at the top level of the tab, so `Framework` and
            `Guests` stood next to the `Atoms and bonds` whose numbers they
            override, and the panel asked one question in two places. */}
        <Fold
          id="structure.atoms.framework"
          title="Framework"
          value={`${settings.frameworkOpacity.toFixed(2)}${
            sizesDepart(settings, false) ? " \u00b7 own" : ""
          }`}
        >
          <SliderRow settingKey="frameworkOpacity"
            value={settings.frameworkOpacity}
            onChange={(frameworkOpacity) => patch({ frameworkOpacity })}
          />
          <OwnSizes guest={false} settings={settings} patch={patch} symbols={frameworkElements} />
        </Fold>
        <Fold
          id="structure.atoms.guests"
          title={
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="truncate">Guests</span>
              {!hasGuests && (
                <span
                  className="inline-grid shrink-0 place-items-center"
                  aria-label="No guests detected"
                >
                  <AlertTriangle size={11} strokeWidth={2.25} aria-hidden />
                </span>
              )}
            </span>
          }
          value={
            hasGuests
              ? `${settings.guestOpacity.toFixed(2)}${
                  sizesDepart(settings, true) ? " \u00b7 own" : ""
                } \u00b7 ${edited.length}/${document.guests.length}`
              : undefined
          }
        >
          {/* What is true of a guest and of nothing else in the picture:
              how solid the body is drawn, whether it is traced, and where it
              has been moved to. How big its atoms are is the question the
              section above asks of the whole scene, and `Own sizes` is the
              one answer that belongs to the guests alone -- set directly
              under the numbers it departs from, which is the only place two
              readings can be held against each other.

              Turned down, a loading is read through so the walls it was
              fitted to stay in the picture; traced, it is still findable once
              it has been. */}
          <SliderRow settingKey="guestOpacity"
            value={settings.guestOpacity}
            onChange={(guestOpacity) => patch({ guestOpacity })}
          />
          <OwnSizes guest settings={settings} patch={patch} symbols={guestElements} />
          <Fold
            id="structure.atoms.guests.edge"
            inactive={!settings.showGuestEdge}
            title="Edge"
            value={
              settings.showGuestEdge
                ? settings.guestEdgeThrough
                  ? "through"
                  : settings.guestEdgeWidth.toFixed(2)
                : "off"
            }
            control={
              <SettingHeader settingKey="showGuestEdge"><Toggle
                checked={settings.showGuestEdge}
                onChange={(showGuestEdge) => patch({ showGuestEdge })}
                ariaLabel="Trace every guest with a line of its own"
              /></SettingHeader>
            }
          >
            <Row settingKey="guestEdgeThrough"
            >
              <Toggle
                checked={settings.guestEdgeThrough}
                onChange={(guestEdgeThrough) => patch({ guestEdgeThrough })}
                ariaLabel="Draw the edge through what is in front of it"
              />
            </Row>
            <Row settingKey="guestEdgeColor">
              <ColorField
                value={settings.guestEdgeColor}
                onChange={(guestEdgeColor) => patch({ guestEdgeColor })}
                ariaLabel="The colour the guest edge is drawn in"
              />
            </Row>
            <SliderRow settingKey="guestEdgeWidth"
              value={settings.guestEdgeWidth}
              onChange={(guestEdgeWidth) => patch({ guestEdgeWidth })}
              min={0.01}
              max={0.3}
              step={0.01}
            />
            <SliderRow settingKey="guestEdgeOpacity"
              value={settings.guestEdgeOpacity}
              onChange={(guestEdgeOpacity) => patch({ guestEdgeOpacity })}
            />
            <Note>
              The line traces the whole molecule rather than each of its atoms, so a guest is one
              closed shape however its spheres overlap. It is a mark laid over the scene: an image
              carries it, an exported model does not.
            </Note>
            {settings.showOutline && settings.showGuestEdge && (
              <Note>The scene contour is held back on the guests while they carry this.</Note>
            )}
          </Fold>
          {/* A pose is edited on the cavity its guest sits in, so all that is
              owed here is the way back out of every edit at once. */}
          {hasGuests && (
            <div data-python="guest-pose"><Row label={`${edited.length} of ${document.guests.length} moved`}>
              <Button onClick={resetAllPoses} disabled={!edited.length}>
                <RotateCcw size={12} strokeWidth={2} aria-hidden />
                Restore
              </Button>
            </Row></div>
          )}
        </Fold>
        {(document.parts?.length ?? 0) > 0 && (
          <Fold
            id="structure.atoms.parts"
            title="Named parts"
            value={`${document.parts!.length}`}
          >
            <Note>
              Python names the atoms. These controls change only how each set is drawn; they never
              change bonding or guest detection.
            </Note>
            {document.parts!.map((part) => (
              <PartStyleControls
                key={part.name}
                part={part}
                document={document}
                settings={settings}
                set={setPartStyle}
              />
            ))}
          </Fold>
        )}
      </Fold>);
}
