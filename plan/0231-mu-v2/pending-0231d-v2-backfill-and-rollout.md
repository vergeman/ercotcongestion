# pending-0231d - V2 backfill and rollout

Type: feat
Branch: feat/0231d-v2-backfill-and-rollout
Depends on: [0231b cadence decision](pending-0231b-evaluate-daily-shift-factors.md), [0219 served-SF grading](../0219-scoreboard-served-sf-consistency.md), and [0230 Scoreboard fix](../0230-scoreboard-active-forecast-run.md)
Status: Pending the cadence decision and, if daily cadence is selected, [0231c shadow validation](pending-0231c-serve-daily-shift-factors.md)

## Goal

* Choose the forecast history to rebuild for the selected v2 run. Verify forecasts and grades before deciding whether to make v2 active.

## Approach

### Choose and stage one candidate

* Use `mu-all-v2` if weekly SF stays. For daily SF, use the distinct forecast run ID validated in [0231c](pending-0231c-serve-daily-shift-factors.md).
* After the cadence decision, choose whether to backfill, the candidate run ID, the inclusive Central Time date range, and the horizons. Use the one-day timing from 0231a and a representative candidate pilot to estimate elapsed time and set parallelism across non-overlapping dates. Record peak memory, scratch use, and database growth in the pilot, and log timings, failures, and retries by date and horizon during replay.
* Before replaying each date and horizon, resolve the intended serving SF and check that its fit window respects the forecast cutoff, its contents pass the forecast coverage checks, and its source can be traced. With weekly cadence, resolve the historical weekly map available at the original forecast cutoff. With daily cadence, verify the exact Central Time delivery-day map and the shared preview/final hash. Record missing or invalid maps as failed coverage and keep those forecasts out of the candidate.
* For a historical candidate replay, reuse the existing `backfill_forecasts` command with the non-promoting write mode tested in 0231a. Save `forecast_nodal` and `forecast_sf_artifact`, including both model outputs, under the chosen candidate run ID. Regrade completed forecasts with the plan-0219 `backfill_scoreboard_daily` path using the exact saved SF. Keep v1 active while staging and verify forecast and grade coverage for the chosen dates and horizons before deciding whether to promote. Keep each cadence's forecasts and grades under their own run identity.
* If historical v1 files also need the two model outputs, handle that as an optional same-settings replay. Compare weighted forecast μ, shift factors, and nodal forecasts at stored precision for the same run, date, horizon, UTC hours, and keys. Add the outputs only on a full match. Log and skip mismatches, preserving the saved values and active run.

### Promote the verified candidate

* Verify that Map, Matrix, and Scoreboard resolve the intended run when the active pointer switches. Record how to restore the prior run and its scheduled preview and final job settings. Monitor forecast and grading completion through the soak period.

### Daily SF deployment and monitoring

Apply this section if daily cadence is selected.

* Work in: deployment manifests/configuration, `compute/jobs/README.md`, `docs/METRICS.md`, operational reconciliation queries, and relevant API/web methodology copy.
* Deploy daily-map support in weekly mode. For a historical replay, use the 0231c map-only command to materialize or verify one daily matrix per selected delivery date before replaying and grading forecasts. Verify the 0231c shadow results and the staged forecasts before switching to daily mode. Keep an explicit rollback to the prior weekly run during the soak period.
* Weekly forecast files preserve predictions for the keys in their serving map. Reuse predictions only when model settings, input vintage, date, horizon, and coverage of the daily map's constraint-hours match. Replay the μ stage for a date and horizon if predictions are missing, then project through the daily map. Use the same pre-projection predictions in paired comparisons. Make the replay resumable, independently scoped to H1/H2, and safe to parallelize across non-overlapping dates. Test non-promoting writes and rejection of attempts to rebuild a full forecast solely from legacy `E_mu`.
* Continue the weekly `ercot_map_refresh` for Explorer overview, geography, and long-form map diagnostics. Label the Explorer's weekly structural map separately from a forecast day's exact daily served artifact so users do not assume they are interchangeable.
* Update methodology copy to state that one daily SF is fit from information available before `D`, shared by H2/H1, embedded in each forecast artifact, and held fixed across all plan-0219 Scoreboard sources for that forecast key.
* Add monitoring for fit duration, artifact age/existence, fit window bounds, admitted/dropped/new keys, μ-mass coverage, H1/H2 SF-hash equality, provenance resolution, forecast failures, and Scoreboard completion.
* Add a reconciliation check that every promoted daily-cadence forecast has a canonical daily map row, matching canonical and per-horizon SF hashes, valid provenance, and the expected plan-0219 source rows after settlement.
* After the soak period, make daily mode the production default and remove the forecast job's dependence on weekly-map age. Retain the weekly map job and its alerts for Explorer until a separately evaluated plan changes that product.

## Storage and runtime estimates

On Dec. 10, 2026, production Postgres used 17.7 GiB. Its two forecast tables
used 7.73 GiB including indexes and stored files. The active `mu-all-v1`
was estimated at 6.17 GiB, including 844 saved files (709 final, 135 preview).

Budget about 7 GiB for a full v2 replay of those 844 day and horizon
combinations, or about 6 GiB for a year with both horizons at comparable
coverage. The 7 GiB estimate includes per-horizon SF copies. Canonical
daily SF maps add roughly 2 GiB for 710 delivery days if daily cadence is
selected. Local artifact shapes imply about 160 MiB before compression
for both added float32 arrays across 844 files. Allow additional space for
temporary backfill files.

* A daily SF fit is small relative to the full μ forecast: observed grading-time fits are roughly tens of seconds, while a full historical μ forecast replay is roughly 8–9 minutes per day/horizon. Map-only history should take hours serially; a faithful full forecast backfill can take days.

## Acceptance

* [ ] Record whether to backfill, and if so, which candidate, date range, and horizons. Confirm the active run stays unchanged during staging.
* [ ] If a backfill runs, verify forecast and grade coverage for the selected range before deciding on promotion. For any v1 output-only replay, verify stored values match and skip mismatches.
* [ ] Verify fit-window cutoffs and source provenance for the serving shift factors; report dates and horizons with missing or invalid maps.
* [ ] Verify the chosen candidate in Map, Matrix, and both Scoreboard horizons before and after any promotion. Verify that the prior run remains available for rollback.

If daily cadence is selected:

* [ ] Any historical daily-SF forecast/Scoreboard backfill supports non-promoting publication and replays μ where the saved predictions cannot establish complete coverage for the new map.
* [ ] Weekly `ercot_map_refresh` continues to serve Explorer/geography, and product/docs clearly distinguish that structural weekly map from the exact daily forecast-serving map.
* [ ] Focused SF, storage, forecast, backfill, grading, provenance/API, and deployment tests pass, and production reconciliation confirms canonical/per-horizon hash equality and complete post-settlement grades.
