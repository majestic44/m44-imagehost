import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { audit } from "./accounts.js";
import { digest, emailSchema, requireAdmin, requireUser } from "./auth.js";
import { transaction } from "./store.js";

export const uuid = z.uuid();
const title = z.string().trim().min(1).max(100);
const description = z.string().trim().max(500);
const memberRole = z.enum(["viewer","contributor","manager"]);
const privilege = { viewer: 1, contributor: 2, manager: 3, owner: 4 };
export const workspaceInput = z.strictObject({ name: title, description: description.default("") });

export function orgRole(db, org, user) {
  if (!org || !user) return null;
  return db.prepare("SELECT role FROM organization_members WHERE org_id=? AND user_id=?").get(org,user)?.role;
}

export function imageCanManage(db, image, user) {
  if (!image || !user) return false;
  if (!image.org_id) return image.owner === user;
  const role = privilege[orgRole(db, image.org_id, user)];
  return role >= privilege.manager || (role >= privilege.contributor && image.owner === user);
}

export function imageCanShare(db, image, user) {
  if (!image || !user) return false;
  return image.org_id ? privilege[orgRole(db,image.org_id,user)] >= privilege.manager : image.owner === user;
}

const imageGrants = `(
  EXISTS (SELECT 1 FROM image_shares s WHERE s.image_id=i.id AND s.user_id=u.id)
  OR EXISTS (SELECT 1 FROM image_org_shares s JOIN organization_members m ON m.org_id=s.org_id
    WHERE s.image_id=i.id AND m.user_id=u.id)
  OR EXISTS (SELECT 1 FROM collection_images ci JOIN collection_shares s ON s.collection_id=ci.collection_id
    WHERE ci.image_id=i.id AND s.user_id=u.id)
  OR EXISTS (SELECT 1 FROM collection_images ci JOIN collection_org_shares s ON s.collection_id=ci.collection_id
    JOIN organization_members m ON m.org_id=s.org_id WHERE ci.image_id=i.id AND m.user_id=u.id)
)`;

export function imageCanRead(db, image, user) {
  if (!image) return false;
  if (image.visibility !== "private") return true;
  if (!user) return false;
  if (image.org_id ? orgRole(db, image.org_id, user) : image.owner === user) return true;
  return Boolean(db.prepare(`SELECT 1 FROM images i JOIN users u ON u.id=? AND u.status='active'
    WHERE i.id=? AND ${imageGrants}`).get(user,image.id));
}

export function sharedImageRows(db, user, offset = 0) {
  return db.prepare(`SELECT i.* FROM images i JOIN users u ON u.id=? AND u.status='active'
    WHERE (i.owner != u.id OR i.org_id IS NOT NULL) AND ${imageGrants}
    ORDER BY i.created DESC LIMIT 51 OFFSET ?`).all(user,offset);
}

function collectionCanManage(db, collection, user) {
  if (!collection) return false;
  return collection.org_id ? privilege[orgRole(db, collection.org_id, user)] >= privilege.manager : collection.owner === user;
}

const collectionGrants = `(
  EXISTS (SELECT 1 FROM collection_shares s WHERE s.collection_id=c.id AND s.user_id=u.id)
  OR EXISTS (SELECT 1 FROM collection_org_shares s JOIN organization_members m ON m.org_id=s.org_id
    WHERE s.collection_id=c.id AND m.user_id=u.id)
)`;

export function installWorkspaceRoutes(app, { db, json, input, requestError, publicOptions, imageRecord, collectObject }) {
  const options = (id) => db.prepare("SELECT * FROM organizations WHERE id=?").get(id);
  const collection = (id) => db.prepare("SELECT * FROM collections WHERE id=?").get(id);
  function requiredRole(org, user, minimum) {
    const role = orgRole(db, org, user);
    if (!role) throw requestError(404, "Workspace not found.");
    if (privilege[role] < privilege[minimum]) throw requestError(403, "Your workspace role cannot perform this action.");
    return role;
  }

  app.get("/api/organizations", requireUser, (req, res) => {
    res.json(db.prepare(`SELECT o.id,o.name,o.description,m.role FROM organizations o JOIN organization_members m
      ON o.id=m.org_id WHERE m.user_id=? ORDER BY o.name`).all(req.user.id));
  });

  app.get("/api/admin/organizations", requireAdmin, (_req, res) => {
    res.json(db.prepare(`SELECT o.id,o.name,o.created,(SELECT COUNT(*) FROM organization_members WHERE org_id=o.id) AS members,
      (SELECT COALESCE(SUM(size),0) FROM images WHERE org_id=o.id) AS bytes FROM organizations o ORDER BY o.created DESC LIMIT 200`).all());
  });

  app.post("/api/organizations", requireUser, json, (req, res) => {
    const { name, description } = input(workspaceInput, req.body);
    const id = randomUUID();
    transaction(db, () => {
      db.prepare("INSERT INTO organizations (id,name,description,created) VALUES (?,?,?,?)").run(id,name,description,Date.now());
      db.prepare("INSERT INTO organization_members VALUES (?,?,'owner')").run(id,req.user.id);
      audit(db,"organization.created",req.user.id,id);
    });
    res.status(201).json({ id, name, description, role: "owner" });
  });

  app.get("/api/organizations/:id", requireUser, (req, res) => {
    const { id } = req.params;
    const role = requiredRole(id,req.user.id,"viewer");
    const { name, description, logo } = options(id);
    const used = db.prepare("SELECT COUNT(*) AS imageCount,COALESCE(SUM(size),0) AS bytes FROM images WHERE org_id=?").get(id);
    const members = db.prepare(`SELECT u.id,u.display_name AS displayName,m.role
      FROM organization_members m JOIN users u ON u.id=m.user_id WHERE m.org_id=? ORDER BY u.display_name,u.id`).all(id);
    if (privilege[role] >= privilege.manager) {
      const email = db.prepare("SELECT email FROM users WHERE id=?");
      for (const member of members) member.email = email.get(member.id).email;
    }
    res.json({ id, name, description, hasLogo: Boolean(logo), role, ...used, members });
  });

  app.patch("/api/organizations/:id", requireUser, json, (req, res) => {
    const { id } = req.params;
    requiredRole(id,req.user.id,"manager");
    const { name, description } = input(workspaceInput,req.body);
    db.prepare("UPDATE organizations SET name=?,description=? WHERE id=?").run(name,description,id);
    res.json({ id,name,description });
  });

  app.post("/api/organizations/:id/invites", requireUser, json, (req, res) => {
    const { id } = req.params;
    requiredRole(id,req.user.id,"manager");
    const { email, role } = input(z.strictObject({ email: emailSchema, role: memberRole }),req.body);
    const code = randomBytes(32).toString("hex");
    const now = Date.now();
    transaction(db, () => {
      db.prepare("DELETE FROM organization_invites WHERE expires<=? OR (org_id=? AND email=?)").run(now,id,email);
      db.prepare("INSERT INTO organization_invites VALUES (?,?,?,?,?)").run(digest(code),id,email,role,now+86400000);
      audit(db,"organization.invited",req.user.id,id);
    });
    res.status(201).json({ code });
  });

  app.post("/api/organization-invites", requireUser, json, (req, res) => {
    const { code } = input(z.strictObject({ code: z.string().regex(/^[a-f0-9]{64}$/) }),req.body);
    const id = transaction(db, () => {
      const token = digest(code);
      const invite = db.prepare("SELECT * FROM organization_invites WHERE token=? AND email=? AND expires>?")
        .get(token,req.user.email,Date.now());
      if (!invite) throw requestError(404,"Invitation is invalid or expired.");
      db.prepare("INSERT INTO organization_members VALUES (?,?,?) ON CONFLICT(org_id,user_id) DO NOTHING")
        .run(invite.org_id,req.user.id,invite.role);
      db.prepare("DELETE FROM organization_invites WHERE token=?").run(token);
      audit(db,"organization.invite_accepted",req.user.id,invite.org_id);
      return invite.org_id;
    });
    res.json({ id });
  });

  app.patch("/api/organizations/:id/members/:userId", requireUser, json, (req, res) => {
    const { id, userId } = req.params;
    const { role } = input(z.strictObject({ role: memberRole }),req.body);
    transaction(db, () => {
      requiredRole(id,req.user.id,"manager");
      const existing = orgRole(db,id,userId);
      if (!existing) throw requestError(404,"Member not found.");
      if (existing === "owner") throw requestError(409,"Transfer ownership before changing the owner’s role.");
      db.prepare("UPDATE organization_members SET role=? WHERE org_id=? AND user_id=?").run(role,id,userId);
      audit(db,"organization.role_changed",req.user.id,userId);
    });
    res.sendStatus(204);
  });

  app.delete("/api/organizations/:id/members/:userId", requireUser, (req, res) => {
    const { id, userId } = req.params;
    transaction(db, () => {
      requiredRole(id,req.user.id,"manager");
      if (orgRole(db,id,userId) === "owner") throw requestError(409,"Transfer ownership before removing the owner.");
      db.prepare("DELETE FROM organization_members WHERE org_id=? AND user_id=?").run(id,userId);
      audit(db,"organization.member_removed",req.user.id,userId);
    });
    res.sendStatus(204);
  });

  app.post("/api/organizations/:id/ownership", requireUser, json, (req, res) => {
    const { id } = req.params;
    const { user } = input(z.strictObject({ user: uuid }),req.body);
    transaction(db, () => {
      requiredRole(id,req.user.id,"owner");
      if (user === req.user.id || !orgRole(db,id,user) ||
          !db.prepare("SELECT 1 FROM users WHERE id=? AND status='active'").get(user)) {
        throw requestError(422,"Select another active organization member.");
      }
      const update = db.prepare("UPDATE organization_members SET role=? WHERE org_id=? AND user_id=?");
      update.run("owner",id,user);
      update.run("manager",id,req.user.id);
      audit(db,"organization.owner_transferred",req.user.id,user);
    });
    res.sendStatus(204);
  });

  app.delete("/api/organizations/:id", requireUser, (req, res) => {
    const { id } = req.params;
    const logo = transaction(db, () => {
      requiredRole(id,req.user.id,"owner");
      if (db.prepare("SELECT 1 FROM images WHERE org_id=? UNION ALL SELECT 1 FROM collections WHERE org_id=?").get(id,id)) {
        throw requestError(409,"Remove the workspace’s images and collections before deleting it.");
      }
      const { logo } = options(id);
      db.prepare("DELETE FROM organizations WHERE id=?").run(id);
      audit(db,"organization.deleted",req.user.id,id);
      return logo;
    });
    collectObject(logo);
    res.sendStatus(204);
  });

  const collectionInput = workspaceInput.extend({ public: z.boolean().default(false), cover: uuid.nullable().default(null) });
  const collectionRows = (id) => db.prepare(`
    SELECT i.* FROM images i JOIN collection_images x ON x.image_id=i.id WHERE x.collection_id=? ORDER BY i.created DESC
  `).all(id);

  app.get("/api/collections", requireUser, (req,res) => {
    const org = req.query.org ? input(uuid,req.query.org) : null;
    if (org) requiredRole(org,req.user.id,"viewer");
    const rows = org ? db.prepare("SELECT * FROM collections WHERE org_id=? ORDER BY created DESC").all(org) :
      db.prepare("SELECT * FROM collections WHERE org_id IS NULL AND owner=? ORDER BY created DESC").all(req.user.id);
    res.json(rows);
  });

  app.get("/api/shared/collections", requireUser, (req,res) => {
    res.json(db.prepare(`SELECT c.* FROM collections c JOIN users u ON u.id=? AND u.status='active'
      WHERE c.owner!=u.id AND ${collectionGrants} ORDER BY c.created DESC`).all(req.user.id));
  });

  app.post("/api/collections", requireUser, json, (req,res) => {
    const { name, description, org } = input(workspaceInput.extend({ org: uuid.nullable().default(null) }),req.body);
    if (org) requiredRole(org,req.user.id,"manager");
    const id = randomUUID();
    db.prepare("INSERT INTO collections (id,owner,org_id,name,description,created) VALUES (?,?,?,?,?,?)")
      .run(id,req.user.id,org,name,description,Date.now());
    res.status(201).json(collection(id));
  });

  app.get("/api/collections/:id", requireUser, (req,res) => {
    const { id } = req.params;
    const group = collection(id);
    const user = req.user.id;
    const editable = collectionCanManage(db,group,user);
    if (!group || (!editable && !orgRole(db,group.org_id,user) &&
        !db.prepare(`SELECT 1 FROM collections c JOIN users u ON u.id=? AND u.status='active'
        WHERE c.id=? AND ${collectionGrants}`).get(user,id))) throw requestError(404,"Collection not found.");
    res.json({ ...group, editable, images: collectionRows(id).map((image) => imageRecord(image,user)) });
  });

  app.patch("/api/collections/:id", requireUser, json, (req,res) => {
    const { id } = req.params;
    if (!collectionCanManage(db,collection(id),req.user.id)) throw requestError(404,"Collection not found.");
    const data = input(collectionInput,req.body);
    if (data.cover && !db.prepare("SELECT 1 FROM collection_images WHERE collection_id=? AND image_id=?").get(id,data.cover)) {
      throw requestError(422,"Select an image in this collection.");
    }
    db.prepare("UPDATE collections SET name=?,description=?,cover=?,public=? WHERE id=?").run(data.name,data.description,data.cover,+data.public,id);
    res.json(collection(id));
  });

  app.put("/api/collections/:id/images/:image", requireUser, (req,res) => {
    const { id, image } = req.params;
    const group = collection(id);
    if (!collectionCanManage(db,group,req.user.id)) throw requestError(404,"Collection not found.");
    const entry = db.prepare("SELECT * FROM images WHERE id=?").get(image);
    if (!entry || entry.org_id !== group.org_id || (!entry.org_id && entry.owner !== group.owner)) {
      throw requestError(404,"Image not found in this workspace.");
    }
    db.prepare("INSERT INTO collection_images VALUES (?,?) ON CONFLICT DO NOTHING").run(id,image);
    res.sendStatus(204);
  });

  app.delete("/api/collections/:id/images/:image", requireUser, (req,res) => {
    const { id, image } = req.params;
    if (!collectionCanManage(db,collection(id),req.user.id)) throw requestError(404,"Collection not found.");
    transaction(db, () => {
      db.prepare("DELETE FROM collection_images WHERE collection_id=? AND image_id=?").run(id,image);
      db.prepare("UPDATE collections SET cover=NULL WHERE id=? AND cover=?").run(id,image);
    });
    res.sendStatus(204);
  });

  app.delete("/api/collections/:id", requireUser, (req,res) => {
    if (!collectionCanManage(db,collection(req.params.id),req.user.id)) throw requestError(404,"Collection not found.");
    db.prepare("DELETE FROM collections WHERE id=?").run(req.params.id);
    res.sendStatus(204);
  });

  for (const resource of ["images","collections"]) {
    const entity = resource === "images" ? "image" : "collection";
    const view = resource === "images" ? (id) => db.prepare("SELECT * FROM images WHERE id=?").get(id) : collection;
    const manage = resource === "images" ? imageCanShare : collectionCanManage;
    const idColumn = entity + "_id";
    const users = entity + "_shares";
    const orgs = entity + "_org_shares";
    const route = `/api/${resource}/:id/shares`;
    const guard = (req,_res,next) => {
      if (!manage(db,view(req.params.id),req.user.id)) throw requestError(404,"Resource not found.");
      next();
    };
    app.get(route,requireUser,guard,(req,res) => res.json({
      users: db.prepare(`SELECT u.id,u.email FROM ${users} s JOIN users u ON u.id=s.user_id WHERE s.${idColumn}=? ORDER BY u.email`).all(req.params.id),
      organizations: db.prepare(`SELECT o.id,o.name FROM ${orgs} s JOIN organizations o ON o.id=s.org_id WHERE s.${idColumn}=? ORDER BY o.name`).all(req.params.id),
    }));
    app.post(route,requireUser,guard,json,(req,res) => {
      const target = input(z.union([z.strictObject({ email: emailSchema }), z.strictObject({ organization: uuid })]),req.body);
      if (target.email) {
        const user = db.prepare("SELECT id FROM users WHERE email=? AND status='active'").get(target.email);
        if (!user) throw requestError(404,"An active account with that email was not found.");
        db.prepare(`INSERT INTO ${users} VALUES (?,?) ON CONFLICT DO NOTHING`).run(req.params.id,user.id);
      } else {
        requiredRole(target.organization,req.user.id,"viewer");
        db.prepare(`INSERT INTO ${orgs} VALUES (?,?) ON CONFLICT DO NOTHING`).run(req.params.id,target.organization);
      }
      audit(db,entity+".share_granted",req.user.id,req.params.id);
      res.sendStatus(204);
    });
    app.delete(route+"/:type/:target",requireUser,guard,(req,res) => {
      const { id,type,target } = req.params;
      if (type === "users") db.prepare(`DELETE FROM ${users} WHERE ${idColumn}=? AND user_id=?`).run(id,target);
      else if (type === "organizations") db.prepare(`DELETE FROM ${orgs} WHERE ${idColumn}=? AND org_id=?`).run(id,target);
      else throw requestError(404,"Share not found.");
      audit(db,entity+".share_revoked",req.user.id,id);
      res.sendStatus(204);
    });
  }

  app.get("/api/galleries", (_req,res) => {
    if (!publicOptions().galleries) throw requestError(404,"Public galleries are disabled.");
    res.json(db.prepare("SELECT id,name,description FROM collections WHERE public=1 ORDER BY created DESC LIMIT 100").all());
  });
  app.get("/api/galleries/:id", (req,res) => {
    const group = publicOptions().galleries && collection(req.params.id);
    if (!group?.public) throw requestError(404,"Gallery not found.");
    const images = collectionRows(group.id).filter((image) => image.visibility === "public");
    res.json({
      id: group.id, name: group.name, description: group.description,
      cover: images.some((image) => image.id === group.cover) ? group.cover : null,
      images: images.map((image) => {
        const { id,name,url,preview,width,height } = imageRecord(image);
        return { id,name,url,preview,width,height };
      }),
    });
  });
}
