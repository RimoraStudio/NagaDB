import { z } from "zod";
import { DATABASE_KEY_RE, IDENT_RE } from "./identifiers";
import { isValidScope } from "./scopes";

export const createOrgSchema = z.object({
  name: z.string().min(1).max(80),
  slug: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,40}$/)
    .optional(),
  adminEmail: z.string().email(),
  adminPassword: z.string().min(8).max(200),
});

export const createServerSchema = z.object({
  name: z.string().min(1).max(80),
  engine: z.enum(["oracle", "mysql", "sqlserver", "postgres", "mongodb", "snowflake", "databricks", "redis", "db2", "cassandra", "mariadb"]).default("postgres"),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(5432),
  adminUser: z.string().max(128).default(""),
  adminPassword: z.string().max(500).default(""),
  ssl: z.enum(["disable", "require", "verify-full"]).default("require"),
  mongoOptions: z.object({
    hosts: z.array(z.string().min(1).max(300)).min(1).max(16).optional(),
    authSource: z.string().min(1).max(128).optional(),
    replicaSet: z.string().min(1).max(255).optional(),
    srv: z.boolean().optional(),
  }).optional(),
  isDefault: z.boolean().default(false),
  provider: z.string().max(40).optional(),
  region: z.string().max(40).optional(),
  size: z.string().max(40).optional(),
}).superRefine((server, ctx) => {
  if (server.engine !== "redis" && !server.adminUser.trim())
    ctx.addIssue({ code: "custom", path: ["adminUser"], message: "admin user is required for this engine" });
  if (server.engine !== "redis" && !server.adminPassword)
    ctx.addIssue({ code: "custom", path: ["adminPassword"], message: "admin password is required for this engine" });
});

export const createHostSchema = z.object({
  name: z.string().min(1).max(80),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(22),
  sshUser: z.string().min(1).max(128),
  authType: z.enum(["password", "key"]),
  secret: z.string().min(8).max(4000),
});

export const provisionDatabaseSchema = z.object({
  key: z.string().regex(DATABASE_KEY_RE),
  serverId: z.string().uuid().optional(),
  databaseIndex: z.number().int().min(0).max(255).optional(),
  initialCollection: z.string().regex(IDENT_RE).optional(),
});

export const createRawDatabaseSchema = z.object({
  name: z.string().regex(IDENT_RE),
  ownerUser: z.string().regex(IDENT_RE).optional(),
});

export const createDbUserSchema = z.object({
  name: z.string().regex(IDENT_RE),
  password: z.string().min(8).max(200).optional(),
  databases: z
    .array(
      z.object({
        name: z.string().regex(IDENT_RE),
        privileges: z.enum(["read", "readwrite", "all"]),
      }),
    )
    .default([]),
});

export const createImportSchema = z.object({
  serverId: z.string().uuid(),
  database: z.string().regex(IDENT_RE),
  sourceUrl: z.string().url().startsWith("postgres"),
});

export const createApiClientSchema = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(z.string().refine(isValidScope, "invalid scope")).min(1).max(50),
});

export const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  role: z.enum(["admin", "member", "viewer", "billing"]).default("member"),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const mongoCollectionNameSchema = z.string().min(1).max(120).refine(
  (name) => name.trim().length > 0 && name !== "." && name !== ".." && !name.includes("\0") && !name.includes("/") && !name.startsWith("system."),
  "invalid MongoDB collection name",
);

const mongoIndexNameSchema = z.string().min(1).max(120).refine(
  (name) => name.trim().length > 0 && !name.includes("\0"),
  "invalid MongoDB index name",
);

const mongoIndexFieldSchema = z.string().min(1).max(200).refine(
  (field) => !field.includes("\0") && field.split(".").every((part) => part.length > 0 && !part.startsWith("$")),
  "invalid MongoDB index field",
);

export const mongoCreateCollectionSchema = z.object({ name: mongoCollectionNameSchema });
export const mongoRenameCollectionSchema = z.object({ name: mongoCollectionNameSchema });
export const mongoCollectionQuerySchema = z.object({ collection: mongoCollectionNameSchema });
export const mongoDropIndexQuerySchema = z.object({ collection: mongoCollectionNameSchema, name: mongoIndexNameSchema });

export const mongoCreateIndexSchema = z.object({
  collection: mongoCollectionNameSchema,
  keys: z.array(z.object({
    field: mongoIndexFieldSchema,
    direction: z.enum(["asc", "desc"]),
  })).min(1).max(16).refine(
    (keys) => new Set(keys.map((key) => key.field)).size === keys.length,
    "MongoDB index fields must be unique",
  ),
  name: mongoIndexNameSchema.optional(),
  unique: z.boolean().default(false),
  sparse: z.boolean().default(false),
});

export type MongoCreateIndexInput = z.infer<typeof mongoCreateIndexSchema>;
