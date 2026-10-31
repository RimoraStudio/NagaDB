
export const ERROR_CODES = [
  "UNAUTHORIZED",
  "FORBIDDEN",
  "VALIDATION_ERROR",
  "SERVER_UNREACHABLE",
  "SSL_UNSUPPORTED",
  "SSL_ERROR",
  "AUTH_FAILED",
  "INSUFFICIENT_PRIVILEGE",
  "SERVER_IN_USE",
  "NO_SERVER_CONFIGURED",
  "DATABASE_EXISTS",
  "DATABASE_NOT_FOUND",
  "DATABASE_BUSY",
  "DATABASE_HAS_BRANCHES",
  "DB_EXISTS",
  "ROLE_EXISTS",
  "TARGET_NOT_EMPTY",
  "IMPORT_IN_PROGRESS",
  "PLAN_LIMIT",
  "FEATURE_GATED",
  "TRIAL_EXPIRED",
  "REGISTRATION_CLOSED",
  "INVITE_REQUIRED",
  "INVALID_INVITE",
  "ACCOUNT_DISABLED",
  "LAST_ADMIN",
  "MAINTENANCE",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}
