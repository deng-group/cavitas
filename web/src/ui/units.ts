/** A label written "Width · Å" is the name "Width" and the unit "Å"; the unit is shown inside the number field, the full label stays the accessible name. */
export function splitUnit(label: string): { name: string; unit?: string } {
  const at = label.lastIndexOf(" · ");
  if (at < 0) return { name: label };
  const unit = label.slice(at + 3);
  if (unit.length > 3 || /[a-z]{3}/i.test(unit)) return { name: label };
  return { name: label.slice(0, at), unit };
}
