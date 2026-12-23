// PRE-83: templates stacked their sections flush against each other (testimonial
// touching the gallery, "Visit us" touching the FAQ). This inserts the existing
// Spacer block (a theme spacing token, never a raw value; ADR-0002) before each
// section-opening block, so editor and published page stay identical.
export interface SpacedBlock {
  type: string;
}

const OPENS_SECTION = new Set([
  "heading",
  "testimonial",
  "faq",
  "contactdetails",
  "mapembed",
  "form",
  "booking",
  "eventsignup",
  "payment",
  "subscription",
]);
// A block that already carries its own lead-in space after it.
const NO_GAP_AFTER = new Set(["nav", "spacer", "heading"]);

export function spacerHeightBefore(type: string): "section" | "lg" {
  return type === "heading" ? "section" : "lg";
}

/** Items to insert, as [indexInOriginalList, height]; idempotent (never doubles up). */
export function spacingInsertions(blocks: SpacedBlock[]): Array<[number, "section" | "lg"]> {
  const out: Array<[number, "section" | "lg"]> = [];
  for (let i = 1; i < blocks.length; i++) {
    const cur = blocks[i]!;
    const prev = blocks[i - 1]!;
    if (OPENS_SECTION.has(cur.type) && !NO_GAP_AFTER.has(prev.type)) {
      out.push([i, spacerHeightBefore(cur.type)]);
    }
  }
  return out;
}
