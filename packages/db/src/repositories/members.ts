import type { PoolClient } from "pg";

/**
 * PRE-90 / ADR-0019: a site's *visitors* who can sign in to see gated
 * content. Not to be confused with `SiteMember` (site-members.ts), the
 * owner's collaborators. Platform Postgres only, never a site source tree (R20).
 */
export interface VisitorMember {
  id: string;
  siteId: string;
  email: string;
  verifiedAt: Date | null;
  createdAt: Date;
}

interface MemberRow {
  id: string;
  site_id: string;
  email: string;
  code_hash: string | null;
  code_expires_at: Date | null;
  code_attempts: number;
  verified_at: Date | null;
  created_at: Date;
}

function rowToMember(row: MemberRow): VisitorMember {
  return { id: row.id, siteId: row.site_id, email: row.email, verifiedAt: row.verified_at, createdAt: row.created_at };
}

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** Idempotent: signing up twice with the same address (any case) returns the one member. */
export async function upsertMember(client: PoolClient, input: { id: string; siteId: string; email: string }): Promise<VisitorMember> {
  const result = await client.query<MemberRow>(
    `INSERT INTO members (id, site_id, email) VALUES ($1, $2, $3)
     ON CONFLICT (site_id, email) DO UPDATE SET email = EXCLUDED.email
     RETURNING *`,
    [input.id, input.siteId, normalizeEmail(input.email)],
  );
  return rowToMember(result.rows[0]!);
}

export async function getMemberByEmail(client: PoolClient, siteId: string, email: string): Promise<VisitorMember | null> {
  const result = await client.query<MemberRow>(`SELECT * FROM members WHERE site_id = $1 AND email = $2`, [siteId, normalizeEmail(email)]);
  return result.rows[0] ? rowToMember(result.rows[0]) : null;
}

export async function listMembers(client: PoolClient, siteId: string): Promise<VisitorMember[]> {
  const result = await client.query<MemberRow>(`SELECT * FROM members WHERE site_id = $1 ORDER BY created_at, id`, [siteId]);
  return result.rows.map(rowToMember);
}

/** Owner removal: the member's sessions go with the row (ON DELETE CASCADE), so access ends immediately. True if a row was removed. */
export async function deleteMember(client: PoolClient, siteId: string, memberId: string): Promise<boolean> {
  const result = await client.query(`DELETE FROM members WHERE site_id = $1 AND id = $2`, [siteId, memberId]);
  return (result.rowCount ?? 0) > 0;
}

/** Stores a fresh one-time code (hashed) and resets the attempt counter. */
export async function setMemberCode(client: PoolClient, memberId: string, input: { codeHash: string; expiresAt: Date }): Promise<void> {
  await client.query(`UPDATE members SET code_hash = $2, code_expires_at = $3, code_attempts = 0 WHERE id = $1`, [
    memberId,
    input.codeHash,
    input.expiresAt,
  ]);
}

export const MAX_CODE_ATTEMPTS = 5;

/**
 * Redeems a code. Every try (right or wrong) counts against MAX_CODE_ATTEMPTS,
 * a correct code is single-use, and an expired or exhausted code never
 * matches. Atomic in one statement so two concurrent guesses can't both pass.
 */
export async function redeemMemberCode(client: PoolClient, memberId: string, codeHash: string): Promise<boolean> {
  const result = await client.query(
    `UPDATE members SET
       code_attempts = code_attempts + 1,
       code_hash = CASE WHEN code_hash = $2 THEN NULL ELSE code_hash END,
       code_expires_at = CASE WHEN code_hash = $2 THEN NULL ELSE code_expires_at END,
       verified_at = CASE WHEN code_hash = $2 THEN COALESCE(verified_at, now()) ELSE verified_at END
     WHERE id = $1 AND code_hash IS NOT NULL AND code_expires_at > now() AND code_attempts < $3
     RETURNING (code_hash IS NULL) AS redeemed`,
    [memberId, codeHash, MAX_CODE_ATTEMPTS],
  );
  return result.rows[0]?.redeemed === true;
}

export interface MemberSession {
  id: string;
  siteId: string;
  memberId: string;
  expiresAt: Date;
}

export async function createMemberSession(
  client: PoolClient,
  input: { id: string; siteId: string; memberId: string; tokenHash: string; expiresAt: Date },
): Promise<MemberSession> {
  await client.query(
    `INSERT INTO member_sessions (id, site_id, member_id, token_hash, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [input.id, input.siteId, input.memberId, input.tokenHash, input.expiresAt],
  );
  return { id: input.id, siteId: input.siteId, memberId: input.memberId, expiresAt: input.expiresAt };
}

/** Null for an unknown, expired or other-site token; callers never learn which. */
export async function findActiveMemberSession(client: PoolClient, siteId: string, tokenHash: string): Promise<(MemberSession & { email: string }) | null> {
  const result = await client.query<{ id: string; site_id: string; member_id: string; expires_at: Date; email: string }>(
    `SELECT s.id, s.site_id, s.member_id, s.expires_at, m.email
       FROM member_sessions s JOIN members m ON m.id = s.member_id
      WHERE s.site_id = $1 AND s.token_hash = $2 AND s.expires_at > now()`,
    [siteId, tokenHash],
  );
  const row = result.rows[0];
  return row ? { id: row.id, siteId: row.site_id, memberId: row.member_id, expiresAt: row.expires_at, email: row.email } : null;
}

export async function deleteMemberSessionByHash(client: PoolClient, siteId: string, tokenHash: string): Promise<void> {
  await client.query(`DELETE FROM member_sessions WHERE site_id = $1 AND token_hash = $2`, [siteId, tokenHash]);
}

export interface GatedContent {
  blockId: string;
  body: string;
  updatedAt: Date;
}

/** Owner write: creates or replaces the protected body for one block. */
export async function upsertGatedContent(client: PoolClient, input: { id: string; siteId: string; blockId: string; body: string }): Promise<GatedContent> {
  const result = await client.query<{ block_id: string; body: string; updated_at: Date }>(
    `INSERT INTO gated_content (id, site_id, block_id, body) VALUES ($1, $2, $3, $4)
     ON CONFLICT (site_id, block_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now()
     RETURNING block_id, body, updated_at`,
    [input.id, input.siteId, input.blockId, input.body],
  );
  const row = result.rows[0]!;
  return { blockId: row.block_id, body: row.body, updatedAt: row.updated_at };
}

export async function getGatedContent(client: PoolClient, siteId: string, blockId: string): Promise<GatedContent | null> {
  const result = await client.query<{ block_id: string; body: string; updated_at: Date }>(
    `SELECT block_id, body, updated_at FROM gated_content WHERE site_id = $1 AND block_id = $2`,
    [siteId, blockId],
  );
  const row = result.rows[0];
  return row ? { blockId: row.block_id, body: row.body, updatedAt: row.updated_at } : null;
}

export async function listGatedContent(client: PoolClient, siteId: string): Promise<GatedContent[]> {
  const result = await client.query<{ block_id: string; body: string; updated_at: Date }>(
    `SELECT block_id, body, updated_at FROM gated_content WHERE site_id = $1 ORDER BY block_id`,
    [siteId],
  );
  return result.rows.map((row) => ({ blockId: row.block_id, body: row.body, updatedAt: row.updated_at }));
}
