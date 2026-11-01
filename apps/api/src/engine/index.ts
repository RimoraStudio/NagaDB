import { ApiError, ENGINES, type EngineId } from "@nagadb/shared";
import * as postgres from "./postgres.js";
import * as mysql from "./mysql.js";
import * as mongodb from "./mongodb.js";
import * as redis from "./redis.js";

const mongoAdapter = new Proxy({ ...mongodb } as unknown as typeof postgres, {
  get(target, property, receiver) {
    const implementation = Reflect.get(target, property, receiver);
    if (implementation !== undefined) return implementation;
    if (typeof property === "string") {
      return () => {
        throw new ApiError(422, "FEATURE_GATED", `MongoDB does not support the ${property} operation in this release`);
      };
    }
    return implementation;
  },
});

const IMPLS = {
  postgres,
  mysql: mysql as unknown as typeof postgres,
  mariadb: mysql as unknown as typeof postgres,
  mongodb: mongoAdapter,
  redis: redis as unknown as typeof postgres,
} as const;

export function engineFor(id: string): typeof postgres {
  const meta = ENGINES[id as EngineId];
  if (!meta) throw new ApiError(422, "VALIDATION_ERROR", `unknown engine "${id}"`);
  if (!meta.supported || !(id in IMPLS))
    throw new ApiError(422, "FEATURE_GATED", `${meta.label} support is not available yet`);
  return IMPLS[id as keyof typeof IMPLS];
}

export { type ServerConn } from "./postgres.js";
