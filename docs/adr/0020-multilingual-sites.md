# ADR-0020: Multilingual sites — locale as a page-set, staged

- **Status**: Accepted (Jian, 2026-12-25). Stage A (slug-prefix locales, no schema) approved; stage B needs its own decision.
- **Date**: 2026-12-24
- **Card**: PRE-74

## Context

PLAN lists multilingual sites as out of milestone 1, with posts already
"locale-keyed from day one" (`post.locale`, default `"en"`). Pages have no
locale, and the published shell hard-codes `<html lang="en">`. A multilingual
site needs per-locale content, per-locale URLs, a way for a visitor to switch,
and correct `lang`/`hreflang` so search engines serve the right version.

Constraints: static-first (ADR-0007; every locale is just more static pages),
blocks addressed by ULID (ADR-0002), and a portable tree (ADR-0010).

## Options

**A. Convention only (no schema).** A page whose slug starts with a locale
segment (`fr/about`, `de/preise`) is that locale's page; unprefixed pages are the
site's default locale. Slugs already route by path. Needs: a known-locale list
(BCP-47 primary subtags), `lang` taken from the slug prefix at publish, a
**language switcher block** that links to the sibling slug, and `hreflang`
alternates from page SEO. All of it lives in code and page data, so there is no
migration, and the tree stays the whole truth (exports just work).
Weakness: "sibling" is a naming convention, so a renamed slug silently breaks
the link; the default locale is implicit.

**B. Explicit model.** `pages.locale` plus a `translation_group` ULID linking
translations, and a site-level `default_locale`. Robust linking and a UI that can
list "missing translations". Costs a migration (two page columns, one site
column), a tree-format change, and export/import work.

**C. One site per language.** Already possible today (site.clone, PRE-78) and
fine for owners who want fully separate sites, but there is no linking and
double the publishing.

## Recommendation

Ship **A** first, in this order, each small:
1. Publish: derive `<html lang>` from a locale slug prefix; emit `hreflang`
   alternates between pages sharing a path under different prefixes.
2. A `language-switcher` block (token-only styling) listing the locales that
   exist for the current page.
3. Editor: "Add translation" that duplicates the page under `<locale>/<slug>`
   (a composition of page.create and page.write, so API/CLI/MCP parity comes free).

Move to **B** only if owners hit the renamed-slug weakness in practice. B is
additive on top of A (the prefix convention becomes the migration source).

## Consequences

- A: zero schema. The cost is that the locale of a page is encoded in its slug.
- Page SEO (PRE-82) already gives per-page title and description, so a
  translation can carry its own.
- Posts keep using `post.locale`; the switcher should read it for blog pages
  (follow-up, not stage 1).

## Open questions for Jian

1. Approve starting with A (no schema), accepting the slug-convention weakness?
2. Any locale beyond left-to-right Latin scripts in scope for the first cut (RTL
   needs `dir` handling and token checks)?
