import { describe, expect, it } from "vitest";
import { redisCommandPolicy } from "./redis-commands";

describe("redisCommandPolicy", () => {
  it("keeps ordinary key operations within the registered database scope", () => {
    expect(redisCommandPolicy(["SET", "key", "value"], 3)).toMatchObject({
      allowed: true,
      scope: "database",
      writes: true,
      confirm: false,
    });
  });

  it.each([
    ["EVAL", "return 1", "0"],
    ["EVALSHA", "abc", "0"],
    ["FCALL", "function", "0"],
    ["MODULE", "LOAD", "/tmp/module.so"],
    ["SLOWLOG", "RESET"],
    ["LATENCY", "RESET"],
    ["SENTINEL", "FAILOVER", "primary"],
    ["FAILOVER", "TO", "replica"],
  ])("requires server-write scope and confirmation for %s", (...args) => {
    expect(redisCommandPolicy(args, 3)).toMatchObject({
      allowed: true,
      scope: "server-write",
      writes: true,
      confirm: true,
    });
  });

  it("blocks connection commands that could change the selected logical database", () => {
    expect(redisCommandPolicy(["SELECT", "4"], 3)).toMatchObject({
      allowed: false,
      scope: "database",
    });
  });

  it("requires server-read scope for global MEMORY diagnostics", () => {
    expect(redisCommandPolicy(["MEMORY", "STATS"], 3)).toMatchObject({ scope: "server-read", writes: false });
    expect(redisCommandPolicy(["MEMORY", "USAGE", "key"], 3)).toMatchObject({ scope: "database", writes: false });
  });
});
