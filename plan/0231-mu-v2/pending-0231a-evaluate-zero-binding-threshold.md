# pending-0231a - Evaluate a zero binding threshold

Type: feat
Branch: feat/0231a-evaluate-zero-binding-threshold

## Goal

* Evaluate a zero binding threshold as `mu-all-v2` with weekly shift factors
  held fixed. Verify that a one-day local replay can save v2 alongside v1
  and measure how long the replay takes.

## Context

* In a local 10% random sample of 95,497 published DAM shadow prices, 32.15%
  were at or below $1/MWh and accounted for 0.35% of absolute shadow-price
  magnitude. v1 uses a strict threshold above $1/MWh.
* [Plan 0229](../0229-matrix-constraint-detail.md) saves and shows both model
  outputs in Matrix. It can ship before this work.

## Approach

### Commit 1 — Make the model settings explicit

* Add finite, nonnegative `--bind-deadband` and `--mu-floor` options to
  `daily_forecast` and `backfill_forecasts`. Keep both defaults at $1/MWh
  for `mu-all-v1`; set both to zero for `mu-all-v2`. Use the deadband in
  training labels and binding-history features, and the floor in the
  conditional shadow-price fit. Pass the settings through the evaluation
  path and log the effective values with the run ID and horizon. Confirm
  the defaults reproduce v1.

### Commit 2 — Time a one-day replay and check that v1 stays intact

* Add a way for the existing backfill command to save a candidate without
  changing `forecast_current['ercot']`. For the local check, save v1 and
  v2 artifacts and nodal forecasts under distinct run IDs. Save the
  replay’s classifier probability (`p_bind`)
  and conditional price prediction (`mu_gbm`) alongside their weighted
  product, forecast μ, with the same UTC hours and constraint keys.

* **Dev-local timing.** Run a full one-day replay in Docker Compose with
  `--start 2026-08-12 --end 2026-08-12 --run-id mu-all-v1 --horizon 1
  --no-skip-existing --stop-on-error`. Omit `--to-db` for this run. Use
  the original settings and historical cutoff where available. Replay
  both forecast models and nodal projection. If the legacy UTC-day
  file or missing inputs prevent a match, record the result and pick a
  saved local Central Time day. Log per-day elapsed time and estimate
  serial backfill from the full replay, comparison, and file update.
  Report the timing and the assumed day and horizon count.

* **Dev-local no-overwrite check.** In local Docker Compose, snapshot v1
  artifact and nodal checksums and row counts for the chosen day and its
  saved horizons. Record the active run and its promotion timestamp.
  Save the one-day v2 replay with promotion disabled. Confirm that v2
  rows exist, all recorded v1 values still match, and v1 stays active.
  Rerun the same date and horizon and confirm row counts stay stable.
  Stop on failure and investigate the local changes before retrying.

### Commit 3 — Compare the model runs

* Replay v1 and v2 over the same dates, horizons, original forecast
  inputs, and shift factors. Log date, hour, constraint, and node coverage.
  Resolve the same historical weekly serving map for each paired date and
  horizon so the comparison isolates the threshold and floor changes.
  Count published nonzero DAM constraint-hours below $1, exactly $1, and
  above $1, and total absolute shadow-price magnitude for each group.

* Compare total absolute nodal congestion and mean absolute error against
  settled DAM over the same node-hours. Compare probability calibration
  against the same nonzero DAM labels. Check that probabilities are finite
  and in [0, 1] wherever available and that conditional μ is finite and
  nonnegative wherever present. Check that the two outputs reproduce the
  weighted forecast μ within storage precision. Inspect the largest shifts
  in constraint μ and nodal congestion with corresponding settled values.
  Resolve unexplained changes before accepting the threshold.

## Scope control

* Finish with the threshold decision and the local replay results. Then use
  [0231b](pending-0231b-evaluate-daily-shift-factors.md) to choose the
  shift-factor cadence and [0231d](pending-0231d-v2-backfill-and-rollout.md)
  to decide whether to backfill and promote a candidate in production.

## Acceptance

* [ ] Confirm v1 defaults replay the existing forecast. Record the
      local one-day timing, comparison result, and estimated backfill duration.
* [ ] Complete the dev-local no-overwrite and retry checks with v1 still
      active. Verify the Matrix shows both model outputs for v1 and v2 in
      local testing, with final preferred over preview within the selected run.
* [ ] Produce the matched v1/v2 evaluation, review the largest changes, and
      record whether to proceed with the zero threshold.
