import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { digest, emailSchema, hashPassword, passwordMatches, passwordSchema, requireAdmin, requireUser } from "./auth.js";
import { transaction } from "./store.js";

const codeSchema = z.string().regex(/^[a-f0-9]{64}$/);
const userRoles = z.enum(["admin", "member"]);
const displayName = z.string().trim().max(80);
const accountFields = "id, email, role, status, display_name AS displayName, created, last_active AS lastActive, quota, deletion_requested AS deletionRequested";

export function audit(db, action, actor = null, subject = null) {
  db.prepare("INSERT INTO security_events (created, actor, subject, action) VALUES (?, ?, ?, ?)")
    .run(Date.now(), actor, subject, action);
}

export function createAccount(db, email, password, role = "member", status = "active", name = "") {
  const id = randomUUID();
  const inserted = db.prepare(`
    INSERT INTO users (id,email,password,role,status,display_name,created) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(email) DO NOTHING
  `).run(id, email, password, role, status, name, Date.now());
  return inserted.changes ? { id, email, role } : null;
}

export function getSetting(db, key, fallback = null) {
  return db.prepare("SELECT value FROM site_settings WHERE key = ?").get(key)?.value ?? fallback;
}

export function setSetting(db, key, value) {
  db.prepare("INSERT INTO site_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function installAccountRoutes(app, { db, json, limitRequests, input, requestError, publicOptions, collectObject }) {
  const admin = (id) => db.prepare(`SELECT ${accountFields} FROM users WHERE id = ?`).get(id);
  const current = (id) => db.prepare("SELECT id,email,password FROM users WHERE id = ? AND status = 'active'").get(id);
  const revoke = (id) => db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);

  async function verifyPassword(id, password) {
    const record = current(id);
    if (!await passwordMatches(password, record?.password)) throw requestError(401, "The current password is incorrect.");
    return record;
  }

  function confirmUnchanged(record) {
    if (current(record.id)?.password !== record.password) throw requestError(409, "Your credentials changed. Sign in again.");
  }

  function issueToken(id) {
    const code = randomBytes(32).toString("hex");
    const now = Date.now();
    db.prepare("DELETE FROM account_tokens WHERE user_id = ? OR expires <= ?").run(id, now);
    db.prepare("INSERT INTO account_tokens (token,user_id,expires) VALUES (?,?,?)").run(digest(code), id, now + 60 * 60_000);
    return code;
  }

  app.get("/api/account", requireUser, (req, res) => {
    const { id } = req.user;
    const profile = db.prepare(`
      SELECT ${accountFields}, biography, appearance, avatar IS NOT NULL AS hasAvatar,
        (SELECT COALESCE(SUM(size),0) FROM images WHERE owner = users.id AND org_id IS NULL) AS bytes
      FROM users WHERE id = ?
    `).get(id);
    const organizations = db.prepare(`
      SELECT o.id, o.name, m.role FROM organizations o JOIN organization_members m ON m.org_id = o.id WHERE m.user_id = ?
    `).all(id);
    res.json({ ...profile, organizations });
  });

  app.patch("/api/account", requireUser, json, (req, res) => {
    const profile = input(z.strictObject({
      displayName, biography: z.string().trim().max(500), appearance: z.enum(["light","dark","system"]).nullable(),
    }), req.body);
    db.prepare("UPDATE users SET display_name=?, biography=?, appearance=? WHERE id=?")
      .run(profile.displayName, profile.biography, profile.appearance, req.user.id);
    res.json(profile);
  });

  app.put("/api/account/credentials", requireUser, limitRequests(10), json, async (req, res) => {
    const { currentPassword, email, password } = input(z.strictObject({
      currentPassword: passwordSchema, email: emailSchema.optional(), password: passwordSchema.optional(),
    }).refine((data) => data.email || data.password, "Enter a new email or password."), req.body);
    const record = await verifyPassword(req.user.id, currentPassword);
    const nextPassword = password ? await hashPassword(password) : record.password;
    transaction(db, () => {
      confirmUnchanged(record);
      const nextEmail = email ?? record.email;
      if (db.prepare("SELECT 1 FROM users WHERE email = ? AND id != ?").get(nextEmail, record.id)) {
        throw requestError(409, "That email is already registered.");
      }
      db.prepare("UPDATE users SET email=?, password=? WHERE id=?").run(nextEmail, nextPassword, record.id);
      db.prepare("DELETE FROM account_tokens WHERE user_id=?").run(record.id);
      revoke(record.id);
      audit(db, "account.credentials_changed", record.id, record.id);
    });
    res.sendStatus(204);
  });

  app.get("/api/account/sessions", requireUser, (req, res) => {
    const sessions = db.prepare(`
      SELECT public_id AS id, created, expires, id = ? AS current FROM sessions
      WHERE user_id = ? AND expires > ? ORDER BY expires DESC
    `).all(req.sessionId, req.user.id, Date.now());
    res.json(sessions);
  });

  app.delete("/api/account/sessions/:id", requireUser, (req, res) => {
    db.prepare("DELETE FROM sessions WHERE public_id = ? AND user_id = ?").run(req.params.id, req.user.id);
    res.sendStatus(204);
  });

  app.post("/api/account/deletion-request", requireUser, (req, res) => {
    db.prepare("UPDATE users SET deletion_requested=? WHERE id=?").run(Date.now(), req.user.id);
    audit(db, "account.deletion_requested", req.user.id, req.user.id);
    res.sendStatus(204);
  });

  app.post("/api/account/activate", limitRequests(10), json, async (req, res) => {
    const { code, password } = input(z.strictObject({ code: codeSchema, password: passwordSchema }), req.body);
    const hash = digest(code);
    const lookup = db.prepare(`
      SELECT u.id,u.status FROM account_tokens t JOIN users u ON u.id=t.user_id WHERE t.token=? AND t.expires>?
    `);
    if (!lookup.get(hash, Date.now())) throw requestError(400, "This link expired or was already used.");
    const encoded = await hashPassword(password);
    transaction(db, () => {
      const record = lookup.get(hash, Date.now());
      if (!record || record.status === "suspended") throw requestError(400, "This link is no longer valid.");
      db.prepare("UPDATE users SET password=?, status='active' WHERE id=?").run(encoded, record.id);
      db.prepare("DELETE FROM account_tokens WHERE user_id=?").run(record.id);
      revoke(record.id);
      audit(db, "account.recovery_redeemed", record.id, record.id);
    });
    res.sendStatus(204);
  });

  app.get("/api/admin/users", requireAdmin, (req, res) => {
    const pattern = "%" + String(req.query.q ?? "").slice(0, 100) + "%";
    const status = input(z.enum(["active","suspended","invited","all"]), req.query.status ?? "all");
    const offset = input(z.coerce.number().int().min(0).max(1_000_000), req.query.offset ?? 0);
    res.json(db.prepare(`
      SELECT ${accountFields},
        (SELECT COUNT(*) FROM images WHERE owner = users.id AND org_id IS NULL) AS imageCount,
        (SELECT COALESCE(SUM(size),0) FROM images WHERE owner = users.id AND org_id IS NULL) AS bytes
      FROM users WHERE (email LIKE ? OR display_name LIKE ?) AND (?='all' OR status=?)
      ORDER BY email LIMIT 51 OFFSET ?
    `).all(pattern, pattern, status, status, offset));
  });

  app.get("/api/admin/users/:id/organizations", requireAdmin, (req, res) => {
    res.json(db.prepare(`
      SELECT id,name,role FROM organizations JOIN organization_members ON id=org_id WHERE user_id=? ORDER BY name
    `).all(req.params.id));
  });

  app.post("/api/admin/users", requireAdmin, limitRequests(20), json, async (req, res) => {
    const { email, password, role, name } = input(z.strictObject({
      email: emailSchema, password: passwordSchema.optional(), role: userRoles.default("member"), name: displayName.default(""),
    }), req.body);
    const encoded = await hashPassword(password ?? randomBytes(32).toString("hex"));
    const result = transaction(db, () => {
      const user = createAccount(db, email, encoded, role, password ? "active" : "invited", name);
      if (!user) throw requestError(409, "That email is already registered.");
      audit(db, password ? "account.created" : "account.invited", req.user.id, user.id);
      return { user: admin(user.id), code: password ? null : issueToken(user.id) };
    });
    res.status(201).json(result);
  });

  function preserveAdmin(account, role, status) {
    if (account.role === "admin" && account.status === "active" && (role !== "admin" || status !== "active") &&
        db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND status='active'").get().n <= 1) {
      throw requestError(409, "The installation needs at least one active administrator.");
    }
  }

  app.patch("/api/admin/users/:id", requireAdmin, json, (req, res) => {
    const changes = input(z.strictObject({
      role: userRoles.optional(), status: z.enum(["active","suspended"]).optional(),
      quota: z.number().int().min(1).max(1048576).nullable().optional(),
    }), req.body);
    const { id } = req.params;
    const result = transaction(db, () => {
      const account = admin(id);
      if (!account) throw requestError(404, "Account not found.");
      const role = changes.role ?? account.role;
      const status = changes.status ?? account.status;
      if (account.status === "invited" && status === "active") throw requestError(409, "The user must accept the invitation first.");
      preserveAdmin(account, role, status);
      db.prepare("UPDATE users SET role=?, status=?, quota=? WHERE id=?")
        .run(role, status, changes.quota === undefined ? account.quota : changes.quota, id);
      if (role !== account.role || status !== account.status) revoke(id);
      if (status === "suspended") db.prepare("DELETE FROM account_tokens WHERE user_id=?").run(id);
      audit(db, "account.access_updated", req.user.id, id);
      return admin(id);
    });
    res.json(result);
  });

  app.post("/api/admin/users/:id/recovery", requireAdmin, limitRequests(15), (req, res) => {
    const code = transaction(db, () => {
      const account = admin(req.params.id);
      if (!account || account.status === "suspended") throw requestError(404, "An eligible account was not found.");
      audit(db, "account.recovery_issued", req.user.id, account.id);
      return issueToken(account.id);
    });
    res.json({ code });
  });

  app.delete("/api/admin/users/:id/sessions", requireAdmin, (req, res) => {
    transaction(db, () => {
      revoke(req.params.id);
      audit(db, "account.sessions_revoked", req.user.id, req.params.id);
    });
    res.sendStatus(204);
  });

  app.delete("/api/admin/users/:id", requireAdmin, (req, res) => {
    const { id } = req.params;
    const avatar = transaction(db, () => {
      const account = admin(id);
      if (!account) throw requestError(404, "Account not found.");
      preserveAdmin(account, "member", "suspended");
      if (db.prepare(`
        SELECT 1 FROM images WHERE owner=? UNION ALL SELECT 1 FROM collections WHERE owner=?
        UNION ALL SELECT 1 FROM organization_members WHERE user_id=? AND role='owner'
      `).get(id,id,id)) throw requestError(409, "Suspend this account to retain its data. Remove or transfer owned content before deleting it.");
      const { avatar } = db.prepare("SELECT avatar FROM users WHERE id=?").get(id);
      db.prepare("DELETE FROM users WHERE id=?").run(id);
      audit(db, "account.deleted", req.user.id, id);
      return avatar;
    });
    collectObject(avatar);
    res.sendStatus(204);
  });

  const settings = z.strictObject({
    registration: z.boolean(), landing: z.boolean().optional(), demo: z.boolean().optional(), galleries: z.boolean(),
    defaultVisibility: z.enum(["private","unlisted","public"]), repositoryUrl: z.string().max(512).refine((value) => {
      if (!value) return true;
      try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
      catch { return false; }
    }).optional(),
  });
  app.get("/api/site", (_req, res) => res.json(publicOptions()));
  app.get("/api/admin/site", requireAdmin, (_req, res) => res.json(publicOptions()));
  app.get("/api/admin/audit", requireAdmin, (_req,res) => {
    res.json(db.prepare(`
      SELECT e.id,e.created,e.action,a.email AS actor,s.email AS subject
      FROM security_events e LEFT JOIN users a ON a.id=e.actor LEFT JOIN users s ON s.id=e.subject
      ORDER BY e.id DESC LIMIT 100
    `).all());
  });
  app.put("/api/admin/site", requireAdmin, json, (req, res) => {
    const next = input(settings, req.body);
    transaction(db, () => {
      const { registration, galleries, defaultVisibility } = next;
      const saved = {
        ...JSON.parse(getSetting(db, "public_options", "{}")), registration, galleries, defaultVisibility,
      };
      setSetting(db, "public_options", JSON.stringify(saved));
      audit(db, "site.public_options_changed", req.user.id);
    });
    res.json(publicOptions());
  });
}
