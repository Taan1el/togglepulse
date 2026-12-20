import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUSY_TIMEOUT_MS, createDatabase } from '../src/db/database.js';
import { initializeSchema, schemaVersion, SCHEMA_VERSION } from '../src/db/schema.js';

describe('SQLite connection and schema', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'togglepulse-db-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const pragma = (db: DatabaseSync, name: string) => Object.values(db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown>)[0];

  it('sets WAL, synchronous NORMAL, a busy timeout and foreign keys on the connection', () => {
    const db = createDatabase(join(dir, 'a.db'));
    expect(pragma(db, 'journal_mode')).toBe('wal');
    expect(pragma(db, 'synchronous')).toBe(1);
    expect(pragma(db, 'busy_timeout')).toBe(BUSY_TIMEOUT_MS);
    expect(pragma(db, 'foreign_keys')).toBe(1);
    db.close();
  });

  it('refuses an audit row for a flag that does not exist', () => {
    const db = createDatabase(join(dir, 'b.db'));
    initializeSchema(db);
    expect(() => db.prepare(`INSERT INTO evaluation_audits (id, flag_key, environment, user_id, result, reason, context_json, timestamp)
      VALUES ('a', 'ghost', 'production', 'u', 1, 'X', '{}', 'now')`).run()).toThrow(/FOREIGN KEY/);
    db.close();
  });

  it('records the schema version and does nothing on a second start', () => {
    const db = createDatabase(join(dir, 'c.db'));
    expect(schemaVersion(db)).toBe(0);
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('brings a database from release 1.1 (no change history, no version) up to date and keeps its rows', () => {
    const db = createDatabase(join(dir, 'old.db'));
    db.exec(`
      CREATE TABLE feature_flags (key TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, tags_json TEXT NOT NULL,
        environments_json TEXT NOT NULL, evaluation_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE evaluation_audits (id TEXT PRIMARY KEY, flag_key TEXT NOT NULL, environment TEXT NOT NULL, user_id TEXT NOT NULL,
        result INTEGER NOT NULL, reason TEXT NOT NULL, context_json TEXT NOT NULL, timestamp TEXT NOT NULL,
        FOREIGN KEY(flag_key) REFERENCES feature_flags(key) ON DELETE CASCADE);
      INSERT INTO feature_flags VALUES ('legacy', 'Legacy', '', '[]',
        '{"production":{"enabled":true,"killSwitchActive":false,"rolloutPercentage":0.5,"rules":[]}}', 7, 't', 't');
      INSERT INTO evaluation_audits VALUES ('a1', 'legacy', 'production', 'u', 1, 'ROLLOUT_BUCKET', '{}', 't');
    `);
    expect(schemaVersion(db)).toBe(0);
    initializeSchema(db);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'flag_changes'").get()).toBeTruthy();
    expect((db.prepare('SELECT evaluation_count AS n FROM feature_flags').get() as { n: number }).n).toBe(7);
    expect((db.prepare('SELECT COUNT(*) AS n FROM evaluation_audits').get() as { n: number }).n).toBe(1);
    db.close();
  });

  it('refuses a database written by a newer release instead of changing it', () => {
    const db = createDatabase(join(dir, 'new.db'));
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    expect(() => initializeSchema(db)).toThrow(/newer than/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'feature_flags'").get()).toBeUndefined();
    db.close();
  });

  it('rolls a failed step back without moving the version', async () => {
    const { MIGRATIONS } = await import('../src/db/schema.js');
    const db = createDatabase(join(dir, 'fail.db'));
    const original = MIGRATIONS[0].up;
    MIGRATIONS[0].up = (target) => { target.exec('CREATE TABLE half (id TEXT)'); throw new Error('stop'); };
    expect(() => initializeSchema(db)).toThrow('stop');
    MIGRATIONS[0].up = original;
    expect(schemaVersion(db)).toBe(0);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'half'").get()).toBeUndefined();
    db.close();
  });
});
