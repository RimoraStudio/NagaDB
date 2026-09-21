export const ENGINE_IDS = ["postgres", "mysql", "mariadb", "mongodb", "redis"] as const;
export type EngineId = (typeof ENGINE_IDS)[number];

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
  postgres: {
    id: "postgres",
    label: "PostgreSQL",
    defaultPort: 5432,
    connScheme: "postgres",
    supported: true,
    capabilities: FULL,
  },
  mysql: {
    id: "mysql",
    label: "MySQL",
    defaultPort: 3306,
    connScheme: "mysql",
    supported: true,
    capabilities: { databases: true, roles: true, tables: true, extensions: false, activity: true, vacuum: true, imports: "mysqldump" },
  },
  mariadb: {
    id: "mariadb",
    label: "MariaDB",
    defaultPort: 3306,
    connScheme: "mysql",
    supported: true,
    capabilities: { databases: true, roles: true, tables: true, extensions: false, activity: true, vacuum: true, imports: "mysqldump" },
  },
  mongodb: {
    id: "mongodb",
    label: "MongoDB",
    defaultPort: 27017,
    connScheme: "mongodb",
    supported: false,
    capabilities: { databases: true, roles: true, tables: true, extensions: false, activity: true, vacuum: false, imports: "mongodump" },
  },
  redis: {
    id: "redis",
    label: "Redis",
    defaultPort: 6379,
    connScheme: "redis",
    supported: false,
    capabilities: { databases: true, roles: true, tables: false, extensions: false, activity: true, vacuum: false, imports: "none" },
  },
};
