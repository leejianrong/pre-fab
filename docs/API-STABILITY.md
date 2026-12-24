# API stability and deprecation policy

Status: policy for the public `/v1` API (PRE-73, QUESTIONS.md 6.7). The CLI and
MCP server are thin clients over this same API (ADR-0003), so this policy covers
all three surfaces.

## The contract

- `docs/openapi.json` is the route inventory: every `/v1` path, method and path
  parameter. It is generated from the routes the server registers
  (`apps/api/src/openapi.ts`) and served live at `GET /v1/openapi.json`.
- A test fails when the committed file and the generated document differ, so a
  route added, removed or renamed is always a reviewed diff. Regenerate with
  `UPDATE_OPENAPI=1 pnpm --filter @prefab/api exec vitest run test/openapi.test.ts`.
- Every response carries `x-prefab-api-version`. The current major version is `1`.
- Request and response bodies are validated by the zod schemas in
  `apps/api/src/schemas.ts`; the OpenAPI file does not duplicate them.

## What counts as breaking

Within a major version these are **allowed**: new routes, new optional request
fields, new response fields, new enum values a client is told to tolerate.

These are **breaking** and require a new major version or the deprecation
process below: removing or renaming a route or path parameter, removing or
renaming a response field, making an optional request field required,
tightening validation, changing a field's type, changing an error code.

## Deprecation process

1. Mark the route deprecated in code and note it in the release notes.
2. Keep it working, unchanged, for at least 90 days after the notice.
3. Remove it only in a change that regenerates `docs/openapi.json`, so the
   removal is a visible diff.

Block-document shape changes are governed separately by `schema_version` and
ADR-0002; this policy covers the HTTP API.

## Not covered

`/v1/dev/*` is local-development scaffolding and is excluded from the
contract. Runtime routes (`/v1/runtime/*`) are in the contract, since published
sites call them from visitors' browsers and cannot be updated in lockstep.
