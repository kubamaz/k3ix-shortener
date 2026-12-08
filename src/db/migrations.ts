import type { DbClient } from "./database.js";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'user')) DEFAULT 'user',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username))`,

  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS invites (
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    note TEXT,
    resend_message_id TEXT,
    created_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    used_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_invites_email_lower ON invites (LOWER(email))`,

  `CREATE TABLE IF NOT EXISTS password_resets (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    resend_message_id TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id)`,

  `CREATE TABLE IF NOT EXISTS links (
    id BIGSERIAL PRIMARY KEY,
    slug TEXT NOT NULL,
    target_url TEXT NOT NULL,
    owner_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_ip TEXT,
    created_via TEXT NOT NULL CHECK (created_via IN ('account', 'lan')) DEFAULT 'account',
    click_count INTEGER NOT NULL DEFAULT 0,
    max_clicks INTEGER,
    expires_at TIMESTAMPTZ,
    is_disabled BOOLEAN NOT NULL DEFAULT FALSE,
    disabled_status SMALLINT NOT NULL DEFAULT 410 CHECK (disabled_status IN (410, 451)),
    last_clicked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_links_slug_lower ON links (LOWER(slug))`,
  `CREATE INDEX IF NOT EXISTS idx_links_owner ON links(owner_id)`,
  `CREATE INDEX IF NOT EXISTS idx_links_lan_ip ON links(created_ip) WHERE owner_id IS NULL`,

  `CREATE TABLE IF NOT EXISTS click_events (
    id BIGSERIAL PRIMARY KEY,
    link_id BIGINT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    referrer TEXT,
    device_type TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_clicks_link_time ON click_events(link_id, clicked_at DESC)`,
];

/**
 * Applies idempotent DDL statements to initialize the PostgreSQL schema.
 */
export async function runMigrations(db: DbClient): Promise<void> {
  for (const sql of SCHEMA_STATEMENTS) {
    await db.query(sql);
  }
}
