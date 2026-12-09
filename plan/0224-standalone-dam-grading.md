# 0224 - standalone-dam-grading

Type: refactor Branch: refactor/0224-standalone-dam-grading

## Goal

* Run DAM grading in a standalone `ercot-grade` CronJob at 20:15 UTC and
  move `ercot-forecast-preview` to 2:30 p.m. Central.

* Grade both saved forecasts for the same delivery day once its DAM results are
  ingested. Show the final grade on the map alongside final forecast prices.

## Context

* Both forecast jobs currently grade their own horizon after publishing.
  Tomorrow’s DAM ingest starts at 19:00 UTC during Central daylight time or
  20:00 UTC during Central standard time and runs every 15 minutes.

## Approach

### Commit 1 — Add the standalone grading command

* Update `compute/jobs/grade_forecast_day.py` to accept `--delivery-date
  tomorrow` (next Central calendar date) or `YYYY-MM-DD`. Have the scheduled run
  grade both horizons using the existing scoring code. Carry over Brief grade
  materialization and settled Brief warming.

* Resolve the delivery date once and check Postgres immediately. Require
  non-null DAM SPP and system lambda in every expected Central delivery hour
  (23, 24, or 25), plus the non-empty `dam_shadow` completion entry in
  `ingest_log` keyed by the delivery date's UTC-midnight ingestion window.
  Shadow price rows are sparse, so use the report completion entry for that feed.
  Add a comment near the scorer's hour selection explaining that input readiness
  covers the delivery day while the existing scorer uses the intersection of
  realized congestion and shadow-price hours. Keep the existing hour selection.

* Check inputs once at startup. If any are missing, log the delivery date and
  missing feeds or hours, and exit nonzero. Retry with the explicit delivery
  date once all inputs are available.

* Attempt and commit Final and Preview independently. If either horizon lacks
  a saved forecast or fails to grade, still attempt the other horizon, then
  exit nonzero and log the failed horizon. On an explicit-date retry, preserve
  completed Scoreboard grades and repair missing outputs, including Brief
  grades for either horizon and the settled Final Brief snapshot.

### Commit 2 — Move scheduled grading out of forecast jobs

* Add the `ercot-grade` CronJob at 20:15 UTC with a 60-minute Job deadline. Wire it into
  `ops/deploy/model_cronjobs.sh` and remove the grading call and `--no-grade`
  from `compute/jobs/daily_forecast.py`.

### Commit 3 — Move the preview to 2:30 p.m. Central

* Set the preview CronJob to 2:30 p.m. in `America/Chicago` and update
  `ops/monitoring/pipeline_watchdog.py` to expect the same Central start time
  year-round. Preserve historical preview backfill cutoffs across the schedule
  change.

* Keep the 15-minute stagger to reduce overlap on typical days. A delayed DAM
  ingest can keep grading active past 2:30 p.m., and Preview keeps its existing
  DAM readiness gate.

### Commit 4 — Monitor grading in the pipeline watchdog

* In `ops/deploy/jobs/pipeline_watchdog.yml`, schedule the two daily checks at
  18:00 and 21:30 UTC. The later check runs after the grading deadline in both
  Central standard and daylight time. In `ops/monitoring/pipeline_watchdog.py`,
  check completion of the 2:15 p.m. Central `ercot-grade` Job with the same
  60-minute runtime allowance.

* Derive the delivery date from the scheduled run's Central date plus one day.
  Query `scoreboard_daily` for the configured `run_id` and that delivery date.
  Require the map scorecard's three sources for each horizon, Final (`1`) and
  Preview (`2`): `scoreboard_model_served_nodal`,
  `scoreboard_persistence_prior_day_nodal`, and
  `scoreboard_oracle_settled_mu_nodal`. Alert with the date, horizon, and missing
  sources even if Kubernetes marked the Job complete. Once a rerun fills the
  missing rows, keep the original Job failure as a warning.

## Scope control

* Keep scoring formulas, forecast publication behavior, and the existing
  final-only map scorecard. Track the Scoreboard toggle separately in 0225.

## Acceptance

* [ ] Forecast jobs publish independently of grading. The two afternoon jobs
      start at 2:15 and 2:30 p.m. Central year-round.

* [ ] Verify both date forms and that missing DAM inputs cause an immediate
      nonzero exit after one check, with the missing inputs in the log.

* [ ] Verify a missing Preview still allows Final to commit. Verify an
      explicit-date retry fills the missing horizon and repairs Brief outputs
      while preserving completed Scoreboard grades.

* [ ] Verify the map still displays only the final grade for the selected day.

* [ ] Verify the watchdog passes when all three sources exist for both horizons,
      alerts on a missing source even with a completed Job, and clears the
      alert after repair.

* [ ] Verify the 21:30 UTC watchdog check falls after the grading deadline
      in both Central standard and daylight time.
