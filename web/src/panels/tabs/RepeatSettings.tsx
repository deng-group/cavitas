

import { Move, Scissors } from "lucide-react";

import { cutName } from "../Effects";

import { isRecentred } from "../../viewer/origin";

import { NumberField } from "../../ui/NumberField";
import { Note, ROW_FIELD, Row, Segmented } from "../../ui/controls";
import { Fold } from "../../ui/Fold";

import { boxName, PageEntry, AXES, MODES } from "./StructureGeometry";
import type { useStructureState } from "./StructureState";
export function RepeatSettings({ context }: { context: ReturnType<typeof useStructureState> }) {
const { settings, setRepeat, openBox, openCut, document, cells, shape } = context;
return (<Fold
        id="structure.repeat"
        title="Repeat"
        value={isRecentred(settings) ? `${shape} · ${boxName(settings)}` : shape}
      >
        {AXES.map(({ key, label }) => (
          <Row settingKey="repeat" key={key} label={label} hint={`Cells drawn along the ${label} axis`}>
            <Segmented
              value={settings.repeat[key].mode}
              options={MODES}
              onChange={(mode) => setRepeat(key, { mode })}
              ariaLabel={`Repeat direction along ${label}`}
            />
            <NumberField
              value={settings.repeat[key].count}
              onChange={(count) => setRepeat(key, { count: Math.round(count) })}
              min={1}
              max={9}
              decimals={0}
              ariaLabel={`Cells along ${label}`}
              className={`w-[4.25rem] ${ROW_FIELD}`}
            />
          </Row>
        ))}
        <div data-python="box"><PageEntry
          label="Lattice box"
          hint="The box is a window over the endless crystal: slide it, or drag it in the viewer"
          reading={boxName(settings)}
          action={
            <>
              <Move size={12} strokeWidth={2} aria-hidden />
              Move box
            </>
          }
          onOpen={openBox}
        /></div>
        <div data-python="cut"><PageEntry
          label="Cut plane"
          hint="A plane through the box at any angle; what is past it is not drawn"
          reading={cutName(settings)}
          action={
            <>
              <Scissors size={12} strokeWidth={2} aria-hidden />
              Cut
            </>
          }
          onOpen={openCut}
        /></div>
        <Note>
          <span className="font-mono tabular-nums">
            {cells.length} {cells.length === 1 ? "cell" : "cells"} &middot;{" "}
            {(document.lattice.volume * cells.length).toFixed(1)} &#8491;&sup3;
          </span>
        </Note>
      </Fold>);
}
