import { IconButton } from "./ui/index.js";
import type { ChecklistProgress } from "./first-run-checklist.js";

const STEPS: Array<{ key: keyof ChecklistProgress; label: string }> = [
  { key: "edited", label: "Edit the headline" },
  { key: "addedSection", label: "Add a section" },
  { key: "published", label: "Publish" },
];

export function FirstRunChecklist({ progress, onDismiss }: { progress: ChecklistProgress; onDismiss: () => void }) {
  const done = STEPS.filter((s) => progress[s.key]).length;
  return (
    <div className="pf-first-run" role="region" aria-label="Get started">
      <strong className="pf-first-run-title">Get started · {done}/{STEPS.length}</strong>
      <ol className="pf-first-run-steps">
        {STEPS.map((s) => (
          <li key={s.key} className={progress[s.key] ? "pf-first-run-step is-done" : "pf-first-run-step"}>
            <span aria-hidden="true">{progress[s.key] ? "✓" : "○"}</span> {s.label}
            {progress[s.key] ? <span className="pf-visually-hidden"> (done)</span> : null}
          </li>
        ))}
      </ol>
      <IconButton aria-label="Dismiss" onClick={onDismiss}>
        ✕
      </IconButton>
    </div>
  );
}
