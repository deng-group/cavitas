import { SettingHeader } from "../settings/SettingHeader";


import { ColorField, Note, Row, SliderRow, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import { elementHex } from "../../lib/colors";

import type { useStructureState } from "./StructureState";
export function PolyhedraSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, patch, polyhedra, polyhedraRule } = context;
return (<Fold
        id="structure.polyhedra"
        inactive={polyhedra.length > 0 && !settings.showPolyhedra}
        title="Polyhedra"
        value={
          !polyhedra.length
            ? "none"
            : settings.showPolyhedra
              ? settings.polyhedraOpacity.toFixed(2)
              : "off"
        }
        control={
          polyhedra.length ? (
            <SettingHeader settingKey="showPolyhedra"><Toggle
              checked={settings.showPolyhedra}
              onChange={(showPolyhedra) => patch({ showPolyhedra })}
              ariaLabel="Draw coordination polyhedra"
            /></SettingHeader>
          ) : undefined
        }
      >
        {polyhedra.length ? (
          <>
            <SliderRow settingKey="polyhedraOpacity"
              value={settings.polyhedraOpacity}
              onChange={(polyhedraOpacity) => patch({ polyhedraOpacity })}
            />
            <Row settingKey="polyhedraColor">
              <Toggle
                checked={settings.polyhedraColor !== null}
                onChange={(one) =>
                  patch({ polyhedraColor: one ? elementHex(polyhedra.symbol(0)) : null })
                }
                ariaLabel="Draw every polyhedron in one colour"
              />
            </Row>
            {settings.polyhedraColor !== null && (
              <Row settingKey="polyhedraColor">
                <ColorField
                  value={settings.polyhedraColor}
                  onChange={(polyhedraColor) => patch({ polyhedraColor })}
                  ariaLabel="The colour every polyhedron is drawn in"
                />
              </Row>
            )}
            <Note>
              <span className="font-mono tabular-nums">{polyhedra.length}</span>{" "}
              {polyhedra.length === 1 ? "node" : "nodes"} per cell,{" "}
              {settings.polyhedraColor === null
                ? "each in the colour of the atom at its centre"
                : "all in the one colour above"}
              . The atoms stay drawn inside, so a bond leaving a node is still followed.
            </Note>
            {/*
              A solid built from a contact the bonding rule declined is a weaker
              claim than one built from bonds, so it is said rather than left to
              be inferred from a shape that looks plausible either way.
            */}
            {polyhedraRule ? <Note>{polyhedraRule}</Note> : null}
          </>
        ) : (
          <Note>
            No framework node in this structure has enough corners to enclose a solid. Polyhedra
            are built on the metal and metalloid sites, from the perceived bonds the sticks are
            drawn from plus any contact the bonding rule declined by a tenth or less.
          </Note>
        )}
      </Fold>);
}
