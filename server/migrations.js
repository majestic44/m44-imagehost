function hasColumn(db, table, name) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((column) => column.name === name);
}

export const migrations = [
  [1, (db) => {
    if (!hasColumn(db, "images", "visibility")) {
      db.exec("ALTER TABLE images ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public'))");
    }
  }],
  [2, (db) => db.exec(`
    ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','invited'));
    ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN biography TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN appearance TEXT CHECK(appearance IN ('light','dark','system'));
    ALTER TABLE users ADD COLUMN avatar TEXT;
    ALTER TABLE users ADD COLUMN created INTEGER;
    ALTER TABLE users ADD COLUMN last_active INTEGER;
    ALTER TABLE users ADD COLUMN quota INTEGER CHECK(quota > 0);
    ALTER TABLE users ADD COLUMN deletion_requested INTEGER;
    ALTER TABLE sessions ADD COLUMN public_id TEXT;
    ALTER TABLE sessions ADD COLUMN created INTEGER;
    UPDATE sessions SET public_id = lower(hex(randomblob(16))) WHERE public_id IS NULL;
    CREATE UNIQUE INDEX sessions_public_id ON sessions(public_id);
    CREATE INDEX sessions_by_user ON sessions(user_id);
    CREATE TABLE account_tokens (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
    );
    CREATE TABLE security_events (
      id INTEGER PRIMARY KEY, created INTEGER NOT NULL, actor TEXT, subject TEXT, action TEXT NOT NULL
    );
    CREATE TABLE site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO site_settings (key, value)
      SELECT 'cookie_scope', id FROM users WHERE role = 'admin' ORDER BY rowid LIMIT 1;
  `)],
  [3, (db) => db.exec(`
    ALTER TABLE images ADD COLUMN width INTEGER;
    ALTER TABLE images ADD COLUMN height INTEGER;
    ALTER TABLE images ADD COLUMN original_name TEXT;
    CREATE TABLE organizations (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, logo TEXT, created INTEGER NOT NULL
    );
    CREATE TABLE organization_members (
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('viewer','contributor','manager','owner')),
      PRIMARY KEY(org_id, user_id)
    );
    CREATE INDEX organizations_by_user ON organization_members(user_id);
    CREATE TABLE organization_invites (
      token TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      email TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','contributor','manager')), expires INTEGER NOT NULL
    );
    ALTER TABLE images ADD COLUMN org_id TEXT REFERENCES organizations(id);
    CREATE INDEX images_by_org ON images(org_id, created);
    CREATE TABLE collections (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
      org_id TEXT REFERENCES organizations(id), name TEXT NOT NULL, description TEXT NOT NULL,
      cover TEXT REFERENCES images(id) ON DELETE SET NULL, public INTEGER NOT NULL DEFAULT 0 CHECK(public IN (0,1)),
      created INTEGER NOT NULL
    );
    CREATE INDEX collections_by_scope ON collections(owner, org_id);
    CREATE TABLE collection_images (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE, PRIMARY KEY(collection_id, image_id)
    );
    CREATE INDEX image_collections ON collection_images(image_id);
    CREATE TABLE image_shares (
      image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(image_id,user_id)
    );
    CREATE TABLE collection_shares (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(collection_id,user_id)
    );
    CREATE INDEX images_shared_with_user ON image_shares(user_id);
    CREATE INDEX collections_shared_with_user ON collection_shares(user_id);
    CREATE TABLE image_org_shares (
      image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      PRIMARY KEY(image_id,org_id)
    );
    CREATE TABLE collection_org_shares (
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      PRIMARY KEY(collection_id,org_id)
    );
  `)],
  [4, (db) => db.exec(`
    CREATE TABLE discord_accounts (
      discord_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE discord_attempts (
      state TEXT PRIMARY KEY, browser TEXT NOT NULL, verifier TEXT NOT NULL, configuration TEXT NOT NULL,
      session_id TEXT, expires INTEGER NOT NULL
    );
    CREATE INDEX discord_attempts_expiry ON discord_attempts(expires);
  `)],
];
