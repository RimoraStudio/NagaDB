import { Injectable } from "@nestjs/common";
import { ApiError, redisCommandPolicy } from "@nagadb/shared";
import * as redis from "../../engine/redis.js";
import { connOf, getEngineDatabase } from "./database-context.js";

/** Redis logical-DB key/command operations, split out of DatabasesService. */
@Injectable()
export class RedisDatabasesService {
  private target(orgId: string, key: string) {
    return getEngineDatabase(orgId, key, "redis");
  }

  private assertWritable(s: { readOnly: boolean | null }) {
    if (s.readOnly) throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
  }

  async redisKeys(orgId: string, key: string, cursor: string, match: string, count: number) {
    const { t, s } = await this.target(orgId, key);
    return redis.scanKeys(connOf(s), Number(t.database), cursor, match, count);
  }

  async redisKey(orgId: string, key: string, redisKey: string) {
    const { t, s } = await this.target(orgId, key);
    return redis.readKey(connOf(s), Number(t.database), redisKey);
  }

  async updateRedisString(orgId: string, key: string, redisKey: string, value: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return redis.updateStringKey(connOf(s), Number(t.database), redisKey, value);
  }

  async createRedisString(orgId: string, key: string, redisKey: string, value: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return redis.createStringKey(connOf(s), Number(t.database), redisKey, value);
  }

  async renameRedisKey(orgId: string, key: string, redisKey: string, nextKey: string) {
    const { t, s } = await this.target(orgId, key);
    this.assertWritable(s);
    return redis.renameKey(connOf(s), Number(t.database), redisKey, nextKey);
  }

  async redisSummary(orgId: string, key: string) {
    const { t, s } = await this.target(orgId, key);
    return redis.databaseSummary(connOf(s), Number(t.database));
  }

  async redisCommand(orgId: string, key: string, args: string[]) {
    const { t, s } = await this.target(orgId, key);
    if (s.readOnly && redisCommandPolicy(args, Number(t.database)).writes)
      throw new ApiError(403, "FORBIDDEN", "Redis server is registered as read-only");
    return redis.executeCommand(connOf(s), Number(t.database), args);
  }
}
