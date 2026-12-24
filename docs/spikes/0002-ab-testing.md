# Spike: A/B testing vs the static-first publish model (PRE-80)

- **Status**: Findings and recommendation. No ADR change proposed.
- **Date**: 2026-12-24
- **Question**: Can we run experiments without giving up what ADR-0007 bought
  (immutable bundles, pointer-swap publish and rollback, export that still works)?

## Constraints from the current model

- A publish is an **immutable, content-addressed bundle**; going live is a
  pointer swap (ADR-0007). Rollback is a swap back.
- Pages are served statically at the edge; dynamic behaviour is islands calling
  the runtime API. Page views are planned as first-party, **cookie-free**
  counts (QUESTIONS 2.6).
- Exports (ADR-0010) must work elsewhere. Anything that needs our edge to pick a
  variant does not survive eject.

## Where an experiment could live

| Approach | Variant chosen | Cost to the model |
|---|---|---|
| 1. Server-side split at the edge | Worker picks bundle A or B per request | Two live bundles per site breaks "one pointer = the site"; needs a sticky assignment (cookie or hash of IP) and a cache key per variant; export cannot reproduce it |
| 2. Client-side swap | JS in the page swaps copy after load | Flicker or layout shift (hurts the Lighthouse floor, R3), needs JS on pages that ship none, and still needs a visitor id |
| 3. Separate paths, platform just counts | Owner makes `/pricing` and `/pricing-b`, we count views and conversions per path | No change to publish or export; the "split" is owner-driven (e.g. ad targeting links to each path) |
| 4. Time-boxed sequential test | Publish A, measure, publish B, compare | Zero infrastructure; weaker statistics, but honest and rollback already exists |

## Privacy

Any approach that assigns visitors persistently needs an identifier. The
current stance is cookie-free counts. A hashed, rotating, non-stored identifier
can do per-request assignment but cannot give a visitor a consistent variant
across days, so results are noisy. Genuine experiments therefore pull toward
consent and cookies, which is the opposite of the product's current position.

## Recommendation

1. **Do not build edge or client-side splitting.** It trades away ADR-0007's
   single-pointer model and the export promise (R10/R11) for a feature outside
   the beachhead user's needs (ADR-0001).
2. If experiments are wanted, ship **3 + 4**, which fit as is:
   - first-party, cookie-free **per-path view and form-submit counts**
     (already planned) so an owner can compare two pages they built, and
   - a **publish history comparison** ("views while version X was live") that
     reuses the existing immutable publishes for a sequential test.
3. Neither needs a superseding ADR. A true randomised split needs one,
   covering consent, sticky assignment and how it behaves in export tiers.

## Open questions for Jian

- Is the ask for real randomised experiments, or for "which version converted
  better"? The cheaper options answer the second.
- Is first-party analytics (views per path, per publish) funded? It is the
  prerequisite for either.
