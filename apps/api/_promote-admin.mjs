import { createClient } from "@libsql/client";

const db = createClient({ url: `file:${process.env.SQLITE_PATH ?? "./data/nagadb.db"}` });
const target = process.argv[2];

const users = await db.execute("SELECT email, is_admin FROM users");
if (!target) {
  console.log("users:");
  for (const u of users.rows) console.log(`  ${u.email}  admin=${u.is_admin}`);
  process.exit(0);
}

const r = await db.execute({ sql: "UPDATE users SET is_admin = 1 WHERE email = ?", args: [target] });
console.log(r.rowsAffected ? `promoted ${target}` : `no user with email ${target}`);
