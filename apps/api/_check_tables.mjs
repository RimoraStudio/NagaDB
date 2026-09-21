import { createClient } from "@libsql/client";
const c = createClient({ url: "file:data/nagadb.db" });
const n = await c.execute("SELECT id, org_id, user_id, kind, title, read_at, created_at FROM notifications ORDER BY created_at DESC LIMIT 10");
console.log(JSON.stringify(n.rows, null, 1));
const u = await c.execute("SELECT id, org_id, email, role FROM users LIMIT 10");
console.log("users:", JSON.stringify(u.rows));
