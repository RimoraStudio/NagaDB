import { SetMetadata } from "@nestjs/common";
import type { ScopeName } from "@nagadb/shared";

export const REQUIRED_SCOPE = "required_scope";
export const RequireScope = (scope: ScopeName) => SetMetadata(REQUIRED_SCOPE, scope);
