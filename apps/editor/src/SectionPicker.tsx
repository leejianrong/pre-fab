import { usePuck } from "@puckeditor/core";
import { SECTION_PRESETS, instantiateSection } from "@prefab/blocks";
import { newUlid } from "@prefab/schema";
import { sectionInsertIndex } from "./section-insert.js";

/**
 * PRE-81: one-click, ready-made sections, shown above Puck's block list.
 *
 * Inserting goes through Puck's own `setData`, so it lands in Puck's history —
 * Ctrl/Cmd+Z undoes the whole section in one step — and every block gets a
 * fresh ULID up front, so nothing here is addressed by position (ADR-0002).
 */
export function SectionPicker() {
  const { appState, dispatch } = usePuck();

  function insert(presetId: string) {
    const preset = SECTION_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const items = instantiateSection(preset, newUlid).map((block) => ({
      type: block.type,
      props: { id: block.id, ...block.props },
    }));
    // Only a top-level selection (no zone) is a position in `content`.
    const selected = appState.ui.itemSelector;
    const selectedIndex = selected && !selected.zone ? selected.index : null;
    dispatch({
      type: "setData",
      data: (previous) => {
        const content = previous.content ?? [];
        const at = sectionInsertIndex(
          content.map((item) => item.type as string),
          selectedIndex,
        );
        return { content: [...content.slice(0, at), ...(items as typeof content), ...content.slice(at)] };
      },
    });
  }

  return (
    <section className="pf-section-picker" aria-label="Ready-made sections">
      <h3 className="pf-section-picker-title">Sections</h3>
      <p className="pf-section-picker-hint">Add a finished section in one click. Undo removes it.</p>
      <ul className="pf-section-picker-list">
        {SECTION_PRESETS.map((preset) => (
          <li key={preset.id}>
            <button type="button" className="pf-section-picker-item" onClick={() => insert(preset.id)}>
              <span className="pf-section-picker-name">{preset.name}</span>
              <span className="pf-section-picker-desc">{preset.description}</span>
            </button>
          </li>
        ))}
      </ul>
      <h3 className="pf-section-picker-title">Blocks</h3>
    </section>
  );
}
