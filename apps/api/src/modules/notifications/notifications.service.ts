import { Injectable } from "@nestjs/common";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { ApiError } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";

export interface NotifyInput {
  userId?: string | null; // null/undefined = org-wide
  kind: string;
  title: string;
  body?: string;
  link?: string;
}

@Injectable()
export class NotificationsService {
  /** Persist a notification and fire org webhooks. Never throws. */
  async notify(orgId: string, n: NotifyInput) {
    try {
      const row = {
        id: randomUUID(),
        orgId,
        userId: n.userId ?? null,
        kind: n.kind,
        title: n.title,
        body: n.body ?? null,
        link: n.link ?? null,
        readAt: null,
        createdAt: new Date(),
      };
      await db.insert(schema.notifications).values(row);
      void this.deliver(orgId, row).catch(() => {});
      return row;
    } catch {
      return undefined;
    }
  }

  private async deliver(orgId: string, n: { id: string; kind: string; title: string; body: string | null; link: string | null; createdAt: Date }) {
    const hooks = await db
      .select()
      .from(schema.webhooks)
      .where(and(eq(schema.webhooks.orgId, orgId), eq(schema.webhooks.enabled, true)));
    if (!hooks.length) return;
    const payload = JSON.stringify({
      id: n.id,
      event: n.kind,
      title: n.title,
      body: n.body,
      link: n.link,
      createdAt: n.createdAt,
    });
    await Promise.allSettled(
      hooks.map((h) => {
        const sig = createHmac("sha256", h.secret).update(payload).digest("hex");
        return fetch(h.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-nagadb-event": n.kind,
            "x-nagadb-signature": `sha256=${sig}`,
          },
          body: payload,
          signal: AbortSignal.timeout(5000),
        });
      }),
    );
  }

  async list(orgId: string, userId?: string) {
    const rows = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.orgId, orgId),
          userId ? or(eq(schema.notifications.userId, userId), isNull(schema.notifications.userId)) : isNull(schema.notifications.userId),
        ),
      )
      .orderBy(desc(schema.notifications.createdAt))
      .limit(50);
    return { notifications: rows, unread: rows.filter((r) => !r.readAt).length };
  }

  async markRead(orgId: string, userId: string | undefined, id: string) {
    await db
      .update(schema.notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(schema.notifications.id, id),
          eq(schema.notifications.orgId, orgId),
          userId ? or(eq(schema.notifications.userId, userId), isNull(schema.notifications.userId)) : isNull(schema.notifications.userId),
        ),
      );
  }

  async markAllRead(orgId: string, userId?: string) {
    await db
      .update(schema.notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(schema.notifications.orgId, orgId),
          isNull(schema.notifications.readAt),
          userId ? or(eq(schema.notifications.userId, userId), isNull(schema.notifications.userId)) : isNull(schema.notifications.userId),
        ),
      );
  }

  async listWebhooks(orgId: string) {
    const rows = await db.select().from(schema.webhooks).where(eq(schema.webhooks.orgId, orgId));
    return rows.map((w) => ({ id: w.id, url: w.url, enabled: w.enabled, createdAt: w.createdAt }));
  }

  async createWebhook(orgId: string, url: string) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new ApiError(422, "VALIDATION_ERROR", "invalid webhook URL");
    }
    if (!["http:", "https:"].includes(u.protocol))
      throw new ApiError(422, "VALIDATION_ERROR", "webhook URL must be http(s)");
    const secret = `whsec_${randomBytes(24).toString("base64url")}`;
    const [w] = await db
      .insert(schema.webhooks)
      .values({ id: randomUUID(), orgId, url: u.toString(), secret, enabled: true, createdAt: new Date() })
      .returning();
    return { id: w.id, url: w.url, secret, enabled: w.enabled, createdAt: w.createdAt };
  }

  async removeWebhook(orgId: string, id: string) {
    const [w] = await db
      .select()
      .from(schema.webhooks)
      .where(and(eq(schema.webhooks.id, id), eq(schema.webhooks.orgId, orgId)));
    if (!w) throw new ApiError(404, "VALIDATION_ERROR", "webhook not found");
    await db.delete(schema.webhooks).where(eq(schema.webhooks.id, id));
  }
}
