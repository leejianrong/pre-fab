# ADR-0019: Site members — visitor identity for gated content

- **Status**: Accepted (Jian, 2026-12-25). Export tradeoff for gated content and the three new tables are approved.
- **Date**: 2026-12-24
- **Card**: PRE-75 (blocks PRE-76, the gated-content block)

## Context

Memberships let a site owner make some content visible only to signed-in
visitors. Today pre-fab has owner accounts (ADR-0008) and nothing for a site's
own visitors. Four existing decisions collide with the feature:

- **ADR-0007 static-first.** Pages are immutable public bundles at the edge.
  There is no per-request server render in which to decide "is this visitor
  allowed to see this block".
- **Invariant 5 / R20.** A site tree is exportable and shareable, so it holds no
  secrets and no visitor PII. Anything in the tree is public by definition.
- **ADR-0010.** Runtime code never imports control-plane code, and visitor
  actions go through the small runtime API.
- **ADR-0005.** Bring-your-own Stripe: we do not hold the owner's money flow.

## Decision (proposed)

1. **Passwordless email identity.** A visitor ("member") signs up with an email
   address and signs in with a one-time code or link, the same mechanism the
   owner signup already uses (verification code over the existing email sender).
   No passwords, so nothing to leak or reset.
2. **Members live in platform Postgres, never in the tree.** A new `members`
   table keyed by `site_id` under the same row-level security as every tenant
   table, plus a `member_sessions` table. Same discipline as form submissions
   (R20).
3. **Gated content is not in the static bundle.** A gated block's *protected*
   body is stored server-side, addressed by the block's ULID, and returned only by
   the runtime API to a request carrying a valid member session. The published
   HTML ships only the public teaser and a small island that fetches the body
   after sign-in. The static-first model, the pointer swap and rollback are
   unchanged.
4. **Session cookie on the tenant's own origin**, issued by the runtime API,
   `HttpOnly`, `Secure`, `SameSite=Lax`, scoped to the site. A cookie is
   unavoidable for a signed-in state; it is set only after a visitor signs in,
   so cookie-free page views (QUESTIONS 2.6) are untouched for everyone else.
5. **Paid tiers are out of this ADR.** Charging for membership builds on
   ADR-0005/ADR-0016 subscription blocks later; this ADR covers identity and
   gating only.
6. **Surfaces (ADR-0003).** Owner-side: members list/remove/export and
   gated-body write are mutations with API, CLI and MCP. Visitor-side: sign-up,
   sign-in, sign-out and fetch-gated-body are runtime endpoints, rate limited
   like form submit.

## Rejected

- **Edge gating at the CDN.** Makes the edge decide per request, needs a second
  rendering model and cannot be reproduced in an exported or self-hosted site.
- **Protected content kept in the page tree, hidden by JS.** The content ships to
  every visitor; "gated" would be cosmetic. Violates invariant 5's spirit.
- **Passwords or social login.** More attack surface and provider dependencies
  for a beachhead owner who wants a simple member list.
- **Reusing owner accounts for visitors.** Different trust level and plan
  accounting; would let a visitor reach control-plane routes.

## Consequences

- **Export tension (R10/R11).** A site with gated content is not fully captured
  by the tree. The owner export must include gated bodies and member emails as a
  separate, clearly labelled file, and the self-host runtime must implement the
  member endpoints or the gated blocks degrade to their teaser. This is the real
  cost and the main thing to confirm.
- New tables (`members`, `member_sessions`, `gated_content`) and a migration.
- Visitor PII (email) is now stored for visitors, so it needs per-record export
  and delete like submissions (PDPA/GDPR), and counts toward usage.
- Email deliverability for sign-in codes becomes a visible failure mode on
  the owner's site (PRE-7 live verification matters more).

## Open questions for Jian

1. Is the export tension acceptable (gated content leaves via a side file, not
   the tree), or must gated content stay out of v1?
2. Free members only first, or ship paid tiers together?
3. May we add the three tables when this is accepted?
