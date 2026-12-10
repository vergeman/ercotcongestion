# pending-0231c - Serve daily shift factors

Type: feat
Branch: feat/0231c-serve-daily-shift-factors
Depends on: [0231b cadence decision](pending-0231b-evaluate-daily-shift-factors.md) and [0219 served-SF grading](../0219-scoreboard-served-sf-consistency.md)
Status: Conditional on the daily SF sample supporting a cadence change

## Goal

* Give preview and final forecasts the same saved daily SF fit for each Central Time delivery day. Grade each forecast using that exact fit.
* Validate the daily fit, publication path, and operational readiness on a representative shadow range before [0231d](pending-0231d-v2-backfill-and-rollout.md).

## Context

* Assume plan 0219 is complete: live and historical daily grading no longer fits its own SF and instead uses the exact `forecast_sf_artifact` stored with each forecast. Comparisons are therefore internally consistent, but the served model SF still comes from the weekly `map-v1` refresh.
* The existing weekly `map-v1` job also maintains Explorer geography and full map evaluation. This migration changes forecast-serving SF cadence only; it does not make that heavier Explorer pipeline daily or change the μ model's weekly geography-derived input features.

## Approach

### Commit 1 — Add a canonical daily forecast-SF artifact

* Work in: a new daily-SF service under `compute/sf_map/`, `compute/sf_map/storage/`, shared settings, and focused SF/storage tests.
* Entry point / primary change: implement `load_or_fit_daily_sf(conn, delivery_date, run_id)` using the existing `implied_shift_factors()` math, `WINDOW_DAYS=240`, `LAMBDA=1.0`, and `MIN_HOURS=25` over the strict causal interval `[D-240d, D)`.
* Define `D` and its one-day score interval by America/Chicago delivery-day boundaries, including 23- and 25-hour DST days. Store the exact UTC instants in `sf_window_meta`; do not infer a delivery day by adding a fixed 24 hours.
* Give forecast-serving maps a dedicated identity such as `forecast-sf-daily-v1`, configured separately from the Explorer's weekly `MAP_RUN_ID`. Reuse `sf_window_meta` and `sf_window_artifact` so existing provenance and fit-metadata lookups remain valid; do not invent provenance that lacks a corresponding metadata row.
* Key exactly one canonical matrix to each `(daily_map_run_id, D)`. The first eligible consumer may calculate it, but persistence must be immutable: an existing artifact is reused, and a conflicting recomputation/hash is a hard error rather than a silent overwrite.
* Record window boundaries, row/key counts, clipped coefficients, in-sample fit R², and creation duration. Keep post-delivery OOS diagnostics nullable until realized data exists, and do not label adjacent highly overlapping daily windows with the existing weekly stability statistic unless that statistic is explicitly redefined.
* Apply the same finite-value, non-empty, minimum-history, and predicted-μ-mass coverage guards used by forecast serving. Emit admitted, dropped, and newly admitted constraint counts so a cadence change is operationally observable.
* Make creation race-safe with an insert-or-verify path. Ensure a failed forecast publication cannot leave a promoted forecast pointer referencing an absent daily-map artifact.
* Test strict no-lookahead boundaries, 25-hour admission, CT DST windows, deterministic round trips, load-after-create behavior, conflicting-write rejection, and two consumers resolving the same matrix/hash.

### Commit 2 — Serve both forecast horizons through the daily artifact

* Work in: `compute/jobs/daily_forecast.py`, `compute/forecast_store.py`, forecast job configuration/manifests, and focused forecast/publication tests.
* Replace “latest causal weekly map” resolution with an exact delivery-day lookup of `forecast-sf-daily-v1`. If the canonical daily artifact is absent, fit it in memory from data strictly before `D` and persist it with the forecast in a transaction-safe publication path.
* Have the first H2 run for `D` create the canonical daily SF after the existing `D-1` DAM-publication freshness gate. Require H1 to load the same canonical artifact; database corrections between horizons must not change the SF and confound the H2-versus-H1 comparison.
* Continue persisting an exact SF copy in each horizon's `forecast_sf_artifact`, with provenance pointing to the canonical daily `sf_window_meta`/`sf_window_artifact`. Assert that H1 and H2 artifact SF hashes match for the same run/date even though their μ fits and `E_mu` may differ.
* Preserve the existing projection order: align forecast `E_mu` to the admitted daily SF keys, calculate nodal congestion, validate coverage, write forecast rows/artifacts, and move `forecast_current` only after all required data exists.
* Introduce an explicit rollout setting for weekly versus daily forecast SF, default it to weekly during shadow validation, and fail closed on a requested daily fit. Do not silently fall back to the weekly map when the daily artifact is missing or invalid.
* Publish the daily-cadence product under a new forecast/model run ID. Never rewrite historical `mu-all-v1` forecasts or reuse a run ID across the weekly/daily methodology boundary.
* Keep `grade_forecast_day()` unchanged: by plan 0219 it automatically gives model, Oracle, persistence, climatology, and null the daily served matrix once the forecast artifact changes.
* Add tests for H2 create/H1 reuse, identical per-horizon SF hashes, different horizon `E_mu`, missing/invalid-map failure, transaction rollback, no weekly fallback, provenance metadata resolution, and pointer-last promotion.

### Commit 3 — Run and validate daily shift-factor fits on a sample

* Work in: a new `compute/jobs/backfill_daily_sf.py`, evaluation/reporting helpers, job documentation, and focused backfill tests.
* Add a resumable map-only command with explicit run ID, inclusive CT date range, dry-run/write modes, per-day commits, skip/verify behavior for existing artifacts, `--stop-on-error`, and a final inventory of created, reused, ineligible, and failed days.
* Evaluate weekly and daily SF on the same delivery days, realized μ/congestion, nodes, and metric formulas. Report fit/OOS R², represented absolute μ mass, node coverage, newly admitted keys, time-to-admission after the 25-hour threshold, and score deltas by footprint size rather than relying on aggregate R² alone.
* Run a representative recent shadow period first. Require the daily candidate to improve admission latency and coverage without a material holdout or Scoreboard regression; record the thresholds and resulting report before enabling the live switch.
* Use this command to save daily SF matrices and validate the estimator. The forecast and Scoreboard replay are in [0231d](pending-0231d-v2-backfill-and-rollout.md).
* Measure map-only throughput on the representative validation range before sizing a longer run. Expect hours for map-only history at serial throughput.
* Test dry-run non-mutation, interrupted/rerun convergence, artifact verification, and per-day rollback.

## Acceptance

* [ ] Exactly one immutable causal SF matrix is stored for each daily-cadence run/delivery date using `[D-240d, D)` and the existing 25-hour eligibility rule, with correct CT DST boundaries.
* [ ] A constraint becomes eligible on the first delivery day after its pre-`D` history reaches the threshold; admission no longer waits for the next weekly refresh.
* [ ] H2 creates or resolves the daily matrix and H1 reuses the same canonical artifact; their stored SF matrices/hashes match for a run/date while their μ forecasts remain horizon-specific.
* [ ] Daily forecast publication fails closed when the exact daily map cannot be fit, loaded, validated, or persisted. It never silently substitutes the weekly map, and `forecast_current` moves last.
* [ ] Every daily forecast artifact has resolvable `sf_window_meta`/`sf_window_artifact` provenance, and all plan-0219 Scoreboard sources use that exact served matrix without another fit.
* [ ] The daily product uses new map and forecast/model run identities; legacy weekly forecasts, artifacts, grades, and pointers remain auditable and are not rewritten in place.
* [ ] The map-only backfill is resumable and produces a paired daily-versus-weekly validation report. Promotion thresholds cover admission latency, μ-mass/node coverage, OOS fit, footprint-sensitive cases, and Scoreboard deltas.
* [ ] Focused SF, storage, forecast, grading, and provenance tests pass.
