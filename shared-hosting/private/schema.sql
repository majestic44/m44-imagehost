CREATE TABLE IF NOT EXISTS schema_migrations(version INT PRIMARY KEY, applied BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS installation(
  id TINYINT PRIMARY KEY, branding JSON NOT NULL, upload_limit INT NOT NULL, storage_limit INT NOT NULL, revision INT NOT NULL
);
CREATE TABLE IF NOT EXISTS users(
  id CHAR(36) PRIMARY KEY, email VARCHAR(254) NOT NULL UNIQUE, password VARCHAR(255) NOT NULL,
  role ENUM('admin','member') NOT NULL, status ENUM('active','suspended','invited') NOT NULL DEFAULT 'active',
  display_name VARCHAR(80) NOT NULL DEFAULT '', biography VARCHAR(500) NOT NULL DEFAULT '',
  appearance ENUM('light','dark','system'), avatar CHAR(64), created BIGINT, last_active BIGINT, quota INT, deletion_requested BIGINT
);
CREATE TABLE IF NOT EXISTS sessions(
  id CHAR(64) PRIMARY KEY, user_id CHAR(36) NOT NULL, expires BIGINT NOT NULL,
  public_id CHAR(32) NOT NULL UNIQUE, created BIGINT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS account_tokens(
  token CHAR(64) PRIMARY KEY, user_id CHAR(36) NOT NULL, expires BIGINT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS security_events(
  id BIGINT PRIMARY KEY AUTO_INCREMENT, created BIGINT NOT NULL, actor CHAR(36), subject CHAR(36), action VARCHAR(80) NOT NULL
);
CREATE TABLE IF NOT EXISTS site_settings(`key` VARCHAR(60) PRIMARY KEY, value JSON NOT NULL);
CREATE TABLE IF NOT EXISTS attempt_windows(
  subject CHAR(64) PRIMARY KEY, expires BIGINT NOT NULL, attempts INT NOT NULL
);
CREATE TABLE IF NOT EXISTS branding_assets(id CHAR(64) PRIMARY KEY, mime VARCHAR(40) NOT NULL);
CREATE TABLE IF NOT EXISTS organizations(
  id CHAR(36) PRIMARY KEY, name VARCHAR(100) NOT NULL, description VARCHAR(500) NOT NULL, logo CHAR(64), created BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS organization_members(
  org_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, role ENUM('viewer','contributor','manager','owner') NOT NULL,
  PRIMARY KEY(org_id,user_id), FOREIGN KEY(org_id) REFERENCES organizations(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS organization_invites(
  token CHAR(64) PRIMARY KEY, org_id CHAR(36) NOT NULL, email VARCHAR(254) NOT NULL,
  role ENUM('viewer','contributor','manager') NOT NULL, expires BIGINT NOT NULL,
  FOREIGN KEY(org_id) REFERENCES organizations(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS images(
  id CHAR(36) PRIMARY KEY, object_id CHAR(64) NOT NULL, mime VARCHAR(40) NOT NULL,
  owner CHAR(36) NOT NULL, name VARCHAR(160) NOT NULL, size BIGINT NOT NULL, created BIGINT NOT NULL,
  visibility ENUM('private','unlisted','public') NOT NULL DEFAULT 'private', width INT, height INT, original_name VARCHAR(160),
  org_id CHAR(36), INDEX images_by_owner(owner,created), INDEX images_by_org(org_id,created),
  FOREIGN KEY(owner) REFERENCES users(id), FOREIGN KEY(org_id) REFERENCES organizations(id)
);
CREATE TABLE IF NOT EXISTS collections(
  id CHAR(36) PRIMARY KEY, owner CHAR(36) NOT NULL, org_id CHAR(36), name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NOT NULL, cover CHAR(36), public TINYINT NOT NULL DEFAULT 0, created BIGINT NOT NULL,
  FOREIGN KEY(owner) REFERENCES users(id), FOREIGN KEY(org_id) REFERENCES organizations(id),
  FOREIGN KEY(cover) REFERENCES images(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS collection_images(
  collection_id CHAR(36) NOT NULL, image_id CHAR(36) NOT NULL, PRIMARY KEY(collection_id,image_id),
  FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
  FOREIGN KEY(image_id) REFERENCES images(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS image_shares(
  image_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, PRIMARY KEY(image_id,user_id),
  FOREIGN KEY(image_id) REFERENCES images(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS collection_shares(
  collection_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL, PRIMARY KEY(collection_id,user_id),
  FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS image_org_shares(
  image_id CHAR(36) NOT NULL, org_id CHAR(36) NOT NULL, PRIMARY KEY(image_id,org_id),
  FOREIGN KEY(image_id) REFERENCES images(id) ON DELETE CASCADE,
  FOREIGN KEY(org_id) REFERENCES organizations(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS collection_org_shares(
  collection_id CHAR(36) NOT NULL, org_id CHAR(36) NOT NULL, PRIMARY KEY(collection_id,org_id),
  FOREIGN KEY(collection_id) REFERENCES collections(id) ON DELETE CASCADE,
  FOREIGN KEY(org_id) REFERENCES organizations(id) ON DELETE CASCADE
);
