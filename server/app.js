import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync, accessSync, constants } from "node:fs";
import { resolve, join } from "node:path";
import express from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { assetFields, defaults, iconUrl } from "../src/branding/identity.js";
import { pages } from "../src/branding/pages.js";
import { brandedDocument, brandingSchema, publicBranding } from "./branding.js";
import { createAuth, digest, emailSchema, hashPassword, passwordMatches, passwordSchema, requireAdmin, requireUser } from "./auth.js";
import { filesystemStorage, objectId, validateImage } from "./assets.js";
import { installation, openStore, transaction } from "./store.js";
import { audit, createAccount, getSetting, installAccountRoutes, setSetting } from "./accounts.js";
import { installDiscord } from "./discord.js";
import { imageCanManage, imageCanRead, imageCanShare, installWorkspaceRoutes, orgRole, sharedImageRows, uuid } from "./workspaces.js";

const mb = 1024 ** 2;
const imageKey = /^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?:\.(png|jpg|webp))?$/;
const imageExtensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const imageVisibility = z.enum(["private", "unlisted", "public"]);
const authInput = z.strictObject({ email: emailSchema, password: passwordSchema });
const limitsSchema = z.strictObject({
  uploadLimit: z.number().int().min(1).max(20),
  storageLimit: z.number().int().min(20).max(1024 * 1024),
});
const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fieldSize: 16 * 1024, fields: 1, files: 3, parts: 5, fileSize: 4 * mb },
}).fields(assetFields.map((name) => ({ name, maxCount: 1 })));

function requestError(status, message) {
  return Object.assign(new Error(message), { status });
}

function input(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.at(-1);
  throw requestError(422, field ? `${field}: ${issue.message}` : issue.message);
}

function formSettings(req) {
  try {
    return JSON.parse(req.body.settings);
  } catch {
    throw requestError(422, "Missing or invalid settings.");
  }
}

function limitRequests(limit) {
  return rateLimit({ windowMs: 15 * 60_000, limit, legacyHeaders: false, standardHeaders: "draft-8",
    skipSuccessfulRequests: true, message: { error: "Too many attempts. Try again in 15 minutes." } });
}

export function createApp({
  directory = resolve(process.env.IMAGEHOST_DATA_DIR || "data"),
  setupToken = process.env.IMAGEHOST_SETUP_TOKEN_FILE
    ? readFileSync(process.env.IMAGEHOST_SETUP_TOKEN_FILE, "utf8").trim()
    : process.env.IMAGEHOST_SETUP_TOKEN,
  secureCookies = process.env.IMAGEHOST_SECURE_COOKIES !== "false",
  privateInstance = process.env.IMAGEHOST_PRIVATE_INSTANCE === "true",
  hostedMode = process.env.IMAGEHOST_MODE === "hosted",
  basePath = process.env.IMAGEHOST_BASE_PATH || "",
  dist = resolve("dist"),
  discordFetch,
} = {}) {
  if (setupToken && setupToken.length < 32) throw new Error("Use a randomly generated setup token of at least 32 characters.");
  if (basePath && !/^(\/[\w-]+)+$/.test(basePath)) throw new Error("Use a base path such as /imagehost, without a trailing slash.");
  const expectedToken = setupToken && Buffer.from(digest(setupToken));
  const db = openStore(directory);
  const storage = filesystemStorage(join(directory, "objects"));
  const auth = createAuth(db, secureCookies, basePath || "/");
  const publicOptions = () => ({
    registration: hostedMode && !privateInstance, landing: !privateInstance, demo: !privateInstance,
    galleries: hostedMode && !privateInstance, defaultVisibility: "private", repositoryUrl: "",
    ...JSON.parse(getSetting(db, "public_options", "{}")),
    ...(!hostedMode && { landing: false, demo: false, repositoryUrl: "" }),
  });
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        (req.get("X-ImageHost-Request") !== "1" ||
          (req.get("Sec-Fetch-Site") && req.get("Sec-Fetch-Site") !== "same-origin"))) {
      return res.status(403).json({ error: "A same-origin request is required." });
    }
    next();
  });

  const json = express.json({ limit: "16kb" });

  async function prepareBranding(settings, files) {
    const brand = input(brandingSchema, settings.branding);
    const remove = input(z.array(z.enum(assetFields)).max(3), settings.remove ?? []);
    const replacements = Object.fromEntries(await Promise.all(assetFields.filter((field) => files[field]).map(async (field) => [
      field, await validateImage(files[field][0], field),
    ])));
    return (previous) => {
      for (const field of assetFields) {
        const asset = replacements[field] && storage.putSync(replacements[field]);
        if (asset) db.prepare("INSERT OR IGNORE INTO branding_assets VALUES (?, ?)").run(asset.id, asset.mime);
        brand[field] = asset?.id ?? (remove.includes(field) ? null : previous[field] ?? null);
      }
      return JSON.stringify(brand);
    };
  }

  function setupGuard(req, res, next) {
    if (installation(db)) return res.status(409).json({ error: "Initial setup is already complete." });
    const provided = req.get("X-Setup-Token");
    if (!expectedToken) return res.status(503).json({ error: "Set a setup token in the server deployment before continuing." });
    if (!provided || provided.length > 512 || !timingSafeEqual(expectedToken, Buffer.from(digest(provided)))) {
      return res.status(401).json({ error: "Enter the installation's setup token." });
    }
    next();
  }

  app.get("/api/config", (_req, res) => res.json(publicBranding(installation(db))));
  app.get("/api/setup", (_req, res) => res.json({ pending: !installation(db) }));
  app.post("/api/setup/verify", limitRequests(20), setupGuard, (_req, res) => res.sendStatus(204));
  app.post("/api/setup", limitRequests(10), setupGuard, fileUpload, async (req, res) => {
    const settings = formSettings(req);
    const admin = input(authInput, settings.admin);
    const limits = input(limitsSchema, settings.limits);
    const serializeBranding = await prepareBranding(settings, req.files);
    const password = await hashPassword(admin.password);
    transaction(db, () => {
      if (installation(db)) throw requestError(409, "Initial setup is already complete.");
      const account = createAccount(db, admin.email, password, "admin");
      setSetting(db, "cookie_scope", account.id);
      db.prepare("INSERT INTO installation VALUES (1, ?, ?, ?, 1)").run(serializeBranding(defaults), limits.uploadLimit, limits.storageLimit);
    });
    res.status(201).json(publicBranding(installation(db)));
  });

  app.use("/api", auth.identify);
  app.get("/api/session", (req, res) => res.json({ user: req.user ?? null }));
  app.post("/api/session", limitRequests(20), json, async (req, res) => {
    const credentials = input(authInput, req.body);
    const user = db.prepare("SELECT id, email, role, password, status FROM users WHERE email = ?").get(credentials.email);
    const matches = await passwordMatches(credentials.password, user?.password);
    if (!matches || user.status !== "active") {
      audit(db, "account.sign_in_rejected", null, user?.id);
      throw requestError(401, "Email or password is incorrect.");
    }
    auth.signIn(req, res, user);
    res.json({ user: { id: user.id, email: user.email, role: user.role } });
  });
  app.delete("/api/session", (req, res) => { auth.signOut(req, res); res.sendStatus(204); });

  app.post("/api/register", limitRequests(10), json, async (req, res) => {
    if (!installation(db)) throw requestError(409, "Initial setup is required.");
    if (!publicOptions().registration) throw requestError(403, "Account registration is closed.");
    const { email, password } = input(authInput, req.body);
    const encoded = await hashPassword(password);
    const user = createAccount(db, email, encoded);
    if (!user) throw requestError(409, "That email is already registered.");
    auth.signIn(req, res, user);
    res.status(201).json({ user });
  });
  installAccountRoutes(app, { db, json, limitRequests, input, requestError, publicOptions, hostedMode, collectObject });
  installDiscord(app, { db, auth, json, input, requestError, limitRequests, publicOptions, basePath, secureCookies,
    applicationUrl: () => publicBranding(installation(db)).appUrl, exchange: discordFetch });

  app.get("/api/admin/branding", requireAdmin, (_req, res) => {
    const row = installation(db);
    res.json({ branding: publicBranding(row), revision: row.revision });
  });
  app.get("/api/admin/storage", requireAdmin, (_req, res) => {
    const row = installation(db);
    res.json({ uploadLimit: row.upload_limit, storageLimit: row.storage_limit });
  });
  app.put("/api/admin/storage", requireAdmin, json, (req, res) => {
    const limits = input(limitsSchema, req.body);
    db.prepare("UPDATE installation SET upload_limit = ?, storage_limit = ? WHERE id = 1")
      .run(limits.uploadLimit, limits.storageLimit);
    res.json(limits);
  });
  app.put("/api/admin/branding", requireAdmin, fileUpload, async (req, res) => {
    const settings = formSettings(req);
    const revision = input(z.number().int().positive(), settings.revision);
    const serializeBranding = await prepareBranding(settings, req.files);
    transaction(db, () => {
      const row = installation(db);
      if (revision !== row.revision) throw requestError(409, "Branding changed in another session. Reload before saving.");
      db.prepare("UPDATE installation SET branding = ?, revision = revision + 1 WHERE id = 1")
        .run(serializeBranding(JSON.parse(row.branding)));
    });
    const row = installation(db);
    res.json({ branding: publicBranding(row), revision: row.revision });
  });

  function libraryImage(image, user) {
    const { id, name, size, created, mime, visibility, width, height, original_name } = image;
    const { appUrl, deliveryUrl } = publicBranding(installation(db));
    const key = `${id}.${imageExtensions[mime]}`;
    const origin = visibility !== "private" && deliveryUrl ? deliveryUrl : `${appUrl || basePath}/images`;
    return { id, name, originalName: original_name || name, size, created, visibility, mime, width, height,
      editable: imageCanManage(db,image,user), shareable: imageCanShare(db,image,user),
      url: `${origin}/${key}`, preview: `/images/${key}` };
  }

  app.get("/api/images", requireUser, (req, res) => {
    const query = input(z.strictObject({
      org: uuid.optional(), q: z.string().max(160).default(""), visibility: imageVisibility.optional(),
      format: z.enum(["png","jpeg","webp"]).optional(), sort: z.enum(["newest","oldest","name","size"]).default("newest"),
      offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    }), req.query);
    if (query.org && !orgRole(db,query.org,req.user.id)) throw requestError(404,"Workspace not found.");
    const order = { newest:"created DESC,id", oldest:"created ASC,id", name:"name COLLATE NOCASE,id", size:"size DESC,id" }[query.sort];
    const scope = query.org ? "org_id=?" : "org_id IS NULL AND owner=?";
    const rows = db.prepare(`SELECT * FROM images WHERE ${scope} AND instr(lower(name),lower(?)) > 0
      AND (? IS NULL OR visibility=?) AND (? IS NULL OR mime=?) ORDER BY ${order} LIMIT 200 OFFSET ?`)
      .all(query.org ?? req.user.id,query.q,query.visibility ?? null,query.visibility ?? null,
        query.format ?? null,query.format ? "image/"+query.format : null,query.offset);
    res.json(rows.map((image) => libraryImage(image,req.user.id)));
  });
  app.get("/api/shared/images", requireUser, (req,res) => {
    const offset = input(z.coerce.number().int().min(0).max(1_000_000),req.query.offset ?? 0);
    res.json(sharedImageRows(db,req.user.id,offset).map((image) => libraryImage(image,req.user.id)));
  });
  app.get("/api/dashboard", requireUser, (req,res) => {
    const id = req.user.id;
    const totals = db.prepare("SELECT count(*) AS imageCount, coalesce(sum(size),0) AS bytes FROM images WHERE owner=? AND org_id IS NULL").get(id);
    const organizations = db.prepare("SELECT count(*) AS count FROM organization_members WHERE user_id=?").get(id).count;
    const collections = db.prepare("SELECT id,name FROM collections WHERE owner=? AND org_id IS NULL ORDER BY created DESC LIMIT 3").all(id);
    const sharedCount = sharedImageRows(db,id).length;
    res.json({ ...totals, organizations, collections, sharedCount: sharedCount > 50 ? "50+" : sharedCount });
  });
  app.post("/api/images", requireUser, (req, res, next) => {
    const org = req.query.org ? input(uuid,req.query.org) : null;
    if (org && !["contributor","manager","owner"].includes(orgRole(db,org,req.user.id))) {
      throw requestError(403,"Your workspace role cannot upload images.");
    }
    req.imageOrg = org;
    multer({ storage: multer.memoryStorage(), limits: { fileSize: installation(db).upload_limit * mb, files: 1, fields: 0, parts: 2 } })
      .single("image")(req, res, next);
  }, async (req, res) => {
    const image = await validateImage(req.file, "library", installation(db).upload_limit);
    const size = image.bytes.length;
    const storeImage = () => transaction(db, () => {
      const limits = installation(db);
      const used = db.prepare("SELECT coalesce(sum(size), 0) AS size FROM images").get().size;
      if (used + size > limits.storage_limit * mb) throw requestError(409, "The installation's image storage limit has been reached.");
      if (req.imageOrg && !["contributor","manager","owner"].includes(orgRole(db,req.imageOrg,req.user.id))) {
        throw requestError(403,"Your workspace role cannot upload images.");
      }
      const account = db.prepare("SELECT quota, status FROM users WHERE id=?").get(req.user.id);
      if (account?.status !== "active") throw requestError(403,"Your account is unavailable.");
      if (!req.imageOrg && account.quota) {
        const personal = db.prepare("SELECT coalesce(sum(size),0) AS size FROM images WHERE org_id IS NULL AND owner=?").get(req.user.id);
        if (personal.size + size > account.quota * mb) throw requestError(409,"Your personal storage quota has been reached.");
      }
      if (size > limits.upload_limit * mb) throw requestError(422, "The processed image exceeds the upload limit.");
      const asset = storage.putSync(image);
      const id = randomUUID();
      const name = req.file.originalname.slice(0, 160);
      const created = Date.now();
      const role = req.imageOrg && orgRole(db,req.imageOrg,req.user.id);
      const visibility = role === "contributor" ? "private" : publicOptions().defaultVisibility;
      const entry = db.prepare(`INSERT INTO images (id,object_id,mime,owner,name,size,created,visibility,width,height,original_name,org_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(id,asset.id,asset.mime,req.user.id,name,size,created,visibility,
          image.width,image.height,name,req.imageOrg);
      return libraryImage(entry,req.user.id);
    });
    res.status(201).json(storeImage());
  });
  app.get("/api/images/:id", requireUser, (req,res) => {
    const image = db.prepare("SELECT * FROM images WHERE id=?").get(req.params.id);
    if (!imageCanRead(db,image,req.user.id)) throw requestError(404,"Image not found.");
    const record = libraryImage(image,req.user.id);
    res.json({ id:record.id, name:record.name, preview:record.preview });
  });
  app.patch("/api/images/:id", requireUser, json, (req, res) => {
    const changes = input(z.strictObject({ visibility: imageVisibility.optional(), name: z.string().trim().min(1).max(160).optional() }), req.body);
    const image = db.prepare("SELECT * FROM images WHERE id=?").get(req.params.id);
    if (!imageCanManage(db,image,req.user.id)) throw requestError(404,"Image not found.");
    if (changes.visibility && changes.visibility !== image.visibility && !imageCanShare(db,image,req.user.id)) {
      throw requestError(403,"Only a workspace manager can publish or change sharing.");
    }
    const next = db.prepare("UPDATE images SET name=?,visibility=? WHERE id=? RETURNING *")
      .get(changes.name ?? image.name,changes.visibility ?? image.visibility,image.id);
    if (changes.visibility && changes.visibility !== image.visibility) audit(db,"image.visibility_changed",req.user.id,image.id);
    res.json(libraryImage(next,req.user.id));
  });
  app.delete("/api/images/:id", requireUser, (req,res) => {
    const image = db.prepare("SELECT * FROM images WHERE id=?").get(req.params.id);
    if (!imageCanManage(db,image,req.user.id)) throw requestError(404,"Image not found.");
    transaction(db, () => {
      db.prepare("DELETE FROM images WHERE id=?").run(image.id);
      audit(db,"image.deleted",req.user.id,image.id);
    });
    collectObject(image.object_id);
    res.sendStatus(204);
  });
  installWorkspaceRoutes(app,{ db,json,input,requestError,publicOptions,imageRecord: libraryImage, collectObject });

  app.get("/api/admin/health",requireAdmin,(_req,res) => {
    const limits = installation(db);
    let storageAvailable = true;
    try { accessSync(directory,constants.R_OK | constants.W_OK); } catch { storageAvailable = false; }
    const totals = db.prepare("SELECT COUNT(*) AS images, COALESCE(SUM(size),0) AS bytes FROM images").get();
    res.json({ version:"1.0.0", edition:"Docker / Node", database:db.prepare("SELECT 1 AS ok").get().ok === 1,
      storageAvailable, configured:Boolean(limits), storageLimit:limits.storage_limit, ...totals,
      deliveryUrl:publicBranding(limits).deliveryUrl, migrations:db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map(({version})=>version) });
  });

  async function objectResponse(res, id, mime, cache) {
    let bytes;
    try {
      bytes = await storage.get(id);
    } catch (error) {
      if (error.code === "ENOENT") return res.sendStatus(404);
      throw error;
    }
    res.type(mime).set("Cache-Control", cache).send(bytes);
  }

  function collectObject(id) {
    if (!id) return;
    try {
      transaction(db, () => {
        const references = db.prepare(`SELECT 1 FROM images WHERE object_id=?
          UNION ALL SELECT 1 FROM branding_assets WHERE id=?
          UNION ALL SELECT 1 FROM users WHERE avatar=?
          UNION ALL SELECT 1 FROM organizations WHERE logo=? LIMIT 1`).get(id,id,id,id);
        if (!references) storage.removeSync(id);
      });
    } catch (error) {
      console.error("Unable to reclaim an unused image object",error.code ?? error.name);
    }
  }

  const profileUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * mb, files: 1, fields: 0, parts: 2 } }).single("image");
  app.post("/api/account/avatar", requireUser, profileUpload, async (req,res) => {
    const image = await validateImage(req.file,"profile");
    const previous = transaction(db, () => {
      const account = db.prepare("SELECT avatar,status FROM users WHERE id=?").get(req.user.id);
      if (account?.status !== "active") throw requestError(403,"Your account is unavailable.");
      db.prepare("UPDATE users SET avatar=? WHERE id=?").run(storage.putSync(image).id,req.user.id);
      return account.avatar;
    });
    collectObject(previous);
    res.sendStatus(204);
  });
  app.delete("/api/account/avatar", requireUser, (req,res) => {
    const previous = db.prepare("SELECT avatar FROM users WHERE id=?").get(req.user.id)?.avatar;
    db.prepare("UPDATE users SET avatar=NULL WHERE id=?").run(req.user.id);
    collectObject(previous);
    res.sendStatus(204);
  });
  app.get("/api/account/avatar", requireUser, (req,res) => {
    const { avatar } = db.prepare("SELECT avatar FROM users WHERE id=?").get(req.user.id);
    if (!avatar) return res.sendStatus(404);
    return objectResponse(res,avatar,"image/png","private, no-store");
  });
  const workspaceLogo = (req,_res,next) => {
    if (!["manager","owner"].includes(orgRole(db,req.params.id,req.user.id))) throw requestError(404,"Workspace not found.");
    next();
  };
  app.post("/api/organizations/:id/logo", requireUser, workspaceLogo, profileUpload, async (req,res) => {
    const image = await validateImage(req.file,"profile");
    const previous = transaction(db, () => {
      if (!["manager","owner"].includes(orgRole(db,req.params.id,req.user.id))) throw requestError(404,"Workspace not found.");
      const { logo } = db.prepare("SELECT logo FROM organizations WHERE id=?").get(req.params.id);
      db.prepare("UPDATE organizations SET logo=? WHERE id=?").run(storage.putSync(image).id,req.params.id);
      return logo;
    });
    collectObject(previous);
    res.sendStatus(204);
  });
  app.get("/api/organizations/:id/logo", requireUser, (req,res) => {
    if (!orgRole(db,req.params.id,req.user.id)) return res.sendStatus(404);
    const { logo } = db.prepare("SELECT logo FROM organizations WHERE id=?").get(req.params.id);
    if (!logo) return res.sendStatus(404);
    return objectResponse(res,logo,"image/png","private, no-store");
  });

  app.get("/branding-assets/:id", (req, res) => {
    if (!objectId.test(req.params.id)) return res.sendStatus(404);
    const asset = db.prepare("SELECT id, mime FROM branding_assets WHERE id = ?").get(req.params.id);
    return asset ? objectResponse(res, asset.id, asset.mime, "public, max-age=31536000, immutable") : res.sendStatus(404);
  });
  async function serveImage(req, res) {
    res.set("Cache-Control", "private, no-store");
    const match = imageKey.exec(req.params.key);
    if (!match) return res.sendStatus(404);
    const [, id, extension] = match;
    const image = db.prepare("SELECT * FROM images WHERE id = ?").get(id);
    if (!image || (extension && extension !== imageExtensions[image.mime]) ||
        !imageCanRead(db,image,req.user?.id)) return res.sendStatus(404);
    if (req.query.download === "1") res.attachment(image.name.replace(/\.[^.]+$/, "") + "." + imageExtensions[image.mime]);
    return objectResponse(res, image.object_id, image.mime, "private, no-store");
  }
  app.get("/images/:key", auth.identify, serveImage);
  app.get("/:key", (req, _res, next) => imageKey.test(req.params.key) ? next() : next("route"), auth.identify, serveImage);
  app.get("/favicon.ico", (_req, res) => {
    res.set("Cache-Control", "no-store").redirect(302, basePath + iconUrl(publicBranding(installation(db))));
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "API endpoint not found." }));
  app.use(express.static(dist, { index: false, redirect: false, dotfiles: "deny" }));
  app.get("/{*path}", auth.identify, (req, res) => {
    res.set("Cache-Control", "no-store");
    const installed = installation(db);
    const go = (path) => res.redirect(302, basePath + path);
    if (!installed && req.path !== "/setup" && req.path !== "/software-notices") return go("/setup");
    if (installed && req.path === "/setup") return go("/login");
    const site = publicOptions();
    if (req.path === "/" && (req.user || !site.landing)) return go(req.user ? "/dashboard" : "/login");
    if (req.path === "/register" && !site.registration) return go("/login");
    if ((req.path === "/demo" && !site.demo) || (["/gallery","/galleries"].includes(req.path) && !site.galleries)) {
      return res.sendStatus(404);
    }
    const guestPages = ["/", "/login", "/register", "/setup", "/activate", "/demo", "/gallery", "/galleries", "/software-notices"];
    if (!req.user && Object.hasOwn(pages, req.path) && !guestPages.includes(req.path)) {
      return go("/login");
    }
    if (!existsSync(join(dist, "index.html"))) throw requestError(503, "Build the frontend before starting the server.");
    const page = Object.hasOwn(pages, req.path) ? pages[req.path] : "Page not found";
    const html = readFileSync(join(dist, "index.html"), "utf8");
    return res.status(Object.hasOwn(pages, req.path) ? 200 : 404)
      .type("html").send(brandedDocument(html, publicBranding(installed), page, !site.registration, basePath, !hostedMode));
  });
  app.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError) return res.status(422).json({ error: "The upload exceeded a file or form limit." });
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    res.status(status).json({ error: status < 500 ? error.message : "The server could not complete this request." });
  });
  const entry = basePath ? express().disable("x-powered-by").use(basePath, app) : app;
  return { app: entry, close: () => db.close() };
}

