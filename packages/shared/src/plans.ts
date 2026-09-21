export const PLANS = ["free", "team", "business", "enterprise"] as const;
export type Plan = (typeof PLANS)[number];

/** USD per month; enterprise is custom-priced (-1) */
export const PLAN_PRICES: Record<Plan, number> = { free: 0, team: 49, business: 199, enterprise: -1 };

export interface PlanLimits {
  maxServers: number;
  maxDatabases: number;
  maxSeats: number;
  maxApiClients: number;
  maxImportsPerMonth: number;
  auditRetentionDays: number;
  maxConcurrentImports: number;
  features: {
    imports: boolean;
    perServerScoping: boolean;
    ssoOidc: boolean;
    ssoSaml: boolean;
    auditExport: boolean;
    webhooks: boolean;
  };
}

const INF = Number.MAX_SAFE_INTEGER;

export const PLAN_LIMITS: Record<Plan, PlanLimits> = {
  free: {
    maxServers: 1,
    maxDatabases: 10,
    maxSeats: 2,
    maxApiClients: 1,
    maxImportsPerMonth: 5,
    auditRetentionDays: 7,
    maxConcurrentImports: 1,
    features: {
      imports: true,
      perServerScoping: false,
      ssoOidc: false,
      ssoSaml: false,
      auditExport: false,
      webhooks: false,
    },
  },
  team: {
    maxServers: 5,
    maxDatabases: 200,
    maxSeats: 10,
    maxApiClients: 10,
    maxImportsPerMonth: 100,
    auditRetentionDays: 90,
    maxConcurrentImports: 2,
    features: {
      imports: true,
      perServerScoping: true,
      ssoOidc: false,
      ssoSaml: false,
      auditExport: false,
      webhooks: false,
    },
  },
  business: {
    maxServers: 25,
    maxDatabases: 2000,
    maxSeats: 50,
    maxApiClients: INF,
    maxImportsPerMonth: INF,
    auditRetentionDays: 365,
    maxConcurrentImports: 5,
    features: {
      imports: true,
      perServerScoping: true,
      ssoOidc: true,
      ssoSaml: false,
      auditExport: true,
      webhooks: true,
    },
  },
  enterprise: {
    maxServers: INF,
    maxDatabases: INF,
    maxSeats: INF,
    maxApiClients: INF,
    maxImportsPerMonth: INF,
    auditRetentionDays: INF,
    maxConcurrentImports: 20,
    features: {
      imports: true,
      perServerScoping: true,
      ssoOidc: true,
      ssoSaml: true,
      auditExport: true,
      webhooks: true,
    },
  },
};
