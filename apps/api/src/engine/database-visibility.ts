/** PostgreSQL databases used for administration or as NagaDB implementation details. */
export function isHiddenPostgresDatabase(name: string) {
  return name === "postgres" || /^ndb_(?:snap|rb|rs)_/.test(name);
}

/** SQL predicate equivalent to isHiddenPostgresDatabase for pg_database queries. */
export function postgresUserDatabasePredicate(alias = "") {
  const column = (name: string) => `${alias ? `${alias}.` : ""}${name}`;
  return `${column("datistemplate")} = false AND ${column("datname")} <> 'postgres' AND ${column("datname")} !~ '^ndb_(snap|rb|rs)_'`;
}
