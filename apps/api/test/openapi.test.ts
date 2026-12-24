import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { buildOpenApiDocument } from "../src/openapi.js";

const SNAPSHOT = fileURLToPath(new URL("../../../docs/openapi.json", import.meta.url));

describe("buildOpenApiDocument", () => {
  it("converts :params, sorts deterministically, and drops non-contract routes", () => {
    const doc = buildOpenApiDocument([
      { method: "POST", url: "/v1/sites/:siteId/publish" },
      { method: "GET", url: "/v1/sites/:siteId" },
      { method: "HEAD", url: "/v1/sites/:siteId" },
      { method: "GET", url: "/health" },
      { method: "POST", url: "/v1/dev/stripe/:accountId/advance" },
      { method: "POST", url: "/v1/runtime/forms/:formId/submissions" },
    ]);
    expect(Object.keys(doc.paths)).toEqual(["/v1/runtime/forms/{formId}/submissions", "/v1/sites/{siteId}", "/v1/sites/{siteId}/publish"]);
    expect(doc.paths["/v1/sites/{siteId}"]!.get!.parameters).toEqual([
      { name: "siteId", in: "path", required: true, schema: { type: "string" } },
    ]);
    expect(doc.paths["/v1/runtime/forms/{formId}/submissions"]!.post!["x-prefab-surface"]).toBe("runtime");
    expect(doc.paths["/v1/sites/{siteId}"]!.head).toBeUndefined();
  });
});

// Never connected to — routes register without touching the pool, the same
// approach cors.test.ts takes.
describe("the generated API contract", () => {
  let app: FastifyInstance;
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: "postgres://unused:unused@127.0.0.1:1/unused" });
    app = buildApp({ pool, bundleStoreDir: "/tmp/prefab-openapi-test-bundles", assetStoreDir: "/tmp/prefab-openapi-test-assets" });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it("stamps every response with the API version", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.headers["x-prefab-api-version"]).toBe("1");
  });

  it("matches docs/openapi.json — a route change must be a reviewed diff (run with UPDATE_OPENAPI=1 to regenerate)", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/openapi.json" });
    expect(res.statusCode).toBe(200);
    const generated = `${JSON.stringify(res.json(), null, 2)}\n`;
    if (process.env.UPDATE_OPENAPI === "1") writeFileSync(SNAPSHOT, generated);
    expect(generated).toBe(readFileSync(SNAPSHOT, "utf8"));
  });
});
