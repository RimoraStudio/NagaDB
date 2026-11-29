# NagaDB — SaaS Product Spec (Closed Source)

> Historical planning draft. It predates the current self-hosted multi-organization edition and may not reflect current plans, features, or positioning. See the repository README and LICENSE for current information.

Decision: **closed source, single codebase, SaaS-first.** No OSS edition. Orgs, RBAC, plans, and limits are native. `spec.md` remains the engine-level API spec — this file defines the product layer on top of it.

---

## 1. Model

- **Org** is the billing/isolation unit. Everything (servers, databases, users, api keys, import jobs, audit) is `org_id`-scoped.
- **Plan** determines limits. Enforcement happens at mutation time — reads are never blocked.
- **Two caller types** unchanged: dashboard users (session, role) and api clients (`ndb_` key, scopes). Both resolve to an org.

## 2. Pricing model

| | Free | Team | Business | Enterprise |
|---|---|---|---|---|
| Price | $0 | $49/mo | $199/mo | custom |
| Servers per org | 1 | 5 | 25 | unlimited |
| databases (databases) | 10 | 200 | 2,000 | unlimited |
| Seats (dashboard users) | 2 | 10 | 50 | unlimited |
| API clients | 1 | 10 | unlimited | unlimited |
| Import jobs / mo | 5 | 100 | unlimited | unlimited |
| Audit retention | 7d | 90d | 1y | unlimited |
| Concurrent imports | 1 | 2 | 5 | custom |
| Features | core provisioning | + imports, per-server scoping | + SSO (OIDC), audit export, webhooks | + SAML/SCIM, SLA, dedicated support, BYOC |

**Metering:** `servers` and `databases` are hard caps (create returns `402 PLAN_LIMIT`). Seats/clients same. Import jobs counted monthly, resets on billing cycle.

**Overage:** none in v1 — hard caps only. Soft-cap + overage billing is a later lever.

**Annual:** 2 months free (Team $490/yr, Business $1,990/yr).

**Stripe:** one product per plan, `stripe_customer_id` + `subscription_id` on org. Webhook keeps `orgs.plan` in sync. Trials: 14-day Business trial on signup, falls back to Free.

## 3. Schema additions

### `orgs`

| Column | Notes |
|---|---|
| `id`, `name`, `slug` | |
| `plan` | `free` / `team` / `business` / `enterprise` |
| `stripe_customer_id`, `stripe_subscription_id` | null on free |
| `trial_ends_at` | |
| `created_at` | |

### `plan_limits`

Static config table (or code constant — code is fine, plans rarely change shape):

```
{plan, maxServers, maxdatabases, maxSeats, maxApiClients, maxImportsPerMonth,
 auditRetentionDays, maxConcurrentImports, features: {...flags}}
```

### existing tables

All gain `org_id` FK → orgs: `servers`, `databases`, `api_clients`, `users`, `import_jobs`, `audit_logs`. database `key`/`name_key` uniqueness is per-org. API keys and sessions resolve org implicitly.

## 4. Org & billing endpoints

```
POST /v1/orgs                    signup — creates org (trial) + admin user
GET/PATCH /v1/org                current org detail + usage vs limits
GET /v1/org/usage                → {servers: {used, max}, databases: {...}, seats: {...}, imports: {...}}
POST /v1/org/members             invite (Business: also role per team)
GET /v1/org/plan                 current plan + available plans
POST /v1/billing/checkout        → Stripe checkout session URL
POST /v1/billing/portal          → Stripe portal URL
POST /v1/webhooks/stripe         subscription sync (no auth, signature-verified)
```

## 5. Roles (product)

- `owner` — billing + delete org + everything
- `admin` — everything except billing
- `member` — provision/manage databases on permitted servers
- `viewer` — read-only

Per-server/database permissions layer on top via scoped api keys + server assignments (v1.1).

## 6. New error codes

| Code | When |
|---|---|
| `PLAN_LIMIT` | org at cap for servers/databases/seats/clients/imports |
| `FEATURE_GATED` | plan lacks the feature (SSO, audit export…) |
| `TRIAL_EXPIRED` | trial ended, on Free-limited action beyond free caps |

## 7. Build order

1. Core engine from `spec.md` (unchanged — servers/databases/imports/audit)
2. Orgs + users + sessions + api keys
3. Plan limits middleware (count-check at create)
4. Stripe checkout/portal/webhook
5. Dashboard (web app)
6. SSO, audit export, webhooks (Business gates)

