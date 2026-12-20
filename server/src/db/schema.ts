import { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  up: (db: DatabaseSync) => void;
}

// Append one entry per schema change and never edit an old one. The applied version is
// kept in SQLite's user_version, so each step runs once, in order, inside one transaction.
// Version 1 is the schema as it stood at 1.2.0. It is written with IF NOT EXISTS, so a
// database made by an earlier release (user_version 0) is brought up to date and keeps its rows.
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: (db) => {
      db.exec(`
    CREATE TABLE IF NOT EXISTS feature_flags (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      environments_json TEXT NOT NULL,
      evaluation_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evaluation_audits (
      id TEXT PRIMARY KEY,
      flag_key TEXT NOT NULL,
      environment TEXT NOT NULL,
      user_id TEXT NOT NULL,
      result INTEGER NOT NULL,
      reason TEXT NOT NULL,
      context_json TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY(flag_key) REFERENCES feature_flags(key) ON DELETE CASCADE
    );

    -- No foreign key: the history of a deleted flag is kept.
    CREATE TABLE IF NOT EXISTS flag_changes (
      id TEXT PRIMARY KEY,
      flag_key TEXT NOT NULL,
      action TEXT NOT NULL,
      environment TEXT,
      changes_json TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_flags_updated ON feature_flags(updated_at);
    CREATE INDEX IF NOT EXISTS idx_audits_flag_key ON evaluation_audits(flag_key);
    CREATE INDEX IF NOT EXISTS idx_audits_timestamp ON evaluation_audits(timestamp);
    CREATE INDEX IF NOT EXISTS idx_changes_flag_key ON flag_changes(flag_key);
    CREATE INDEX IF NOT EXISTS idx_changes_timestamp ON flag_changes(timestamp);
      `);
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export function schemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

export function initializeSchema(db: DatabaseSync): void {
  const current = schemaVersion(db);
  if (current > SCHEMA_VERSION) {
    throw new Error(`The database schema is version ${current}, newer than the version ${SCHEMA_VERSION} this release understands. Update the server before opening it.`);
  }
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec('BEGIN');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
