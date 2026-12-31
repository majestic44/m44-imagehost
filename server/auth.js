import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { transaction } from "./store.js";

const derive = promisify(scrypt);
export const digest = (value) => createHash("sha256").update(value).digest("hex");
const cookiePrefix = "imagehost_session_";
const lifetime = 7 * 24 * 60 * 60 * 1000;

export const emailSchema = z.string().trim().toLowerCase().max(254).email();
export const passwordSchema = z.string().min(12, "Use at least 12 characters for the password.").max(256);

export async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = await derive(password, salt, 64);
  return salt + ":" + hash.toString("hex");
}

export async function passwordMatches(password, encoded) {
  const value = await hashPassword(password, encoded?.split(":")[0] ?? "00000000000000000000000000000000");
  return Boolean(encoded && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(encoded) &&
    timingSafeEqual(Buffer.from(value), Buffer.from(encoded)));
}

function sessionId(req) {
  const raw = req.sessionCookie;
  return raw && /^[a-f0-9]{64}$/.test(raw) ? digest(raw) : null;
}

export function createAuth(db, secureCookies, path = "/") {
  const options = { httpOnly: true, sameSite: "lax", secure: secureCookies, path };
  const scope = db.prepare("SELECT value FROM site_settings WHERE key = 'cookie_scope'");
  const userForSession = db.prepare(`
    SELECT users.id, email, role, display_name AS displayName, appearance
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ? AND expires > ? AND users.status = 'active'
  `);

  return {
    identify(req, _res, next) {
      const installation = scope.get();
      if (installation) {
        req.sessionName = cookiePrefix + installation.value.replaceAll("-", "");
        const prefix = req.sessionName + "=";
        req.sessionCookie = req.get("cookie")?.split(/;\s*/).find((value) => value.startsWith(prefix))?.slice(prefix.length);
      }
      const id = sessionId(req);
      req.user = id ? userForSession.get(id, Date.now()) : null;
      if (req.user) req.sessionId = id;
      next();
    },
    signIn(req, res, user) {
      const value = randomBytes(32).toString("hex");
      const prior = sessionId(req);
      const now = Date.now();
      transaction(db, () => {
        const account = db.prepare("SELECT status, password FROM users WHERE id = ?").get(user.id);
        if (account?.status !== "active" || (user.password && account.password !== user.password)) {
          throw Object.assign(new Error("Email or password is incorrect."), { status: 401 });
        }
        if (prior) db.prepare("DELETE FROM sessions WHERE id = ?").run(prior);
        db.prepare("DELETE FROM sessions WHERE expires <= ?").run(now);
        db.prepare("INSERT INTO sessions (id,user_id,expires,public_id,created) VALUES (?,?,?,?,?)")
          .run(digest(value), user.id, now + lifetime, randomBytes(16).toString("hex"), now);
        db.prepare("UPDATE users SET last_active = ? WHERE id = ?").run(now, user.id);
      });
      res.cookie(req.sessionName, value, { ...options, maxAge: lifetime });
    },
    signOut(req, res) {
      const id = sessionId(req);
      if (id) db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
      if (req.sessionName) res.clearCookie(req.sessionName, options);
    },
  };
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Sign in to continue." });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Sign in to continue." });
  if (req.user.role !== "admin") return res.status(403).json({ error: "Administrator access is required." });
  next();
}

