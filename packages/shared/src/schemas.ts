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
  engine: z.enum(["postgres", "mysql", "mariadb", "mongodb", "redis"]).default("postgres"),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(5432),
  adminUser: z.string().min(1).max(128),
  adminPassword: z.string().min(1).max(500),
  ssl: z.enum(["disable", "require", "verify-full"]).default("require"),
  isDefault: z.boolean().default(false),
  provider: z.string().max(40).optional(),
  region: z.string().max(40).optional(),
  size: z.string().max(40).optional(),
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
