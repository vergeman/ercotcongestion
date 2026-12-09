# 0225 - remove-sced-lambda-ingest

Type: chore Branch: chore/0225-remove-sced-lambda-ingest

## Goal

* Stop ingesting real-time SCED system lambda from ERCOT report NP6-322-CD and
  prepare a migration to remove its stored data later.

## Context

* The loader fails because the API now publishes capped and uncapped lambda
  fields. Production last stored a SCED row on August 27, 2026.

* Repository references to `sced_system_lambda` are limited to ingestion and
  migrations. The map and forecast grader use `dam_system_lambda`.

## Approach

### Commit 1 — Retire SCED lambda ingestion

* Remove the `sced_lambda` endpoint from `ercot_ingest/backfill.py` so scheduled
  and historical ingest skip it. Remove the standalone fetch and loader from
  `ercot_ingest/ErcotClient.py` and `ercot_ingest/loaders.py`. Update the ingest
  README and backfill manifest comments.

### Commit 2 — Verify usage and prepare the drop migration

* Confirm there are no application readers, production views, functions,
  scheduled queries, or known external consumers. Review database query history
  if available.

* Add `db/migrations/54_drop_sced_system_lambda.sql` to drop
  `sced_system_lambda` with `RESTRICT`. Defer execution on existing databases to
  a separate deployment step.

### Usage check

* On 2026-12-09 UTC, repository and read-only production checks found no
  application readers, database views or functions, scheduled queries, or known
  external consumers. Only the `ercot` role had a direct SELECT grant.
  PostgreSQL recorded 14 parent-table sequential scans. Query history was
  unavailable because `pg_stat_statements` is absent, so those scans could not
  be attributed.

### Deferred deployment

* Once the ingest change is deployed and old writers have stopped, apply the
  migration separately. Verify the table is absent and the next scheduled DAM
  grade succeeds.

## Scope control

* Limit removal to NP6-322-CD ingestion and `sced_system_lambda` storage. Keep
  the historical migrations available for database bootstrap.

## Acceptance

* [x] Smoke tests confirm scheduled and backfill ingest skip NP6-322-CD and
      still ingest DAM lambda.

* [x] Record the usage check and add the forward migration. Leave it unapplied
      on existing databases during this work.
