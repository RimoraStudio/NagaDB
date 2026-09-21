/** Caller-supplied tenant key */
export const DATABASE_KEY_RE = /^[a-z][a-z0-9_-]{1,30}$/;

/** Postgres identifier after normalization */
export const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;

/** key → identifier-safe form: lowercase, - and space → _ */
export function nameKey(key: string): string {
  return key.toLowerCase().replace(/[-\s]/g, "_");
}

export function quoteIdent(name: string): string {
  if (!IDENT_RE.test(name)) throw new Error(`invalid identifier: ${name}`);
  return `"${name}"`;
}
