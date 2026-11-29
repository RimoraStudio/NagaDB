import "reflect-metadata";
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { config } from "./config.js";
import { migrate, db, schema } from "./registry/db.js";
import { hashPassword } from "./common/crypto.js";
import { persistStartupSecret } from "./common/startup-secret.js";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

async function bootstrap() {
  await migrate();
  await bootstrapKey();
  await bootstrapAdmin();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // serve the built web app (single-image deploy) when present
  const pub = join(process.cwd(), "public");
  if (existsSync(join(pub, "index.html"))) {
    app.useStaticAssets(pub);
    app.use((req: any, res: any, next: any) => {
      if (req.method === "GET" && !req.path.startsWith("/v1") && !req.path.includes(".")) {
        return res.sendFile(join(pub, "index.html"));
      }
      next();
    });
  }

  await app.listen(config.port);
  console.log(`nagadb api listening on :${config.port}`);
}

async function bootstrapKey() {
  const [existing] = await db.select().from(schema.apiClients).limit(1);
  if (existing) return;
  const [sysOrg] = await db
    .insert(schema.orgs)
    .values({ id: randomUUID(), name: "System", slug: "system", plan: "enterprise", createdAt: new Date() })
    .onConflictDoNothing()
    .returning();
  const orgId = sysOrg?.id ?? (await db.select().from(schema.orgs).where(eq(schema.orgs.slug, "system")).limit(1))[0].id;
  let raw = config.adminKey;
  if (!raw) {
    const file = join(dirname(config.sqlitePath), "nagadb-admin.key");
    try {
      raw = readFileSync(file, "utf8").trim();
    } catch {}
    if (!raw) {
      raw = `ndb_${randomBytes(24).toString("base64url")}`;
      persistStartupSecret("NAGADB_ADMIN_KEY", file, raw);
    }
  }
  await db.insert(schema.apiClients).values({
    id: randomUUID(),
    orgId,
    name: "bootstrap",
    keyHash: createHash("sha256").update(raw).digest("hex"),
    keyPrefix: raw.slice(0, 11),
    scopes: JSON.stringify(["*"]),
    createdAt: new Date(),
  });
}

/** env-seeded platform admin (instance-level, above org roles) */
async function bootstrapAdmin() {
  if (!config.adminEmail || !config.adminPassword) return;
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.isAdmin, true)).limit(1);
  if (existing) return;
  const [sysOrg] = await db
    .insert(schema.orgs)
    .values({ id: randomUUID(), name: "System", slug: "system", plan: "enterprise", createdAt: new Date() })
    .onConflictDoNothing()
    .returning();
  const orgId = sysOrg?.id ?? (await db.select().from(schema.orgs).where(eq(schema.orgs.slug, "system")).limit(1))[0].id;
  await db.insert(schema.users).values({
    id: randomUUID(),
    orgId,
    email: config.adminEmail,
    passwordHash: hashPassword(config.adminPassword),
    role: "owner",
    isAdmin: true,
    createdAt: new Date(),
  });
  console.log(`bootstrap platform admin: ${config.adminEmail}`);
}

bootstrap();
