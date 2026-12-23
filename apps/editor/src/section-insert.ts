/**
 * Where a section preset lands (PRE-81). Pure so it is unit-testable without
 * mounting Puck.
 *
 * - A block is selected  -> directly after it, so "add below this" does what it says.
 * - Nothing is selected  -> before a trailing footer if there is one (content
 *   dropped under a footer is almost never what anyone wants), else at the end.
 */
export function sectionInsertIndex(types: string[], selectedIndex: number | null): number {
  if (selectedIndex !== null && selectedIndex >= 0 && selectedIndex < types.length) return selectedIndex + 1;
  const last = types.length - 1;
  return last >= 0 && types[last] === "footer" ? last : types.length;
}
