import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { emailSchema, hashPassword, passwordSchema } from "./auth.js";
import { openStore, transaction } from "./store.js";
import { audit } from "./accounts.js";

const email = emailSchema.parse(process.argv[2]);
const password = passwordSchema.parse(readFileSync(0, "utf8").replace(/\r?\n$/, ""));
const encoded = await hashPassword(password);
const db = openStore(resolve(process.env.IMAGEHOST_DATA_DIR || "data"));
try {
  transaction(db, () => {
    const admin = db.prepare("SELECT id FROM users WHERE email = ? AND role = 'admin'").get(email);
    if (!admin) throw new Error("No administrator exists with that email.");
    db.prepare("UPDATE users SET password = ? WHERE id = ?").run(encoded, admin.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(admin.id);
    db.prepare("DELETE FROM account_tokens WHERE user_id = ?").run(admin.id);
    audit(db, "account.local_recovery", null, admin.id);
  });
  console.log("Administrator password reset and existing sessions revoked.");
} finally {
  db.close();
}
