import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Client } from "ssh2";
import { and, eq } from "drizzle-orm";
import { ApiError, type createHostSchema } from "@nagadb/shared";
import type { z } from "zod";
import { db, schema } from "../../registry/db.js";
import { decrypt, encrypt, newPassword } from "../../common/crypto.js";

type CreateHost = z.infer<typeof createHostSchema>;
type HostRow = typeof schema.hosts.$inferSelect;

const pub = (h: HostRow) => ({
  id: h.id,
  name: h.name,
  host: h.host,
  port: h.port,
  sshUser: h.sshUser,
  authType: h.authType,
  createdAt: h.createdAt,
});

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

@Injectable()
export class HostsService {
  async get(orgId: string, id: string) {
    const [h] = await db
      .select()
      .from(schema.hosts)
      .where(and(eq(schema.hosts.id, id), eq(schema.hosts.orgId, orgId)));
    if (!h) throw new ApiError(404, "VALIDATION_ERROR", "host not found");
    return h;
  }

  async list(orgId: string) {
    const rows = await db.select().from(schema.hosts).where(eq(schema.hosts.orgId, orgId));
    return rows.map(pub);
  }

  async create(orgId: string, input: CreateHost) {
    const [h] = await db
      .insert(schema.hosts)
      .values({
        id: randomUUID(),
        orgId,
        name: input.name,
        host: input.host,
        port: input.port,
        sshUser: input.sshUser,
        authType: input.authType,
        secretEnc: encrypt(input.secret),
        createdAt: new Date(),
      })
      .returning();
    return pub(h);
  }

  async remove(orgId: string, id: string) {
    const h = await this.get(orgId, id);
    await db.delete(schema.hosts).where(eq(schema.hosts.id, h.id));
  }

  async test(orgId: string, id: string) {
    const h = await this.get(orgId, id);
    try {
      const r = await this.ssh(h, "uname -sr");
      return { ok: r.code === 0, os: r.stdout.trim() || undefined };
    } catch (e) {
      return { ok: false, code: e instanceof ApiError ? e.code : "SERVER_UNREACHABLE" };
    }
  }

  async metrics(orgId: string, id: string) {
    const h = await this.get(orgId, id);
    return this.withConn(h, async (conn) => {
      const proc = await this.exec(conn, "cat /proc/stat /proc/meminfo");
      if (proc.code !== 0) throw new ApiError(422, "VALIDATION_ERROR", "cannot read /proc metrics");
      const misc = await this.exec(conn, "uptime; uname -sr");
      return parseHostMetrics(proc.stdout, misc.stdout);
    });
  }

  async provision(orgId: string, id: string, opts: { reuse?: boolean; env?: string } = {}) {
    const h = await this.get(orgId, id);
    return this.withConn(h, async (conn) => {
      if ((await this.exec(conn, "command -v docker")).code !== 0) {
        let install = await this.exec(conn, "curl -fsSL https://get.docker.com | sh", 300_000);
        if (install.code !== 0)
          install = await this.exec(conn, "curl -fsSL https://get.docker.com | sudo -n sh", 300_000);
        if (install.code !== 0) throw new ApiError(422, "VALIDATION_ERROR", "docker required");
      }

      const sudo = (await this.exec(conn, "docker info")).code === 0 ? "" : "sudo -n ";
      const docker = `${sudo}docker`;

      const inspect = await this.exec(conn, `${docker} inspect -f {{.State.Running}} nagadb-pg`);
      const exists = inspect.code === 0;
      if (exists && !opts.reuse) throw new ApiError(409, "VALIDATION_ERROR", "already provisioned");

      const password = newPassword();
      if (exists) {
        if (inspect.stdout.trim() !== "true") await this.exec(conn, `${docker} start nagadb-pg`);
      } else {
        const run = await this.exec(
          conn,
          `${docker} run -d --name nagadb-pg -e POSTGRES_PASSWORD='${password}' -p 5432:5432 --restart unless-stopped postgres:16-alpine`,
          300_000,
        );
        if (run.code !== 0)
          throw new ApiError(422, "VALIDATION_ERROR", `docker run failed: ${run.stderr.trim().slice(0, 300)}`);
      }

      const deadline = Date.now() + 30_000;
      for (;;) {
        const ready = await this.exec(conn, `${docker} exec nagadb-pg pg_isready -U postgres`);
        if (ready.code === 0) break;
        if (Date.now() > deadline) throw new ApiError(422, "VALIDATION_ERROR", "postgres did not become ready");
        await new Promise((r) => setTimeout(r, 1000));
      }

      if (exists) {
        const alter = await this.exec(
          conn,
          `${docker} exec nagadb-pg psql -U postgres -c "ALTER ROLE postgres WITH PASSWORD '${password}'"`,
        );
        if (alter.code !== 0) throw new ApiError(422, "VALIDATION_ERROR", "failed to reset postgres password");
      }

      const [existing] = await db
        .select()
        .from(schema.servers)
        .where(
          and(
            eq(schema.servers.orgId, orgId),
            eq(schema.servers.host, h.host),
            eq(schema.servers.port, 5432),
            eq(schema.servers.adminUser, "postgres"),
          ),
        );

      let server: typeof schema.servers.$inferSelect;
      if (existing) {
        [server] = await db
          .update(schema.servers)
          .set({ adminPasswordEnc: encrypt(password), status: "ok", lastSeenAt: new Date(), updatedAt: new Date() })
          .where(eq(schema.servers.id, existing.id))
          .returning();
      } else {
        [server] = await db
          .insert(schema.servers)
          .values({
            id: randomUUID(),
            orgId,
            name: `${h.name} pg`,
            engine: "postgres",
            host: h.host,
            port: 5432,
            adminUser: "postgres",
            adminPasswordEnc: encrypt(password),
            ssl: "disable",
            provider: "ssh",
            status: "ok",
            lastSeenAt: new Date(),
            env: opts.env ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
      }

      return {
        server: {
          id: server.id,
          name: server.name,
          engine: server.engine,
          host: server.host,
          port: server.port,
          ssl: server.ssl,
          status: server.status,
          createdAt: server.createdAt,
        },
        reused: exists,
        credentials: { user: "postgres", password },
      };
    });
  }

  private connect(h: HostRow): Promise<Client> {
    return new Promise((resolve, reject) => {
      const conn = new Client();
      const secret = decrypt(h.secretEnc);
      conn
        .on("ready", () => resolve(conn))
        .on("error", (e: Error & { level?: string }) => {
          reject(
            e.level === "client-authentication"
              ? new ApiError(422, "AUTH_FAILED", "ssh authentication failed")
              : new ApiError(502, "SERVER_UNREACHABLE", "ssh connection failed"),
          );
        })
        .connect({
          host: h.host,
          port: h.port,
          username: h.sshUser,
          readyTimeout: 10_000,
          ...(h.authType === "key" ? { privateKey: secret } : { password: secret }),
        });
    });
  }

  private exec(conn: Client, cmd: string, timeoutMs = 60_000): Promise<ExecResult> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ApiError(422, "VALIDATION_ERROR", "remote command timed out")), timeoutMs);
      conn.exec(cmd, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          reject(new ApiError(422, "VALIDATION_ERROR", "ssh exec failed"));
          return;
        }
        let stdout = "";
        let stderr = "";
        stream
          .on("data", (d: Buffer) => (stdout += d.toString()))
          .stderr.on("data", (d: Buffer) => (stderr += d.toString()));
        stream.on("close", (code: number) => {
          clearTimeout(timer);
          resolve({ code: code ?? 0, stdout, stderr });
        });
      });
    });
  }

  private async withConn<T>(h: HostRow, fn: (conn: Client) => Promise<T>): Promise<T> {
    const conn = await this.connect(h);
    try {
      return await fn(conn);
    } finally {
      conn.end();
    }
  }

  private ssh(h: HostRow, cmd: string) {
    return this.withConn(h, (conn) => this.exec(conn, cmd));
  }
}

export function parseHostMetrics(procOut: string, miscOut: string) {
  let cpuTotal = 0;
  let cpuIdle = 0;
  let memTotalKb = 0;
  let memAvailKb = 0;

  const cpuLine = procOut.split("\n").find((l) => l.startsWith("cpu "));
  if (cpuLine) {
    const parts = cpuLine.trim().split(/\s+/).slice(1).map(Number);
    cpuTotal = parts.reduce((a, b) => a + (b || 0), 0);
    cpuIdle = (parts[3] ?? 0) + (parts[4] ?? 0); // idle + iowait
  }
  for (const line of procOut.split("\n")) {
    if (line.startsWith("MemTotal:")) memTotalKb = Number(line.split(/\s+/)[1]) || 0;
    if (line.startsWith("MemAvailable:")) memAvailKb = Number(line.split(/\s+/)[1]) || 0;
  }

  const loadMatch = miscOut.match(/load averages?:\s*([\d.]+)/);
  const load1 = loadMatch ? Number(loadMatch[1]) : 0;
  const os = miscOut.trim().split("\n").pop()?.trim() ?? "";

  return { cpuTotal, cpuIdle, memTotalKb, memAvailKb, load1, os };
}
