# 0007. Database migration ownership

- Status: Accepted
- Date: 2026-12-08

## Context

The API, and later the watcher, share one Postgres database. Migrations run at service startup
race when several replicas start, give the long-running service DDL rights it does not need,
and make "healthy" ambiguous while a migration is half applied. Self-hosters must get a
working schema from `docker compose up` with no manual step.

## Decision

- **Tool:** `sqlx` migrations, embedded with `sqlx::migrate!()`. Files live in
  `crates/api/migrations/` as `<UTC timestamp>_<snake_case_name>.sql`. One owner for the whole
  schema; other services do not ship migrations.
- **Forward-only.** No down migrations. A bad migration is fixed by a new one. Applied files
  are immutable: sqlx stores their checksums and refuses to run if one changed.
- **Expand, then contract.** A migration must work with the API version currently deployed and
  the one about to be. Dropping or renaming a column takes two releases.
- **One-shot runner.** Compose has a `migrate` service: the API image running
  `vigil-api migrate`, which applies pending migrations under sqlx's Postgres advisory lock and
  exits. `api` depends on it with `condition: service_completed_successfully`; `migrate`
  depends on `postgres` with `condition: service_healthy`.
- **API never migrates.** At startup it compares the latest applied version with the latest
  embedded one and exits with an error if they differ.
- **Roles.** `migrate` connects as the schema owner. `api` connects as a role with
  `SELECT, INSERT, UPDATE, DELETE` on application tables only, no DDL.
- **Offline query data.** `.sqlx/` is committed. Builds and CI set `SQLX_OFFLINE=true`; CI
  runs `cargo sqlx prepare --workspace --check` against a migrated database so stale query
  metadata fails the build.
- **Types.** Amounts `NUMERIC(78,0)` (fits `U256`), addresses `BYTEA` with a 20-byte length
  check, hashes `BYTEA`, timestamps `TIMESTAMPTZ`. Every table has a primary key. No table
  holds user addresses or anything per user ([0015](0015-blind-backend.md)); a migration that
  adds such a column needs a new ADR.

## Consequences

- `docker compose up` brings the schema up before the API starts, with no manual step, and a
  failed migration leaves the API stopped rather than half working.
- Integration tests run the same migrator against a fresh container per test database.
- Rollbacks are deployments of the previous API image, valid because of expand-then-contract.

## Alternatives considered

- **Migrate on API startup:** races between replicas and grants DDL to the serving process.
- **refinery, diesel or Atlas:** a second tool beside sqlx, or a second query layer.
- **Down migrations:** rarely tested, often lossy, and give false confidence.
