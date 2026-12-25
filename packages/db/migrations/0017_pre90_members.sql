-- PRE-90 / ADR-0019 (accepted by Jian, 2026-12-25): visitor identity for
-- gated content. Three tenant tables, same site_id RLS as every other
-- platform-only table. Visitor email is PII, so none of this ever enters a
-- site source tree (R20). `members` is the site's *visitors*; the existing
-- `site_members` table is the owner's collaborators and is unrelated.

CREATE TABLE members (
  id ulid PRIMARY KEY,
  site_id ulid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  -- Stored lowercased by the repository, so the UNIQUE below is case-insensitive.
  email text NOT NULL,
  -- Passwordless: a pending one-time sign-in code lives on the member row, hashed.
  code_hash text,
  code_expires_at timestamptz,
  code_attempts integer NOT NULL DEFAULT 0,
  -- Set the first time a code is redeemed; a member who never redeems stays unverified.
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, email)
);

CREATE TABLE member_sessions (
  id ulid PRIMARY KEY,
  site_id ulid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  member_id ulid NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  -- The cookie value is never stored, only its hash (same as owner sessions).
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX member_sessions_member_id_idx ON member_sessions (member_id);

-- A gated block's protected body, addressed by the block's ULID. The page
-- tree carries only the public teaser (ADR-0019 decision 3).
CREATE TABLE gated_content (
  id ulid PRIMARY KEY,
  site_id ulid NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
  block_id ulid NOT NULL,
  body text NOT NULL CHECK (char_length(body) <= 20000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, block_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON members, member_sessions, gated_content TO prefab_app;

ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE members FORCE ROW LEVEL SECURITY;
CREATE POLICY members_tenant_isolation ON members
  USING (site_id = current_setting('app.site_id', true));

ALTER TABLE member_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY member_sessions_tenant_isolation ON member_sessions
  USING (site_id = current_setting('app.site_id', true));

ALTER TABLE gated_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE gated_content FORCE ROW LEVEL SECURITY;
CREATE POLICY gated_content_tenant_isolation ON gated_content
  USING (site_id = current_setting('app.site_id', true));
