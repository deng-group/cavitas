import { useStructureState } from "./StructureState";
import { RepeatSettings } from "./RepeatSettings";
import { NeighbourSettings } from "./NeighbourSettings";
import { CellEdgeSettings } from "./CellEdgeSettings";
import { BondingSettings } from "./BondingSettings";
import { AtomSettings } from "./AtomSettings";
import { PolyhedraSettings } from "./PolyhedraSettings";
import { CavitySettings } from "./CavitySettings";
import { VolumeSettings } from "./VolumeSettings";
import { MotionSettings } from "./MotionSettings";
export function StructureTab() {
const context = useStructureState();
return <>
<RepeatSettings context={context} />
<NeighbourSettings context={context} />
<CellEdgeSettings context={context} />
<BondingSettings context={context} />
<AtomSettings context={context} />
<PolyhedraSettings context={context} />
<VolumeSettings context={context} />
<CavitySettings context={context} />
<MotionSettings context={context} />
</>;
}
