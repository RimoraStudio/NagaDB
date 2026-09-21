import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { config } from "./config.js";
import { migrate, db, schema } from "./registry/db.js";
import { hashPassword } from "./common/crypto.js";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

async function bootstrap() {
  await migrate();
  await bootstrapKey();
  await bootstrapAdmin();

  const app = await NestFactory.create(AppModule);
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
  const raw = config.adminKey ?? `ndb_${randomBytes(24).toString("base64url")}`;
  if (!config.adminKey) console.log(`bootstrap admin key (shown once): ${raw}`);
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
