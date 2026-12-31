import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrations } from "./migrations.js";

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "imagehost.sqlite"), { timeout: 5000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS installation (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      branding TEXT NOT NULL,
      upload_limit INTEGER NOT NULL,
      storage_limit INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS branding_assets (id TEXT PRIMARY KEY, mime TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS images (
      id TEXT PRIMARY KEY, object_id TEXT NOT NULL, mime TEXT NOT NULL,
      owner TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, size INTEGER NOT NULL,
      created INTEGER NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public'))
    );
    CREATE INDEX IF NOT EXISTS images_by_owner ON images(owner, created);
    CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied INTEGER NOT NULL);
  `);
  transaction(db, () => {
    const applied = new Set(db.prepare("SELECT version FROM schema_migrations").all().map(({ version }) => version));
    if ([...applied].some((version) => version > migrations.at(-1)[0])) {
      throw new Error("This database was migrated by a newer version of ImageHost.");
    }
    for (const [version, migrate] of migrations) {
      if (applied.has(version)) continue;
      migrate(db);
      db.prepare("INSERT INTO schema_migrations (version, applied) VALUES (?, ?)").run(version, Date.now());
    }
  });
  return db;
}

export function transaction(db, write) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = write();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function installation(db) {
  return db.prepare("SELECT branding, upload_limit, storage_limit, revision FROM installation WHERE id = 1").get();
}
