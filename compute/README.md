# Compute

## Directory guide

| Area           | Use it for                                                                | Main entry points                                                                                 |
|----------------|---------------------------------------------------------------------------|---------------------------------------------------------------------------------------------------|
| `jobs/`        | Scheduled forecasts, map refreshes, historical backfills, and grades      | `weekly_map`, `daily_forecast`, `backfill_forecasts`, `backfill_scoreboard`, `grade_forecast_day` |
| `inputs/`      | Shared DAM panel readers and data-availability boundaries                 | imported by model stages                                                                          |
| `sf_map/`      | Production shift-factor fit, map reads, storage, and map geography        | imported by jobs                                                                                  |
| `mu_forecast/` | Production feature panel, μ heads, scheduling, and outage feature library | imported by jobs                                                                                  |
| `projection/`  | μ sampling, SF projection, nodal panels, and forecast artifacts           | imported by forecast/backfill/API paths                                                           |
| `evaluation/`  | SF/μ OOS measures and ESSP validation                                     | imported by map/grade jobs                                                                        |
| `experiments/` | Reproducible sweeps, ablations, and post-hoc analyses                     | optional, never called by cronjobs                                                                |
| `probes/`      | External-data feasibility gates                                           | optional, never called by cronjobs                                                                |

The old `compute.sf/` and `compute.mu/` packages have been removed. New library
imports and CLI commands use the stage packages above.

### Stage internals

`sf_map/` separates the rolling estimator (`model/`), persisted-map reads and
writes (`storage/`), and derived constraint geography (`geography/`).
`weekly_map` fits and persists maps; projection loads them through
`storage/maps.py`; the post-map geography materialization is `python -m
compute.sf_map.geography.persist`.

`mu_forecast/` separates causal panel construction (`panel/`), optional
model-facing predictor families (`covariates/`), and head fitting/prediction
artifacts (`model/`). Raw reusable DAM access remains in `inputs/`; weather,
outage exposure, and SF-derived geography are covariates because they transform
those inputs into model features. The historical μ walk is
`compute.mu_forecast.model.walk_forward`, used by `backfill_scoreboard`; daily
forecast publication uses `runner.predict_day` instead.

## Tests

Run under the `compute` service (mounts the tree, sets `PYTHONPATH`); `--no-deps`
skips the DB container since the suites don't need it:

```
# full compute suite
docker compose run --rm --no-deps compute python -m pytest /compute -q

# just the SF + μ suites
docker compose run --rm --no-deps compute python -m pytest /compute/sf_map/tests /compute/mu_forecast/tests -q

# a single file / test
docker compose run --rm --no-deps compute python -m pytest /compute/mu_forecast/tests/test_forecast_day.py -q
```

## Runbook — build & deploy the μ forecast

Two pipelines run over the shared ERCOT DAM ingest (`ercot_dam_shadow_prices`,
`ercot_dam_spp`, `dam_system_lambda`, forecast vintages): the forecast projects
its μ prediction through the map's persisted shift factors so the map must be
built before the forecast runs. A missing or stale map fails the forecast loud
and leaves the prior served day intact.

|            | SF map (`map-v1`)                                                  | Forecast (`mu-all-v1`)                                                      |
|------------|--------------------------------------------------------------------|-----------------------------------------------------------------------------|
| What it is | the spatial geography: constraint shadow price → per-SP congestion | the μ product: deterministic per-SP congestion forecast                     |
| Cadence    | weekly, Sun 18:00 UTC                                              | daily ×2: final 17:00 UTC (h1) + preview 20:30 UTC (h2)                    |
| Cron       | `ops/deploy/jobs/map_refresh_cronjob.yml`                          | `forecast_cronjob.yml` (final), `forecast_preview_cronjob.yml` (preview)    |
| Entry      | `weekly_map` → `geo_persist` → `eval`                              | `daily_forecast`                                                            |
| Writes     | `sf_window_artifact`, `sf_window_meta`, `constraint_geo`           | `forecast_nodal`, `forecast_sf_artifact`, pointer `forecast_current[ercot]` |


## Prediction data — the 240-day window

Both stages fit on a trailing 240-day window, single-sourced as `WINDOW_DAYS` in
`compute/sf_map/config.py` (the SF map) and `DEFAULT_TRAIN_DAYS` in
`compute/mu_forecast/model/runner.py` (μ).

The DAM inputs (`ercot_dam_shadow_prices`, `ercot_dam_spp`, `dam_system_lambda`)
and the forecast vintages the μ weather feature correlates against (zonal load,
regional wind/solar) are all read over the same `[D − 240d, D)` span.

Build and deploy in this order.

### Step 0 — Preflight

Apply the DB migrations (including `forecast_nodal`, `forecast_current`, and
`forecast_sf_artifact`) and ensure the shared DAM ingest is populated through
the historical end date selected below.

The live daily job additionally needs D−1 DAM data and D's forecast vintages
available after DAM close. Run the following compute commands in an environment
with the production DB credentials.

### Dates in the runbook — what each flag controls

The stages take dates literally. `--start`:

* **`--start`** (`weekly_map`, `backfill_scoreboard`): the first day you want
  scored. Each stage extends the read back on its own (`weekly_map`: `read_start
  = start − window_days`; `backfill_scoreboard`: `start − train_days − leadin`),
  so `--start 2025-01-01` scores from 2025-01-01.
* **`--score-from`** (`backfill_scoreboard`, optional) overrides only the
  scored-grid phase and defaults to `--start`.
* **`--end`** — a fixed completed date, deliberately not "today," so a rebuild is
  reproducible.

### Step 1 — SF map (build the geography first)

**Inputs:** the DAM ingest populated.
**Outputs:** fits SF for each refit-week boundary on a trailing 240-day window (7-day
cadence), then persists the shift factors, constraint centroids (`geo_persist`), and
stability metrics (`eval`).

```
python -m compute.jobs.weekly_map --run-id map-v1 --start 2025-01-01 --end <tomorrow> \
    --window-days 240 --refit-days 7 --ridge-lambda 1.0 --min-binding-hours 25 --persist-sf \
    --rebuild
```

* `compute.jobs.weekly_map`: Add `--rebuild` to wipe the run and refit from
scratch.

* `--persist-sf`: one full dense float32 NPZ in `sf_window_artifact` per weekly
  window:

```
MAP_RUN_ID=map-v1

python -m compute.sf_map.geography.persist --run-id map-v1

python -m compute.evaluation.sf --run-id map-v1 --start 2025-01-01 --end <tomorrow> \
    --window-days 240 --refit-days 7 --ridge-lambda 1.0 --min-binding-hours 25 --persist-eval
```

* `diagnostics_<yyyymmdd>.json` and `eval.csv` artifacts in
  `/compute/runs/<run_id>`.


### Step 2 — Historical weekly scoreboard backfill

**Inputs:** settled DAM data and the historical range to score.
**Outputs:** runs the μ walk-forward and SF evaluation in one job, then writes the
computed weekly rows to `scoreboard_weekly`. `--run-id` identifies the durable
model provenance; it is required and does not name a filesystem path.

```
RUN_ID=mu-all-v1
MU_SPILL_DIR=/compute/runs/__spill__

python -m compute.jobs.backfill_scoreboard --run-id "${RUN_ID}" \
    --start 2025-01-01 --end <YYYY-MM-DD> --chunk-weeks 32
```

The job creates one temporary workspace beneath `MU_SPILL_DIR` for prediction
chunks and model spills, then removes it after completion or failure.

### Step 3 — Production-equivalent historical forecast backfill

`backfill_forecasts` loops the daily job's exact path over a date range: for
each CT delivery date it refits the daily μ model, and writes its
`forecast_sf_artifact`. It is much more expensive (~16 GiB per day), so it is
intentionally resource-intensive.

```
set -o pipefail

MU_SPILL_PANEL=1
MU_SPILL_DIR=/compute/runs/__spill__

python -m compute.jobs.backfill_forecasts --run-id "${RUN_ID}" --map-run-id "${MAP_RUN_ID}" \
    --start 2025-01-08 --end <YYYY-MM-DD> --no-skip-existing --to-db \
    2>&1 | tee -a "$RUN_ID/backfill_forecasts.log"
```

For a single date, `--start`/`--end` may be the same day (equivalent to one
`daily_forecast --delivery-date` run).

### Step 4 — Daily forecast (append each new day)

**Inputs:** a fresh map (step 1) and settled DAM inputs through the fit window.
**Outputs:** builds the panel at DAM-close vintage, refits the μ heads on the trailing
window and predicts D's 24 h, loads the map's latest causal SF window, projects μ through
it to a point forecast, writes `forecast_nodal` + `forecast_sf_artifact`, then flips
`forecast_current[ercot]`.

```
python -m compute.jobs.daily_forecast --delivery-date tomorrow --run-id mu-all-v1 \
    --map-run-id map-v1 --to-db
```

**Two horizons — final and preview** The forecast runs *twice* a day, same model
version (`--run-id` unchanged). `--horizon` is a persistence/labeling property,
only the vintaged forecast covariates on the prediction row differ.

|                        | Final (h1)                                   | Preview (h2)                                                                                       |
|------------------------|----------------------------------------------|----------------------------------------------------------------------------------------------------|
| Tick                   | 17:00 UTC (`forecast_cronjob.yml`)           | 20:30 UTC (`forecast_preview_cronjob.yml`)                                                       |
| `tomorrow` resolves to | T+1 (next CT date)                           | T+2 (two CT dates out)                                                                             |
| Timing vs D's DAM      | ~2h AFTER D's DAM closed — verification-only | inside D's decision window, ~20h before D's DAM closes                                             |
| DAM-publication gate   | none (D−1 closed hours ago)                  | asserts D−1's `ercot_dam_shadow_prices` exist BEFORE the fit; missing → fail loud, nothing written |
| Immutability           | replace-in-place per re-run                  | **never overwritten by the final** — `final − preview` is a preserved audit trail                  |
| Scoreboard             | its own track                                | its own independent track (graded per horizon)                                                     |

```
# the preview tick — identical path, add --horizon 2
python -m compute.jobs.daily_forecast --delivery-date tomorrow --run-id mu-all-v1 \
    --horizon 2 --map-run-id map-v1 --to-db
```

Record the first run date at 20:30 UTC when applying the new Preview
schedule. Pass it as `--preview-schedule-start YYYY-MM-DD` to `backfill_forecasts`
for ranges spanning or following the cutover. Earlier Preview runs use 20:15 UTC.

`ercot-grade` runs at 20:15 UTC and checks DAM inputs for tomorrow's delivery
day once at startup. If they're ready, it grades both saved forecasts. If any
are missing, rerun with the original delivery date after ingest completes.

```
python -m compute.jobs.grade_forecast_day --delivery-date 2026-12-09 --run-id mu-all-v1 --to-db
```

Simpler alternative: `exec` into the `compute-shell` pod (`ops/deploy/compute_shell.sh`),
which already mounts the PVC, and run the `python -m compute.jobs.daily_forecast`
command there.

### Step 7 — Build and deploy

Build and deploy the image, then deploy every cronjob
(`map_refresh_cronjob.yml`, `forecast_cronjob.yml`,
`forecast_preview_cronjob.yml`, `grade_cronjob.yml`) and the `compute-runs` PVC
(`ops/deploy/base/compute/runs-pvc.yml`) if not already applied,
`./model_cronjobs.sh all` applies all three.

Hand-run the deployed cronjobs on the identical path:
```
cd ops/deploy && source ../../.env && export IMAGE_TAG="$(cat ../../.image-tag)"
kubectl -n ercotstress create job --from=cronjob/ercot-map-refresh
kubectl -n ercotstress create job --from=cronjob/ercot-forecast
kubectl -n ercotstress create job --from=cronjob/ercot-forecast-preview
```

## Durable forecast state

Forecast products are durable Postgres rows, not run-directory files.
`forecast_nodal` holds point forecasts keyed by `run_id`, delivery day, horizon,
timestamp, and settlement point. `forecast_sf_artifact` holds the corresponding
shift-factor and expected-μ payload keyed by `run_id`, delivery day, and horizon;
`forecast_current` selects the served run. `scoreboard_weekly` retains historical
evaluation rows keyed by `run_id`, week, and source.

Historical jobs may create panel spills, bind matrices, prediction chunks, and
combined predictions under `MU_SPILL_DIR` (or the system temporary directory).
These are job-owned scratch data and are removed when the job exits, including
after a failure.

---

# Walkthrough Notes

## Daily Forecast Job

* unlike SF, we do treat the D+1 as a forecast, so that day is held out.

* Default inputs are "all", which consists of ["lag", "geo", "wx"]
  * `lag`: historical behavior, `lag_` prefix
  * `geo`: SF-derived geographic/electrical context
  * `wx`: weather-response inputs
  * `outage`: outage info (skipped)


* `jobs/daily_forecast.py:forecast_day()`:
    * query and build data panel (split train / test based on days)
      * `arms`: features
      * `M = load_shadow_prices()`
      * `C = load_congestion_panel()`
      * `panel = build_panel()`  **see `mu_forecast/panel/build.py:build_panel()` below**
    * `wp = predict_day(panel, D, train_days, arms)`: (`interval_ts`, `key`, `p_bind`, `mu_gbm`) frame
      * "wp" : "working prediction" - return p_bind and conditional severity
      * - `compute/mu_forecast/model/runner.py:predict_day()` -
        * `fold = _predict_fold(train, score, arms, seed, spill_dir)`
          * `fold`:  data frame:{p_bind, mu_gbm}, index=score_e.index)
            * `score_e.index`: (interval_ts, key (constraint)) -> p_bind...
          * `target_encoding()` / `apply_encoding()`: bind_rate
          * `_alloc_bind_matrix()`
          * `bind = fit_bind_head(x_tr, y_bind_tr, seed)`
          * `p = bind.predict_proba(fold_matrix(score_e, cols))[:, 1]`
          * `mu_gbm = predict_mu_head(fit_mu_head(binders_e, cols, seed), score_e, cols)`

    * `SF_map = load_forecast_sf(D, wp, map_run_id, ...)`: SF weekly map query db
      * `resolve_sf_window()` -> queries win: (`window_start`, `window_end`) from `sf_window_meta limit 1`
      * `SF = load_window_sf(run_id, window_start)`: decode the canonical weekly SF artifact
      * `cov = sf_mass_coverage(SF, wp)` - calculate SF coverage
        * calculates the E[mu] value from the panel for each constraint row: `E_mu = _p_bind * mu_gbm`
        * total = sum mu for all constraints (single number)
        * `covered`: filter to mutual SF constraints with panel constraints
        * return coverage: `np.nansum(e_mu[covered]) / total`: sum of mu's / total
          * this is used because there are min_coverage thresholds to meet in order to use the map
      * return `SF`

    * `sf_win=resolve_sf_window()_`: SF window - just for run log summary

    * Step 2: Point Congestion
      * Called by `daily_forecast.py` and `backfill_forecasts.py`.
      * "propagate_window": "propagate" mu against SF to get *congestion* per that
        bounded window interval [s, end).
      * `_, panel_out, SF, E_mu = propagate_window(D, block_end, M, C, wp, sf=SF_map,
                                                   want_panel=True, want_sf_mu=True,
                                                   forward_hours=forward_hours)`
        * `_aligned_score_inputs()`:
          * `backfill_forecasts.py`: uses the same per-day causal inputs as the
            daily job.
          * `daily_forecast.py`: return filtered-hourly `M` (no `C`, no `SF`
            work).

        * `SF`: constraint x settlement point
        * `E mu` (hr x constraint) = P(`bind`) * `mu_gbm`
        * `point` = E mu x SF -> congestion (hr x settlement point), attach to `panel`
      * turns predicted constraint-level congestion into settlement-point (nodal) congestion.

    * check for all-zero result panel (`panel_out`) throws

    * `sf_mu = build_sf_mu_artifact(SF, E_mu)`
      * serializes SF, ts, E_mu, etc.
    * return `ForecastResult`: `run_id`, `D.date`, `panel`,` SF`, `E_mu`,
      `sf_mu`, `horizon`, `novelty`, etc..
  * `persist_forecast()`, `_grade_latest()`, `_forecast_history_latest()`


## Mu Forecast Panel

* `mu_forecast/panel/build.py:build_panel()`:
  * `M`: shadow price matrix (hours x constraint, values mu)
  * `C`: congestion (hours x settlement points, values congestion)
  * `start`, `end`: time range
  * `policy`: which constraints are valid: "all" vs "active_28d" - bind once in
    prior 28 days
  * `score_from`: timestamp of first scoring week (e,g, start date for a weekly
    iteration (every 7 days from))
  * `vintage_cutoff`: caps available dates (e.g. for backfill)
  * `with_weather`, `with_outage`: weather, generation outage arm

  * `sys_panel = system_panel(conn, start, end, vintage_cutoff)`: builds covariate panel
    * queries for load, wind, solar forecasts, outage, and net load.
    * `panel_engineering.calendar_features()`: appends calendar bits

  * `panel_engineering.candidate_keys(binding_history(M, days), policy)`
    * `binding_history(M, days, BIND_DEADBAND=1.0, HISTORY_WINDOWS=(1,7,28),
      LAG_WINDOWS=(1,7))`: constraint history features for (delivery_day, constraint)
      * `BIND_DEADBAND`: shadow price threshold for a constraint to bind (1.0 MW/h)
      * `HISTORY_WINDOWS`: lookback over 1, 7 and 28 days to calculate binding
        frequency history - count hours where constraint exceed BIND_DEADBAND.
        This is how often.
      * `LAG_WINDOWS`: lookback type over 1, 7 days: measures how large over
        time; max or avg binding price magnitude. This is how severe.
      * returns dataframe index by day `(delivery_day, key)`: - key is
        constraint, columns: `binds_1d | binds_7d | binds_28d | bind_rate_life |
        mean_mu_28d | lag_mu_1d | lag_mu_7d | lag_max_mu_1d | lag_max_mu_7d |
        days_since_bind |`
    * `candidate_keys()`: takes above binding history dataframe and filters for
      `all` or the `binds_28d` column(s)

* Data / ablation
    * NB: `on_refit = attach_refit_features` - passing function as callback (as
      `on_refit`), enclosing `panel`
    * GEOGRAPHY: `sf_map.geography.derive.py:geo_panel()`: use each of the settlement point geo lat/lng along the
      constraint, and their SF to make a weighted avg geolocation. (e.g. .8 *
      lat sp1 + .1* lat sp2), etc. This becomes an implied "exposure centroid"
      of the constraint. It's not used on map, only as a feature for calculating
      mu.
      * `sp = load_sp_geography()`: `sp -> (lat, lon, zone, kv)` from csvs
      * `refit_grid()`: synchronized b/w SF weekly refit and mu walk forward
        refit) recurrent step date range (list of dates)
      * filter M and C for proper lo/hi range - TODO: fix bug 0170
      * `SF = implied_shift_factors()`: calculate our fresh, date restricted shift factors
      * `constraint_geography()`: add geo lat/lng and related geo features; kv, returns `g`
      * callback `on_refit`:
    * WEATHER: `mu_forecast.covariates.weather.py:wx_panel()`:
      * `M_win`, `X_win`: time filtered shadows vs weather input matrices (hour
        x constraint/input feature)
      * `response_vectors(M_win, X_win)`: constraint x weather feature with
        "correlation" - how constraint's mu moves with feature's value
        * filters constraints for binding-ness, weather sources, and hours to
          find mutual matrix of valid data
        * standardize matrices:
          * `Zm`: hour x constraint shadow
          * `Zx`: hour x weather
        * Pearson correlation matrix: `R = (Zm.T @ Zx) / n`
          * (constraint x hour) @ (hour x weather) -> constraint x weather
          * shows strength and direction relationship between two variables (shadow and weather input)
          * return `out`, clipped matrix from [-1, 1]
    * OUTAGES: see outage ablation but this was determined to not contribute anything
      * `mu_forecast.covariates.outages.crosswalk.py:load_crosswalk`:
        loads Crosswalk dict mapping UNIT_SUBSTATION + UNIT_NAME -> RESOURCE_NODE

      * `mu_forecast.covariates.outages.exposure.py:load_located_outages`:
        queries `resource_outages` table, looks up settlement point via
        `xwalk.locate()` and set outage info to dataframe

      * `mu_forecast.covariates.outages.exposure.py:outage_exposure_panel`: turns
          outages plus fitted SFs into per-constraint features
        * constraint’s |SF| at outage location × outage MW - large outage at a
          settlement point heavily associated with a constraint produces higher
          exposure for that constraint.
        * basically sum up mw outages for `now` and `planned`, append to "frame", `f`

    * Targets - training targets, `y_mu`, `y_bind` append to panel
      * get `ri`, `ci` rows and columns
      * `y = mu[ri, ci]` -> row | constraint | mu |, set in `panel[y_mu]`
      * set panel[`y_bind`] (filter y_mu for bind)
      * `y_` are actual historical train data which `p_bind` and `mu_gbm`
        forecast.


## Weekly Map Job

The production `fit_refit_window()` training set is [`window_start`,
`window_end`] - the entire 240d period. [`score_start`, `score_end`] isn't a
hold out (test) set, it's included in the training. This is because we're
looking back to get a historical mapping; the SF is not a forecast.

The "final week" indicates the refit period, done every week.

For evaluation purposes (`/compute/evaluation/sf.py`) [`score_start`,
`score_end`] is treated as a holdout set, but not here.


```
     score period: the interval associated with a refit.
                                          refit_start
     window_start                         score_start          score_end
     │                                    │                    │
     ├────── 240-day data used to fit ────┼──── final week ────┤
     │                                    │                    │
     └──────────────────── window_end = score_end ─────────────┘

     refit_starts: sequence of weekly (freq refit) start-day timestamps.
```

* `jobs/weekly_map.py`:
  * setup start/end date ranges
  * if `args.persist_sf` setup (connect DB, delete existing artifacts and metadata on rebuild)

  * bounded chunked execution (`--chunk-weeks` must be positive):
    * `window start --- 240 days ----------------  | score start/refit_start   ---  score end / window end`

    * `inputs/dam.py:panel_bounds()`: query min,max of interval_ts over dam tables
    * extract hours, start, day, timezone, etc.
    * score period: the forward time period tied to the refit
    * `refit_starts`: first day, next start day (+7 days), next (+14 days)
    * collect refits and chunk - split up start and end dates in specified chunks

    * for each chunk:
      * `M = load_shadow_prices(conn, chunk_start, chunk_end)`
      * `C = load_congestion_panel(conn, chunk_start, chunk_end, ..)`
      * for `refit_start`, `score_end` in `chunk`:

        * `refitWindow` = `sf_map/model/rolling.py:fit_refit_window(M,C, refit_start, score_end,...)`

        * `on_refit(refitWindow)`: handles each fitted window immediately
          * `_write_diagnostic()`: window start/end, score start/end out to json
          * create binding stats; num `binding`, `n_kept`, `n_dropped`
          * `r2 = sf_map/model/diagnostics.py:refit_diagnostics()`: filter
            common rows (hours), columns (constraints); compare actual (Y) vs
            prediction (Y_hat) to get R^2
            * returns bunch of diagnostic stats, counts post-fit.
          * persist the full SF matrix as one NPZ artifact after its metadata;
            metadata records window and score dates plus fit/evaluation fields.

* `sf_map/model/rolling.py:fit_refit_window()`:
  * intersect and align `M` and `C` hours, mask on window start/end dates
  * Grouping `rho_min`: ablation result — **not enabled in production**. Across
    63 weekly refits at `(window_days=240, refit_days=7, lambda=1.0)`, grouping
    improved stability by only `+0.005` at `rho_min=0.7`, `+0.003` at `0.8`, and
    `+0.006` at `0.9`, versus the pre-registered `+0.10` bar. Accuracy guards
    passed, but grouping compressed only `1.18x`, `1.13x`, and `1.09x`; it is
    retained for evaluation/diagnostics, while the production map fits raw
    constraint columns (`rho_min=None`).
    * `rho_min`: floating point correlation cutoff - this is to handle
      collinearity; mu columns that move together with high correlations can't
      independently estimate SF's, so they are grouped together into a single
      predictor.
    * `None`: fits directly on raw constraint columns in M_window
    * e.g 0.8: merge constraints whose mu correlates at least 0.8
    * >= 1.0: every constraint stays separate - no merge
    * `link = sf_map/model/grouping.py:constraint_linkage(M_win)`:
      * `corr=constraint_corr(M[keys]), 0.0, 2.0)`: pairwise constraint correlation matrix
      * `dist = np.clip(1.0 - constraint_corr(M[keys]), 0.0, 2.0)`: 1 - corr,
        flips correlation to distance. (high correlation, now has 0 distance)
        this is because clustering expects distance. This is clamped by
        `np.clip(c, 0, 2.0)` - bounding x between 0 and 2.
      * `scipy_linkage`: takes dist matrix to be `Z`, hiearchical clustering tree as array
      * returns `link`, data class `ConstraintLinkage`, packs `Z`, constraints,
        groups, etc.
    * `labels = sf_map/model/grouping.py:cut_groups(link, rho_min)`:
      * takes the hierarchical clusters and filters by `rho_min`
      * `labels` is constraints, with cluster group label membership ("head constraint")
    * `M_fit = aggregate_mu(M_win, labels)`
      * groups constraints by membership; summing mu and returning condensed `M_fit`
   * `SF = fit.py:implied_shift_factors`: calculate SF.
   * return `RefitWindow`.
