import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNotNull } from "drizzle-orm";
import { BakongKHQR, IndividualInfo, MerchantInfo, khqrData } from "bakong-khqr";
import { ApiError, PLAN_PRICES, type Plan } from "@nagadb/shared";
import { db, schema } from "../../registry/db.js";
import { config } from "../../config.js";
import { AuditService } from "../audit/audit.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";

export const CHECKOUT_TTL_MS = 30 * 60_000;
const POLL_MS = 60_000;
const MAX_VERIFY_PER_TICK = 5; // Bakong check API is rate-limited (~100/day)
const VERIFY_URL = "https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5";

type Payment = typeof schema.payments.$inferSelect;

export function paymentStatus(p: Payment): string {
  if (p.status === "pending" && p.expiresAt && p.expiresAt.getTime() < Date.now()) return "expired";
  return p.status;
}

/** Mark paid, activate the org's plan, notify. Idempotent — callers check status first. */
export async function activatePayment(
  payment: Payment,
  notifications: NotificationsService,
  audit: AuditService,
  actor: string,
) {
  const now = new Date();
  const periodEndsAt = payment.periodEndsAt.getTime() > now.getTime() ? payment.periodEndsAt : new Date(now.getTime() + 30 * 86400_000);
  await db.update(schema.payments).set({ status: "paid", periodEndsAt }).where(eq(schema.payments.id, payment.id));
  if (payment.plan)
    await db.update(schema.orgs).set({ plan: payment.plan, trialEndsAt: null }).where(eq(schema.orgs.id, payment.orgId));
  await notifications.notify(payment.orgId, {
    kind: "payment",
    title: `Plan upgraded to ${payment.plan ?? "paid"}`,
    link: "/billing",
  });
  return periodEndsAt;
}

async function verifyMd5(md5: string): Promise<boolean> {
  const res = await fetch(VERIFY_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.bakongToken}` },
    body: JSON.stringify({ md5 }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return false;
  const body = (await res.json().catch(() => ({}))) as { responseCode?: number; data?: { acknowledgedDateMs?: number } };
  return body.responseCode === 0 && body.data?.acknowledgedDateMs != null;
}

@Injectable()
export class BillingService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(
    private audit: AuditService,
    private notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (!config.bakongToken) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private generateKhqr(amountUsd: number, billNumber: string, expiresAt: number) {
    if (!config.bakongAccountId) throw new ApiError(503, "VALIDATION_ERROR", "KHQR not configured");
    const optional = {
      currency: khqrData.currency.usd,
      amount: amountUsd,
      billNumber,
      storeLabel: config.bakongMerchantName,
      expirationTimestamp: expiresAt,
    };
    const khqr = new BakongKHQR();
    const res =
      config.bakongAccountType === "merchant"
        ? khqr.generateMerchant(new MerchantInfo(config.bakongAccountId, config.bakongMerchantName, "Phnom Penh", config.bakongAccountId, "", optional))
        : khqr.generateIndividual(new IndividualInfo(config.bakongAccountId, config.bakongMerchantName, "Phnom Penh", optional));
    if (res.status.code !== 0 || !res.data)
      throw new ApiError(502, "VALIDATION_ERROR", res.status.message ?? "KHQR generation failed");
    return res.data;
  }

  async createCheckout(orgId: string, plan: Exclude<Plan, "free">, actor: string) {
    const price = PLAN_PRICES[plan];
    if (!(price > 0)) throw new ApiError(422, "VALIDATION_ERROR", "plan has no fixed price");
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    if (org.plan === plan) throw new ApiError(409, "VALIDATION_ERROR", `org is already on ${plan}`);

    const id = randomUUID();
    const billNumber = id.slice(0, 8);
    const expiresAt = Date.now() + CHECKOUT_TTL_MS;
    const { qr, md5 } = this.generateKhqr(price, billNumber, expiresAt);
    const now = new Date();
    const payment: Payment = {
      id,
      orgId,
      amount: price * 100,
      currency: "USD",
      method: "khqr",
      periodEndsAt: new Date(now.getTime() + 30 * 86400_000),
      status: "pending",
      plan,
      qrMd5: md5,
      expiresAt: new Date(expiresAt),
      note: `khqr checkout ${plan}`,
      createdBy: actor,
      createdAt: now,
    };
    await db.insert(schema.payments).values(payment);
    await this.audit.log(orgId, "billing.checkout.create", `payment:${id}`, { plan, amount: payment.amount }, actor);
    return { paymentId: id, qr, billNumber, expiresAt: new Date(expiresAt), amount: payment.amount };
  }

  async getCheckout(orgId: string, id: string) {
    const [p] = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.id, id), eq(schema.payments.orgId, orgId)));
    if (!p) throw new ApiError(404, "VALIDATION_ERROR", "payment not found");
    return { status: paymentStatus(p), paidUntil: p.status === "paid" ? p.periodEndsAt : null, expiresAt: p.expiresAt, plan: p.plan };
  }

  async checkCheckout(orgId: string, id: string, actor: string) {
    const [p] = await db
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.id, id), eq(schema.payments.orgId, orgId)));
    if (!p) throw new ApiError(404, "VALIDATION_ERROR", "payment not found");
    const status = paymentStatus(p);
    if (status !== "pending" || !p.qrMd5) return { status, paidUntil: p.status === "paid" ? p.periodEndsAt : null };
    if (!config.bakongToken) throw new ApiError(400, "VALIDATION_ERROR", "auto-verification not configured");
    if (await verifyMd5(p.qrMd5)) {
      const periodEndsAt = await activatePayment(p, this.notifications, this.audit, actor);
      await this.audit.log(p.orgId, "billing.checkout.paid", `payment:${p.id}`, { plan: p.plan }, actor);
      return { status: "paid", paidUntil: periodEndsAt };
    }
    return { status: "pending", paidUntil: null };
  }

  /** Self-service downgrade (or lateral switch to a free/cheaper plan). Upgrades go through checkout. */
  async changePlan(orgId: string, plan: Plan, actor: string) {
    const [org] = await db.select().from(schema.orgs).where(eq(schema.orgs.id, orgId));
    if (!org) throw new ApiError(404, "VALIDATION_ERROR", "org not found");
    const next = PLAN_PRICES[plan];
    const cur = PLAN_PRICES[org.plan as Plan] ?? 0;
    if (org.plan === plan) throw new ApiError(409, "VALIDATION_ERROR", `org is already on ${plan}`);
    if (next < 0) throw new ApiError(422, "VALIDATION_ERROR", "enterprise is custom-priced — contact support");
    if (next > cur) throw new ApiError(402, "PLAN_LIMIT", "upgrades require checkout");
    await db.update(schema.orgs).set({ plan, trialEndsAt: null }).where(eq(schema.orgs.id, orgId));
    await this.audit.log(orgId, "billing.plan.change", `org:${orgId}`, { from: org.plan, to: plan }, actor);
    await this.notifications.notify(orgId, { kind: "payment", title: `Plan changed to ${plan}`, link: "/billing" });
    return { ok: true, plan };
  }

  /** Latest non-expired pending checkout for the billing page notice. */
  async pendingCheckout(orgId: string) {
    const [p] = await db
      .select()
      .from(schema.payments)
      .where(
        and(
          eq(schema.payments.orgId, orgId),
          eq(schema.payments.status, "pending"),
          gt(schema.payments.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(schema.payments.createdAt))
      .limit(1);
    if (!p) return null;
    return { paymentId: p.id, plan: p.plan, amount: p.amount, expiresAt: p.expiresAt };
  }

  private async poll() {
    if (this.polling || !config.bakongToken) return;
    this.polling = true;
    try {
      const pending = await db
        .select()
        .from(schema.payments)
        .where(
          and(
            eq(schema.payments.status, "pending"),
            isNotNull(schema.payments.qrMd5),
            gt(schema.payments.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(schema.payments.createdAt))
        .limit(MAX_VERIFY_PER_TICK + 1);
      if (pending.length > MAX_VERIFY_PER_TICK) return; // respect quota; next tick retries
      for (const p of pending) {
        if (!p.qrMd5) continue;
        const paid = await verifyMd5(p.qrMd5).catch(() => false);
        if (paid) {
          await activatePayment(p, this.notifications, this.audit, "system");
          await this.audit.log(p.orgId, "billing.checkout.paid", `payment:${p.id}`, { plan: p.plan, via: "poller" }, "system");
        }
      }
    } catch {
      // never throw from the scheduler
    } finally {
      this.polling = false;
    }
  }
}
