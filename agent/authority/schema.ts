import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * The authority store. Whoever can write this file is the root of trust: keep
 * it on a host the agents' code cannot reach except through the toolbox, and
 * back it up with the ledger head hash stored elsewhere.
 */
export function openAuthorityDatabase(filename: string) {
  if (filename !== ":memory:") fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS approvers (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
      role TEXT NOT NULL CHECK (role IN ('owner','admin')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      scopes TEXT NOT NULL,
      max_external_per_day INTEGER NOT NULL CHECK (max_external_per_day >= 0),
      max_model_units_per_day INTEGER NOT NULL CHECK (max_model_units_per_day >= 0),
      status TEXT NOT NULL CHECK (status IN ('active','suspended')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES agents(id),
      tool TEXT NOT NULL,
      summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 600),
      payload_sha256 TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','expired','consumed')),
      requested_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      decided_by TEXT REFERENCES approvers(id),
      decided_at TEXT,
      decision_note TEXT NOT NULL DEFAULT '',
      consumed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS approvals_status_idx ON approvals(status, requested_at);
    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL REFERENCES agents(id),
      kind TEXT NOT NULL CHECK (kind IN ('reply','research_note','outreach','quote','invoice','report')),
      subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
      body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
      content_sha256 TEXT NOT NULL,
      supersedes TEXT REFERENCES drafts(id),
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS drafts_no_update BEFORE UPDATE ON drafts
      BEGIN SELECT RAISE(ABORT, 'drafts are immutable; create a new version'); END;
    CREATE TRIGGER IF NOT EXISTS drafts_no_delete BEFORE DELETE ON drafts
      BEGIN SELECT RAISE(ABORT, 'drafts are immutable'); END;
    CREATE TABLE IF NOT EXISTS usage (
      agent_id TEXT NOT NULL REFERENCES agents(id),
      day TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('external','model_units')),
      amount INTEGER NOT NULL CHECK (amount >= 0),
      PRIMARY KEY (agent_id, day, kind)
    );
    CREATE TABLE IF NOT EXISTS control (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
  return db;
}

export type AuthorityDatabase = ReturnType<typeof openAuthorityDatabase>;
