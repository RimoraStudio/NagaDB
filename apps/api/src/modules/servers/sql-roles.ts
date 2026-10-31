import { ApiError } from "@nagadb/shared";

export interface SqlRoleCredential {
  name: string;
  password: string;
}

export function managedSqlRole(
  owner: SqlRoleCredential,
  users: SqlRoleCredential[],
  requestedRole?: string,
): SqlRoleCredential {
  if (!requestedRole || requestedRole === owner.name) return owner;
  const user = users.find((candidate) => candidate.name === requestedRole);
  if (!user) throw new ApiError(403, "FORBIDDEN", "role is not available for this managed database");
  return user;
}

export function unmanagedSqlRole(admin: SqlRoleCredential, requestedRole?: string): SqlRoleCredential {
  if (requestedRole && requestedRole !== admin.name)
    throw new ApiError(403, "FORBIDDEN", "only the configured server role is available for unmanaged databases");
  return admin;
}
