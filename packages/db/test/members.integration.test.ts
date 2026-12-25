import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newUlid } from "@prefab/schema";
import { createPool, runMigrations, withTenantContext } from "../src/index.js";
import { createAccount, createSite } from "../src/repositories/index.js";
import {
  MAX_CODE_ATTEMPTS,
  createMemberSession,
  deleteMember,
  deleteMemberSessionByHash,
  findActiveMemberSession,
  getGatedContent,
  getMemberByEmail,
  listMembers,
  redeemMemberCode,
  setMemberCode,
  upsertGatedContent,
  upsertMember,
} from "../src/repositories/members.js";

const migrateUrl = process.env.MIGRATE_DATABASE_URL_TEST;
const appUrl = process.env.DATABASE_URL_TEST;
if (!migrateUrl || !appUrl) {
  throw new Error("MIGRATE_DATABASE_URL_TEST and DATABASE_URL_TEST must be set — see .env.example and scripts/db-up.sh");
}
const migratePool = createPool(migrateUrl);
const appPool = createPool(appUrl);

beforeAll(async () => {
  await runMigrations(migratePool);
});
afterAll(async () => {
  await migratePool.end();
  await appPool.end();
});

async function makeSite(prefix: string) {
  const owner = await withTenantContext(migratePool, {}, (client) =>
    createAccount(client, { id: newUlid(), email: `${prefix}-${newUlid()}@example.com` }),
  );
  return withTenantContext(appPool, { accountId: owner.id }, (client) =>
    createSite(client, { id: newUlid(), slug: `${prefix}-${newUlid()}`, name: prefix, ownerId: owner.id }),
  );
}

describe("visitor members (PRE-90, ADR-0019)", () => {
  it("signs a visitor up once, case-insensitively, and scopes them to their site", async () => {
    const a = await makeSite("mem-a");
    const b = await makeSite("mem-b");
    const first = await withTenantContext(appPool, { siteId: a.id }, (c) => upsertMember(c, { id: newUlid(), siteId: a.id, email: "Ada@Example.com" }));
    const again = await withTenantContext(appPool, { siteId: a.id }, (c) => upsertMember(c, { id: newUlid(), siteId: a.id, email: "ada@example.com" }));
    expect(again.id).toBe(first.id);
    expect(first.email).toBe("ada@example.com");
    // RLS: site B can neither see nor find site A's member.
    expect(await withTenantContext(appPool, { siteId: b.id }, (c) => listMembers(c, b.id))).toEqual([]);
    expect(await withTenantContext(appPool, { siteId: b.id }, (c) => getMemberByEmail(c, a.id, "ada@example.com"))).toBeNull();
  });

  it("redeems a one-time code once, rejects a wrong code, and locks after too many tries", async () => {
    const site = await makeSite("mem-code");
    const run = <T>(fn: Parameters<typeof withTenantContext<T>>[2]) => withTenantContext(appPool, { siteId: site.id }, fn);
    const m = await run((c) => upsertMember(c, { id: newUlid(), siteId: site.id, email: "x@example.com" }));
    await run((c) => setMemberCode(c, m.id, { codeHash: "good", expiresAt: new Date(Date.now() + 60_000) }));
    expect(await run((c) => redeemMemberCode(c, m.id, "bad"))).toBe(false);
    expect(await run((c) => redeemMemberCode(c, m.id, "good"))).toBe(true);
    expect(await run((c) => redeemMemberCode(c, m.id, "good"))).toBe(false); // single use
    expect((await run((c) => getMemberByEmail(c, site.id, "x@example.com")))?.verifiedAt).not.toBeNull();

    await run((c) => setMemberCode(c, m.id, { codeHash: "good", expiresAt: new Date(Date.now() + 60_000) }));
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) await run((c) => redeemMemberCode(c, m.id, "wrong"));
    expect(await run((c) => redeemMemberCode(c, m.id, "good"))).toBe(false); // exhausted

    await run((c) => setMemberCode(c, m.id, { codeHash: "old", expiresAt: new Date(Date.now() - 1000) }));
    expect(await run((c) => redeemMemberCode(c, m.id, "old"))).toBe(false); // expired
  });

  it("finds a live session by hash only within its site, and removing the member ends it", async () => {
    const a = await makeSite("mem-sess-a");
    const b = await makeSite("mem-sess-b");
    const run = <T>(siteId: string, fn: Parameters<typeof withTenantContext<T>>[2]) => withTenantContext(appPool, { siteId }, fn);
    const m = await run(a.id, (c) => upsertMember(c, { id: newUlid(), siteId: a.id, email: "s@example.com" }));
    await run(a.id, (c) => createMemberSession(c, { id: newUlid(), siteId: a.id, memberId: m.id, tokenHash: "h1", expiresAt: new Date(Date.now() + 60_000) }));
    await run(a.id, (c) => createMemberSession(c, { id: newUlid(), siteId: a.id, memberId: m.id, tokenHash: "h-expired", expiresAt: new Date(Date.now() - 1000) }));
    expect((await run(a.id, (c) => findActiveMemberSession(c, a.id, "h1")))?.email).toBe("s@example.com");
    expect(await run(a.id, (c) => findActiveMemberSession(c, a.id, "h-expired"))).toBeNull();
    expect(await run(b.id, (c) => findActiveMemberSession(c, b.id, "h1"))).toBeNull();
    await run(a.id, (c) => deleteMemberSessionByHash(c, a.id, "h1"));
    expect(await run(a.id, (c) => findActiveMemberSession(c, a.id, "h1"))).toBeNull();

    await run(a.id, (c) => createMemberSession(c, { id: newUlid(), siteId: a.id, memberId: m.id, tokenHash: "h2", expiresAt: new Date(Date.now() + 60_000) }));
    expect(await run(a.id, (c) => deleteMember(c, a.id, m.id))).toBe(true);
    expect(await run(a.id, (c) => findActiveMemberSession(c, a.id, "h2"))).toBeNull();
  });

  it("stores one gated body per block and keeps it inside its own site", async () => {
    const a = await makeSite("gate-a");
    const b = await makeSite("gate-b");
    const blockId = newUlid();
    await withTenantContext(appPool, { siteId: a.id }, (c) => upsertGatedContent(c, { id: newUlid(), siteId: a.id, blockId, body: "v1" }));
    const second = await withTenantContext(appPool, { siteId: a.id }, (c) => upsertGatedContent(c, { id: newUlid(), siteId: a.id, blockId, body: "v2" }));
    expect(second.body).toBe("v2");
    expect((await withTenantContext(appPool, { siteId: a.id }, (c) => getGatedContent(c, a.id, blockId)))?.body).toBe("v2");
    expect(await withTenantContext(appPool, { siteId: b.id }, (c) => getGatedContent(c, a.id, blockId))).toBeNull();
  });
});
