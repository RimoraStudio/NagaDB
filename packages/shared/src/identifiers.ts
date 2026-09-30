/** Caller-supplied tenant key */
export const DATABASE_KEY_RE = /^[a-z][a-z0-9_-]{1,30}$/;

/** Postgres identifier after normalization */
export const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Physical database name. Wider than IDENT_RE so existing databases
 * (uppercase, dots, hyphens) can be adopted; still URI-path-safe for
 * pg_dump/restore connection strings.
 */
export const DB_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,62}$/;

/**
 * Existing object name (schema/table/column/role). Any quotable Postgres
 * identifier — safety comes from quoteIdent escaping, not the charset.
 * Double quotes excluded for simplicity (Postgres allows them escaped,
 * but real schemas never need them).
 */
export const OBJ_NAME_RE = /^[^\x00"]{1,63}$/;

/** key → identifier-safe form: lowercase, - . and space → _ */
export function nameKey(key: string): string {
  return key.toLowerCase().replace(/[-\s.]/g, "_");
}

export function quoteIdent(name: string): string {
  if (!name || name.includes("\0")) throw new Error(`invalid identifier: ${name}`);
  return `"${name.replace(/"/g, '""')}"`;
}

/** Quote a physical database name (may be an adopted non-normalized name) */
export function quoteDbIdent(name: string): string {
  if (!DB_IDENT_RE.test(name)) throw new Error(`invalid database identifier: ${name}`);
  return `"${name}"`;
}
