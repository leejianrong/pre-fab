// PRE-85: progress for the first-run checklist, derived from the Puck data the
// editor already holds (no new state on the server, no schema).
interface PuckItem {
  type: string;
  props: Record<string, unknown>;
}
export interface PuckLike {
  content: PuckItem[];
}

export interface ChecklistProgress {
  edited: boolean;
  addedSection: boolean;
  published: boolean;
}

function fingerprint(data: PuckLike): string {
  return JSON.stringify(
    data.content.map((item) => {
      const { id: _id, ...rest } = item.props;
      return [item.type, rest];
    }),
  );
}

export function checklistProgress(initial: PuckLike, current: PuckLike | null, published: boolean): ChecklistProgress {
  if (!current) return { edited: false, addedSection: false, published };
  const addedSection = current.content.length > initial.content.length;
  // A new section changes the fingerprint too, so "edited" means a prop
  // changed on a block that was already there.
  const keep = current.content.slice(0, initial.content.length);
  const edited = fingerprint({ content: keep }) !== fingerprint({ content: initial.content.slice(0, keep.length) });
  return { edited, addedSection, published };
}
