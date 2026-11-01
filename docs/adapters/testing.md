# Database adapter integration gate

The engine integration suites exercise real servers. They are opt-in so the normal unit-test run does not require Docker or database services. Each suite uses a uniquely named database/key prefix and cleans up only its own resources; the Redis test never runs `FLUSHDB` or `FLUSHALL`.

## Start local services

From the repository root:

```sh
docker compose --profile integration up -d --wait postgres-integration redis mysql mariadb mongodb
```

The local services use development-only credentials and must not be exposed to an untrusted network. For MongoDB-only development, start it with `docker compose --profile dev up -d mongodb`; connect at `mongodb://root:mongo-dev@localhost:27017/?authSource=admin`. Its data persists in the `mongodb-data` Docker volume.

## Run the gate

Set the following connection variables in the shell running the tests:

```text
TEST_POSTGRES_URL=postgres://postgres:postgres@localhost:55433/postgres
TEST_MYSQL_URL=mysql://root:mysql-dev@localhost:3306/mysql
TEST_MARIADB_URL=mysql://root:mariadb-dev@localhost:3307/mysql
TEST_MONGODB_URI=mongodb://root:mongo-dev@localhost:27017/?authSource=admin
TEST_REDIS_URL=redis://default:redis-dev@localhost:6379/0
```

Then run:

```sh
pnpm --filter @nagadb/api test
```

Each adapter suite skips when its own variable is absent. Set `REQUIRE_ADAPTER_INTEGRATION=1` for the release gate; this makes a missing URL fail immediately rather than silently skip an engine. PostgreSQL, MySQL, MariaDB, MongoDB, and Redis all receive independent adapter coverage; MariaDB intentionally uses the shared MySQL engine implementation against a real MariaDB server.

On PowerShell, the complete setup and gate can be run as:

```powershell
$env:TEST_POSTGRES_URL = 'postgres://postgres:postgres@localhost:55433/postgres'
$env:TEST_MYSQL_URL = 'mysql://root:mysql-dev@localhost:3306/mysql'
$env:TEST_MARIADB_URL = 'mysql://root:mariadb-dev@localhost:3307/mysql'
$env:TEST_MONGODB_URI = 'mongodb://root:mongo-dev@localhost:27017/?authSource=admin'
$env:TEST_REDIS_URL = 'redis://default:redis-dev@localhost:6379/0'
$env:REQUIRE_ADAPTER_INTEGRATION = '1'
pnpm --filter @nagadb/api test
```

## What the integration coverage checks

- **PostgreSQL:** role/database provisioning, owner access, existing and future object privileges, and filtering internal databases.
- **MySQL and MariaDB:** connection, database provisioning/inventory, table creation, empty-database detection, and row insertion/readback.
- **MongoDB:** connection, database materialization, database-scoped user authentication/role changes, full logical branch copy of documents and ordinary indexes, duplicate-target safety, collection inventory, and Extended JSON document insert/read/replace/delete.
- **Redis:** connection, cursor scan, string create/update/read, TTL retention during update/rename, and collision protection for create/rename.

These suites are a minimum regression gate, not proof of flawless behavior. Extend the relevant adapter suite whenever an engine-specific bug is fixed or a supported workflow is added. Run the full gate against the same major server versions supported in production before release.

## Cleanup

```sh
docker compose --profile integration down
```
