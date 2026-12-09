import { Injectable } from "@nestjs/common";
import { ApiError, type MongoCreateIndexInput } from "@nagadb/shared";
import * as mongo from "../../engine/mongodb.js";
import { connOf, getEngineDatabase } from "./database-context.js";

/** MongoDB document/collection/index operations, split out of DatabasesService. */
@Injectable()
export class MongoDatabasesService {
  private target(orgId: string, key: string) {
    return getEngineDatabase(orgId, key, "mongodb");
  }

  private assertWritable(s: { readOnly: boolean | null }) {
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "MongoDB server is registered as read-only");
  }

  async mongoCollections(orgId: string, key: string) {
    const { t, s } = await this.target(orgId, key);
    return mongo.listCollections(connOf(s), t.database);
  }

  async mongoDatabaseStats(orgId: string, key: string) {
    const { t, s } = await this.target(orgId, key);
    return mongo.databaseStats(connOf(s), t.database);
  }

  async mongoCreateCollection(orgId: string, key: string, name: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.createCollection(connOf(s), t.database, name);
  }

  async mongoRenameCollection(orgId: string, key: string, name: string, nextName: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.renameCollection(connOf(s), t.database, name, nextName);
  }

  async mongoDropCollection(orgId: string, key: string, name: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.dropCollection(connOf(s), t.database, name);
  }

  async mongoCollectionStats(orgId: string, key: string, collection: string) {
    const { t, s } = await this.target(orgId, key);
    return mongo.collectionStats(connOf(s), t.database, collection);
  }

  async mongoIndexes(orgId: string, key: string, collection: string) {
    const { t, s } = await this.target(orgId, key);
    return mongo.listIndexes(connOf(s), t.database, collection);
  }

  async mongoCreateIndex(orgId: string, key: string, input: MongoCreateIndexInput) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.createIndex(connOf(s), t.database, input);
  }

  async mongoDropIndex(orgId: string, key: string, collection: string, name: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.dropIndex(connOf(s), t.database, collection, name);
  }

  async mongoDocuments(
    orgId: string,
    key: string,
    collection: string,
    options: { limit?: number; offset?: number; filter?: string },
  ) {
    const { t, s } = await this.target(orgId, key);
    return mongo.listDocuments(connOf(s), t.database, collection, options);
  }

  async mongoInsertDocument(orgId: string, key: string, collection: string, document: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.insertDocument(connOf(s), t.database, collection, document);
  }

  async mongoReplaceDocument(orgId: string, key: string, collection: string, id: string, document: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.replaceDocument(connOf(s), t.database, collection, id, document);
  }

  async mongoDeleteDocument(orgId: string, key: string, collection: string, id: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return mongo.deleteDocument(connOf(s), t.database, collection, id);
  }
}
