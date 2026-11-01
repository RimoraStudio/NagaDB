export type MongoDatabase = {
  key: string;
  serverId: string;
  serverName?: string;
  database: string;
  host?: string;
  port?: number;
  user?: string;
  ssl?: string;
  mongoOptions?: { hosts?: string[]; replicaSet?: string; authSource?: string; srv?: boolean };
  status: string;
  engine: string;
  readOnly?: boolean;
};

export type MongoCollection = {
  name: string;
  type: string;
  options?: Record<string, unknown>;
};

export type MongoDocument = { id: string; document: string };

export type MongoIndex = {
  name: string;
  key: Record<string, number | string>;
  unique: boolean;
  sparse: boolean;
  expireAfterSeconds?: number;
};

export type MongoCollectionStats = {
  collection: string;
  documentCount: number;
  dataSizeBytes: number;
  storageSizeBytes: number;
  indexSizeBytes: number;
  indexCount: number;
};

export type MongoDatabaseStats = {
  collections: number;
  views: number;
  documents: number;
  dataSizeBytes: number;
  storageSizeBytes: number;
  indexCount: number;
  indexSizeBytes: number;
  averageDocumentSizeBytes: number;
};

export type MongoConnection = {
  host?: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  authSource?: string;
  ssl?: string;
  mongoOptions?: { hosts?: string[]; replicaSet?: string; authSource?: string; srv?: boolean };
};
