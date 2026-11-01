export const ENGINE_IDS = [
  "oracle",
  "mysql",
  "sqlserver",
  "postgres",
  "mongodb",
  "snowflake",
  "databricks",
  "redis",
  "db2",
  "cassandra",
  "mariadb",
] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

export type EngineModel = "relational" | "warehouse" | "document" | "key-value" | "wide-column";
export type EngineSurface = "sql" | "documents" | "key-values" | "cql";

export interface EngineCapabilities {
  databases: boolean;
  roles: boolean;
  tables: boolean;
  extensions: boolean;
  activity: boolean;
  vacuum: boolean;
  imports: "pg_dump" | "mysqldump" | "mongodump" | "none";
}

export interface EngineMeta {
  id: EngineId;
  label: string;
  defaultPort: number;
  connScheme: string;
  /** Data model drives the shared UI family; engines still retain native operations. */
  model: EngineModel;
  surface: EngineSurface;
  supported: boolean; // adapter implemented on the API
  capabilities: EngineCapabilities;
}

const FULL: EngineCapabilities = {
  databases: true,
  roles: true,
  tables: true,
  extensions: true,
  activity: true,
  vacuum: true,
  imports: "pg_dump",
};

export const ENGINES: Record<EngineId, EngineMeta> = {
  oracle: {
    id: "oracle", label: "Oracle", defaultPort: 1521, connScheme: "oracle", model: "relational", surface: "sql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  postgres: {
    id: "postgres",
    label: "PostgreSQL",
    defaultPort: 5432,
    connScheme: "postgres",
    model: "relational",
    surface: "sql",
    supported: true,
    capabilities: FULL,
  },
  mysql: {
    id: "mysql",
    label: "MySQL",
    defaultPort: 3306,
    connScheme: "mysql",
    model: "relational",
    surface: "sql",
    supported: true,
    capabilities: { databases: true, roles: true, tables: true, extensions: false, activity: true, vacuum: true, imports: "none" },
  },
  mariadb: {
    id: "mariadb",
    label: "MariaDB",
    defaultPort: 3306,
    connScheme: "mysql",
    model: "relational",
    surface: "sql",
    supported: true,
    capabilities: { databases: true, roles: true, tables: true, extensions: false, activity: true, vacuum: true, imports: "none" },
  },
  mongodb: {
    id: "mongodb",
    label: "MongoDB",
    defaultPort: 27017,
    connScheme: "mongodb",
    model: "document",
    surface: "documents",
    supported: true,
    capabilities: { databases: true, roles: false, tables: false, extensions: false, activity: true, vacuum: false, imports: "none" },
  },
  sqlserver: {
    id: "sqlserver", label: "Microsoft SQL Server", defaultPort: 1433, connScheme: "sqlserver", model: "relational", surface: "sql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  snowflake: {
    id: "snowflake", label: "Snowflake", defaultPort: 443, connScheme: "snowflake", model: "warehouse", surface: "sql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  databricks: {
    id: "databricks", label: "Databricks", defaultPort: 443, connScheme: "databricks", model: "warehouse", surface: "sql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  redis: {
    id: "redis",
    label: "Redis",
    defaultPort: 6379,
    connScheme: "redis",
    model: "key-value",
    surface: "key-values",
    supported: true,
    capabilities: { databases: true, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  db2: {
    id: "db2", label: "IBM Db2", defaultPort: 50000, connScheme: "db2", model: "relational", surface: "sql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
  cassandra: {
    id: "cassandra", label: "Apache Cassandra", defaultPort: 9042, connScheme: "cassandra", model: "wide-column", surface: "cql",
    supported: false, capabilities: { databases: false, roles: false, tables: false, extensions: false, activity: false, vacuum: false, imports: "none" },
  },
};
