/**
 * The public API's contract surface (PRE-73, Q6.7): an OpenAPI 3.1 inventory
 * of every `/v1` route, generated from the routes Fastify actually
 * registered so it cannot drift from the code. It describes paths, methods
 * and path parameters; request/response bodies stay validated by the zod
 * schemas in schemas.ts and are not duplicated here.
 *
 * `docs/openapi.json` is a committed snapshot of this document and a test
 * compares them, so adding, removing or renaming a route is always a visible
 * diff in review. See docs/API-STABILITY.md for what may change when.
 */

export const API_VERSION = "1";

export interface RegisteredRoute {
  method: string;
  url: string;
}

interface Operation {
  operationId: string;
  tags: string[];
  parameters: Array<{ name: string; in: "path"; required: true; schema: { type: "string" } }>;
  responses: { default: { description: string } };
  "x-prefab-surface": "runtime" | "control-plane";
}

type OpenApiDocument = {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, Operation>>;
};

const METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function toOpenApiPath(url: string): string {
  return url.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function operationId(method: string, path: string): string {
  const words = path
    .replace(/^\/v1\//, "")
    .split("/")
    .map((segment) => (segment.startsWith("{") ? `by-${segment.slice(1, -1)}` : segment))
    .join("-");
  return `${method}-${words}`.replace(/[^A-Za-z0-9-]/g, "-");
}

export function buildOpenApiDocument(routes: RegisteredRoute[]): OpenApiDocument {
  const paths: OpenApiDocument["paths"] = {};
  const sorted = routes
    .map((route) => ({ method: route.method.toLowerCase(), path: toOpenApiPath(route.url) }))
    // /v1/dev/* is local-development scaffolding, not part of the contract.
    .filter((route) => METHODS.has(route.method) && route.path.startsWith("/v1/") && !route.path.startsWith("/v1/dev/"))
    .sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)));

  for (const { method, path } of sorted) {
    const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
      name: match[1]!,
      in: "path" as const,
      required: true as const,
      schema: { type: "string" as const },
    }));
    (paths[path] ??= {})[method] = {
      operationId: operationId(method, path),
      tags: [path.split("/")[2] ?? "v1"],
      parameters,
      responses: { default: { description: "See the response shape in the CLI/MCP command of the same name." } },
      "x-prefab-surface": path.startsWith("/v1/runtime/") ? "runtime" : "control-plane",
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "pre-fab API",
      version: API_VERSION,
      description: "Route inventory. Stability and deprecation rules: docs/API-STABILITY.md.",
    },
    paths,
  };
}
