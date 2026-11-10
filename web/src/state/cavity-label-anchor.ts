import type { CavityDocument, Vec3 } from "../types";

/** Drawing-only label anchor carried by a dressed frame, independently of its marker centre. */
type LabelledCavity = CavityDocument & { labelAnchor?: Vec3 };

export function cavityLabelAnchor(cavity: CavityDocument): Vec3 {
  return (cavity as LabelledCavity).labelAnchor ?? cavity.cartesian;
}

export function withCavityLabelAnchor(cavity: CavityDocument, labelAnchor: Vec3): CavityDocument {
  return { ...cavity, labelAnchor } as LabelledCavity;
}
