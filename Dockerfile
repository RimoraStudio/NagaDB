# ---------- build ----------
FROM node:24-slim AS build
WORKDIR /repo
RUN corepack enable pnpm

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY apps/web ./apps/web

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @nagadb/shared build && pnpm --filter @nagadb/api build && pnpm --filter @nagadb/web build
RUN pnpm --filter @nagadb/api deploy --prod --legacy /out

# ---------- runtime ----------
FROM node:24-slim
ARG NAGADB_VERSION=1.16.1
# pg_dump must be >= the managed server major (PGDG carries the latest client)
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /tmp/pgdg.asc \
 && echo "deb [signed-by=/tmp/pgdg.asc] http://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo $VERSION_CODENAME)-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-18 \
 && rm -rf /var/lib/apt/lists/* /tmp/pgdg.asc
WORKDIR /app
ENV NODE_ENV=production SQLITE_PATH=/data/nagadb.db NAGADB_VERSION=${NAGADB_VERSION}
COPY --from=build /out .
COPY --from=build /repo/apps/web/dist ./public
COPY CHANGELOG.md ./CHANGELOG.md
RUN mkdir -p /data
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://localhost:4100/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
