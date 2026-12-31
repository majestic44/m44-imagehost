import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { audit, createAccount, getSetting, setSetting } from "./accounts.js";
import { digest, emailSchema, hashPassword, passwordMatches, passwordSchema, requireAdmin, requireUser } from "./auth.js";
import { transaction } from "./store.js";

const issuer = "https://discord.com";
const externalId = z.string().regex(/^[0-9]{17,20}$/);
const settingsSchema = z.strictObject({ enabled: z.boolean(), clientId: z.union([externalId, z.literal("")]) });
const passwordInput = z.strictObject({ password: passwordSchema });
const randomToken = () => randomBytes(32).toString("base64url");
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const attemptLifetime = 10 * 60_000;

async function discordProfile({ clientId, callback, code, verifier }, exchange) {
  const send = (path, options) => exchange(issuer + "/api/v10/" + path, {
    ...options, redirect: "error", signal: AbortSignal.timeout(8000),
  });
  const token = await send("oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: clientId, redirect_uri: callback, code, code_verifier: verifier,
    }),
  });
  if (!token.ok) throw new Error("Discord token exchange failed.");
  const credentials = await token.json();
  if (typeof credentials.access_token !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(credentials.access_token) ||
      credentials.token_type?.toLowerCase() !== "bearer") throw new Error("Discord returned an invalid token.");
  const identity = await send("users/@me", { headers: { Authorization: "Bearer " + credentials.access_token } });
  if (!identity.ok) throw new Error("Discord profile request failed.");
  const profile = await identity.json();
  if (!externalId.safeParse(profile.id).success) throw new Error("Discord returned an invalid profile.");
  return profile;
}

export function installDiscord(app, { db, auth, json, input, requestError, limitRequests, publicOptions,
  applicationUrl, basePath, secureCookies, exchange = fetch }) {
  const callbackPath = "/auth/discord/callback";
  const options = { httpOnly: true, sameSite: "lax", secure: true, path: basePath || "/" };
  const read = () => JSON.parse(getSetting(db, "discord_options", '{"enabled":false,"clientId":""}'));
  function configuration(settings = read()) {
    const url = applicationUrl();
    const origin = url && new URL(url);
    const callback = secureCookies && origin?.protocol === "https:" && origin.pathname.replace(/\/$/, "") === basePath
      ? origin.origin + basePath + callbackPath : "";
    return { ...settings, callback, available: Boolean(settings.enabled && settings.clientId && callback) };
  }

  const isCanonical = (req, config) => config.callback && req.get("host")?.toLowerCase() === new URL(config.callback).host;
  const key = (config) => digest(config.clientId + "\n" + config.callback);
  const cookieName = () => "imagehost_discord_" + (getSetting(db, "cookie_scope", "")).replaceAll("-", "");
  const manual = (res, path) => res.redirect(303, basePath + path);
  const linked = (id) => Boolean(db.prepare("SELECT 1 FROM discord_accounts WHERE user_id=?").get(id));

  app.get("/api/auth/discord", (req, res) => {
    const config = configuration();
    res.json({ enabled: Boolean(config.available && isCanonical(req, config)) });
  });
  app.get("/api/admin/discord", requireAdmin, (_req, res) => res.json(configuration()));
  app.put("/api/admin/discord", requireAdmin, json, (req, res) => {
    const settings = input(settingsSchema, req.body);
    const config = configuration(settings);
    if (settings.enabled && !config.available) {
      throw requestError(422, "Set the public application URL to the HTTPS address of this installation and enter a Discord Application ID.");
    }
    transaction(db, () => {
      setSetting(db, "discord_options", JSON.stringify(settings));
      db.prepare("DELETE FROM discord_attempts").run();
      audit(db, "site.discord_options_changed", req.user.id);
    });
    res.json(config);
  });

  function start(res, config, session = null) {
    const state = randomToken();
    const verifier = randomToken();
    const browser = randomToken();
    const now = Date.now();
    transaction(db, () => {
      db.prepare("DELETE FROM discord_attempts WHERE expires<=?").run(now);
      if (db.prepare("SELECT COUNT(*) AS count FROM discord_attempts").get().count >= 5000) {
        throw requestError(429, "Too many Discord sign-in attempts. Try again shortly.");
      }
      db.prepare("INSERT INTO discord_attempts VALUES (?,?,?,?,?,?)")
        .run(digest(state), digest(browser), verifier, key(config), session, now + attemptLifetime);
    });
    res.cookie(cookieName(), browser, { ...options, maxAge: attemptLifetime });
    const url = new URL(issuer + "/oauth2/authorize");
    url.search = new URLSearchParams({
      client_id: config.clientId, redirect_uri: config.callback, response_type: "code",
      scope: session ? "identify" : "identify email", state, code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    return url.href;
  }

  app.get("/api/account/discord", requireUser, (req, res) => {
    const config = configuration();
    res.json({ enabled: Boolean(config.available && isCanonical(req, config)), linked: linked(req.user.id) });
  });
  async function checkPassword(req) {
    const { password } = input(passwordInput, req.body);
    const account = db.prepare("SELECT password FROM users WHERE id=? AND status='active'").get(req.user.id);
    if (!await passwordMatches(password, account?.password)) throw requestError(401, "The current password is incorrect.");
    if (!db.prepare("SELECT 1 FROM users WHERE id=? AND status='active' AND password=?").get(req.user.id, account.password)) {
      throw requestError(409, "Your credentials changed. Sign in again.");
    }
  }
  app.post("/api/account/discord", requireUser, limitRequests(10), json, async (req, res) => {
    const config = configuration();
    if (!config.available || !isCanonical(req, config)) throw requestError(409, "Discord is unavailable at this address.");
    await checkPassword(req);
    if (linked(req.user.id)) throw requestError(409, "Your ImageHost account already has a Discord connection.");
    res.json({ url: start(res, config, req.sessionId) });
  });
  app.delete("/api/account/discord", requireUser, limitRequests(10), json, async (req, res) => {
    await checkPassword(req);
    transaction(db, () => {
      if (db.prepare("DELETE FROM discord_accounts WHERE user_id=?").run(req.user.id).changes) {
        audit(db, "account.discord_disconnected", req.user.id, req.user.id);
      }
    });
    res.sendStatus(204);
  });

  app.use("/auth/discord", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
  });
  app.get("/auth/discord/start", limitRequests(30), auth.identify, (req, res) => {
    if (req.user) return manual(res, "/dashboard");
    const config = configuration();
    if (!config.available || !isCanonical(req, config)) return manual(res, "/login?discord=unavailable");
    res.redirect(303, start(res, config));
  });
  app.get(callbackPath, limitRequests(30), auth.identify, async (req, res) => {
    const { state, code, iss } = req.query;
    const name = cookieName();
    const browser = req.get("cookie")?.split(/;\s*/).find((item) => item.startsWith(name + "="))?.slice(name.length + 1);
    if (typeof state !== "string" || !tokenPattern.test(state) || !tokenPattern.test(browser ?? "")) {
      return manual(res, "/login?discord=expired");
    }
    const attempt = db.prepare("DELETE FROM discord_attempts WHERE state=? AND browser=? AND expires>? RETURNING *")
      .get(digest(state), digest(browser), Date.now());
    if (!attempt) return manual(res, "/login?discord=expired");
    res.clearCookie(name, options);
    const destination = attempt.session_id ? "/account" : "/login";
    const fail = (reason) => manual(res, destination + "?discord=" + reason);
    const config = configuration();
    if (!config.available || !isCanonical(req, config) || attempt.configuration !== key(config)) return fail("unavailable");
    if (attempt.session_id !== (req.sessionId ?? null)) return fail("expired");
    if (req.query.error === "access_denied") return fail("cancelled");
    if (iss !== issuer || typeof code !== "string" || !code || code.length > 2048) return fail("invalid");

    let profile;
    try { profile = await discordProfile({ ...config, code, verifier: attempt.verifier }, exchange); }
    catch { return fail("provider"); }

    const readAccount = () => db.prepare(`
      SELECT users.id, users.status FROM discord_accounts JOIN users ON users.id=discord_accounts.user_id WHERE discord_id=?
    `).get(profile.id);
    const email = emailSchema.safeParse(profile.email);
    const encoded = !attempt.session_id && !readAccount() && profile.verified === true && email.success &&
      publicOptions().registration ? await hashPassword(randomToken()) : null;
    const result = transaction(db, () => {
      const current = configuration();
      if (!current.available || key(current) !== key(config)) return { error: "unavailable" };
      const existing = readAccount();
      if (attempt.session_id) {
        if (!db.prepare(`SELECT 1 FROM sessions JOIN users ON users.id=sessions.user_id
          WHERE sessions.id=? AND user_id=? AND expires>? AND users.status='active'`)
          .get(req.sessionId, req.user.id, Date.now())) return { error: "expired" };
        if (existing || linked(req.user.id)) return { error: "linked" };
        db.prepare("INSERT INTO discord_accounts VALUES (?,?)").run(profile.id, req.user.id);
        audit(db, "account.discord_connected", req.user.id, req.user.id);
        return { linked: true };
      }
      if (existing) return existing.status === "active" ? { user: existing } : { error: "inactive" };
      if (!publicOptions().registration) return { error: "closed" };
      if (!encoded) return { error: "email" };
      const name = typeof profile.global_name === "string" ? profile.global_name.trim().slice(0,80) : "";
      const user = createAccount(db, email.data, encoded, "member", "active", name);
      if (!user) return { error: "existing" };
      db.prepare("INSERT INTO discord_accounts VALUES (?,?)").run(profile.id, user.id);
      audit(db, "account.discord_registered", user.id, user.id);
      return { user };
    });
    if (result.error) return fail(result.error);
    if (result.linked) return manual(res, "/account?discord=connected");
    auth.signIn(req, res, result.user);
    return manual(res, "/dashboard");
  });
}
