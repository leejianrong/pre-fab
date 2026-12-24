# Spike: third-party block marketplace vs ADR-0011 (PRE-79)

- **Status**: Findings and recommendation. No ADR change proposed yet.
- **Date**: 2026-12-24
- **Question**: Can we open the block contract to third-party authors without
  breaking the invariants, and what is the cheapest first step?

## What ADR-0011 rests on

First-party blocks only because running other people's code inside a customer's
site needs sandboxing, review, a stability promise and distribution, and one
mistake is a tenant-escape incident. The contract
(`docs/BLOCK_CONTRACT.md`) is public but unstable on purpose, so the door is
open without a compatibility debt.

## What a third-party block would be able to do today

A block is a module exporting a type string, a version, a zod `propsSchema`,
`defaultProps`, migrations and a React component. The component renders in the
Puck canvas (editor origin) and in the published page (the site's origin).
The invariants that constrain it:

| Invariant | What it means for outside code |
|---|---|
| ADR-0002 tokens only, enforced mechanically | A static check over our own source; not enforceable on a bundle we have not read |
| ADR-0004/0007 SSR-safe, no Puck context | Needs a review gate or an SSR smoke test per submitted block |
| ADR-0010 runtime packages never import control-plane | A submitted block must not reach the runtime API with the site's credentials |
| Invariant 5 no secrets or visitor PII in a tree | Props are customer data; a block must not exfiltrate them |

Two places the code runs matter differently:

1. **Editor origin.** Arbitrary code here can read the customer's session and
   call the API as them. This is the worst place to run untrusted code.
2. **Published page.** Static output on the tenant's domain. Arbitrary JS here
   is on the customer's origin: it can read visitor input, including forms.

## Options

**A. Stay closed (status quo).** Zero new risk. Coverage is a roadmap cost we
already pay: 44 first-party blocks and the PRE-81 section presets.

**B. "Blocks" that are data, not code.** Third parties contribute *presets and
templates* (composition of existing blocks, theme tokens, copy). These are plain
site-tree fragments, so they already obey every invariant by construction and
need only schema validation, which we have. PRE-81 `SectionPreset` is the shape.
This delivers most of the visible marketplace value (more section designs, more
templates) with no code execution.

**C. Sandboxed code blocks.** Third-party React compiled to a bundle that renders
only inside a sandboxed iframe (as the Embed block already does with
`sandbox`), talking to the host over `postMessage` with a props-in, events-out
contract. No access to the site origin. Real isolation, but: a second rendering
model beside SSR (so no SSR, worse perf and no token inheritance unless we pass
tokens in), a review and signing process, and a stability guarantee.

**D. Full in-origin third-party components.** Rejected for the same reason
ADR-0011 gives: tenant-escape risk on both origins, and unprovable token and SSR
compliance.

## Recommendation

1. Do **not** supersede ADR-0011 for code. Option D stays rejected.
2. Treat **B** as the first marketplace step and it needs no new ADR: it is
   additive and only publishes data we already validate. Concretely: a
   `section-preset` file format (ULID-free fragment plus metadata), import via the
   existing API/CLI/MCP write path (ADR-0003), and a review step for content
   (images, links) rather than code. Estimate: one card for the format and
   import, one for an in-editor browse UI. Not started.
3. Revisit **C** only when a customer need cannot be met by composition. If it
   comes, it needs its own ADR covering the sandbox contract, signing and the
   review process, and it should wait for the stability guarantee ADR-0011 defers.

## Open questions for Jian

- Is a content-only marketplace (B) enough of an answer to "third-party blocks",
  or is code extensibility the actual goal?
- Who reviews submitted presets (moderation cost), and is there revenue share?
