# 0229 - matrix-constraint-detail

Type: feat
Branch: feat/0229-matrix-constraint-detail

## Goal

* Make daily forecast stats, selected-hour forecast μ, and ERCOT DAM results
  easy to distinguish in the Matrix constraint detail.

## Context

* The current “Binding hours” label counts hours with nonzero forecast μ. It can
  show 24 even when ERCOT reports zero binding hours for the pair.

* The daily model produces hourly `p_bind`, and the served SF/μ artifact
  currently contains expected μ and shift factors.

## Reference examples

Forecast and DAM prices below are in $/MWh. The values were checked against
`/map/reach` in the running local Compose stack and in production.

| Environment | Constraint pair | Matrix link (UTC) | Forecast μ | ERCOT DAM μ |
| --- | --- | --- | ---: | ---: |
| Local Compose | `BRUNI_69_1\|SLAQLOB8` | [Aug. 12, 2026 07:00](http://localhost:5173/matrix?tab=constraints&constraint=BRUNI_69_1%7CSLAQLOB8&t=2026-08-12T07Z&ws=2026-08-12T05Z&we=2026-08-13T04Z) | 0.26 | 36.51 |
| Local Compose | `BRUNI_69_1\|SLAQLOB8` | [Aug. 12, 2026 18:00](http://localhost:5173/matrix?tab=constraints&constraint=BRUNI_69_1%7CSLAQLOB8&t=2026-08-12T18Z&ws=2026-08-12T05Z&we=2026-08-13T04Z) | 0.95 | Did not bind |
| Production | `BRUNI_69_1\|DFOAVLO5` | [Dec. 7, 2026 07:00](https://ercotcongestion.com/matrix?tab=constraints&constraint=BRUNI_69_1%7CDFOAVLO5&t=2026-12-07T07Z&ws=2026-12-06T16Z&we=2026-12-09T16Z) | 121.01 | 164.23 |
| Production | `BRUNI_69_1\|DFOAVLO5` | [Dec. 8, 2026 12:00](https://ercotcongestion.com/matrix?tab=constraints&constraint=BRUNI_69_1%7CDFOAVLO5&t=2026-12-08T12Z&ws=2026-12-06T16Z&we=2026-12-09T16Z) | 14.15 | Did not bind |

Both nonbinding hours have reported DAM prices for other pairs. Use the two
local links to check that daily stats stay fixed as the selected hour changes.
The local saved forecast covers Aug. 12 00:00–23:00 UTC, so use the synthetic
tests for full Central Time days and daylight saving transitions.

To see the probability calculation locally, run this synthetic example from the
repo root with Compose running. It prints the binding probability, the shadow
price if the constraint binds, and their product for each example hour.

```sh
docker compose exec -T -e OMP_NUM_THREADS=1 -e OPENBLAS_NUM_THREADS=1 api \
  python -m compute.experiments.model_tutorial.walkthrough
```

The walkthrough took 2.9 seconds in local Compose, including startup. It uses
three synthetic constraints and reads no database.

## Approach

### Commit 1 — Save both model outputs

* In `compute/jobs/daily_forecast.py`, save the classifier’s binding
  probability (`p_bind`) and the regressor’s expected μ if bound
  (`mu_gbm`, in $/MWh before probability weighting). Take both directly from
  the model predictions and match them to the saved forecast by UTC hour
  and constraint key. The existing forecast μ is their product.

* Store both model outputs and the binding threshold as optional fields.
  Include them when `forecast_day` builds the file and when
  `persist_forecast` saves it through `persist_sf_mu_artifact`. Read them in
  `load_sf_mu` and count both arrays toward cache memory. Keep existing
  forecast values and run, date, and horizon keys. Older files load with the
  two model outputs unavailable.

### Commit 2 — Return hourly forecast and ERCOT results

* Add an opt-in hourly series to `/map/reach` in `api/routes/map.py` and
  `api/services/map/detail.py`, with matching Python and TypeScript types.
  Require a valid timestamp for the series. Return the requested Central Time
  day’s actual UTC intervals with forecast μ, binding probability, expected μ
  if bound, DAM μ, and DAM status. Include the forecast’s run, horizon, and
  binding threshold.
  Match every value by exact UTC hour and return `null` for gaps. Use an
  older artifact only for structural grid reach.

* Use the raw DAM price to identify **Bound** so a nonzero price that rounds
  to zero still counts. A priced DAM record for another pair at the exact
  hour establishes coverage. Show **Did not bind** for an omitted pair or
  an explicit zero in a covered hour, and **DAM unavailable** when coverage
  is unknown. Preserve missing DAM prices as `null`.

### Commit 3 — Redesign the constraint detail

* In `web/src/components/matrix/read/ConstraintRead.tsx`, put rank, daily sum
  of shadow prices, and **Hours with nonzero forecast μ** above the selected
  constraint’s hourly grid. Count against the full Central Time day and
  identify partial forecast coverage. Below the grid show **Forecast μ**,
  **ERCOT DAM μ (settled)**, and **Forecast error** for the selected hour.
  Show **Did not bind** as text and leave the error blank for a confirmed
  nonbinding hour. Keep a visible **Bound** indicator for small prices.

* Align the **ERCOT DAM** row and two optional model rows under hour-ending
  columns. Show **Forecast binding probability** as a percentage with
  shading and **Expected μ if bound** in $/MWh. Hide each model row when
  none of its values are saved for the selected pair that day, and show a
  dash for gaps in a visible row. Hide the probability legend with its row.
  Use filled, hollow, and dashed DAM cells with accessible labels and a
  legend. Describe the binding event shared by both model rows using the
  stored threshold. New v1 forecasts use $1/MWh.
  The same optional rows support the [updated model in plan
  0231a](0231-mu-v2/pending-0231a-evaluate-zero-binding-threshold.md), which uses a zero threshold.
  [Plan 0230](0230-scoreboard-active-forecast-run.md) keeps Scoreboard grades
  on the active forecast run as candidate grades are staged.

* Fetch the hourly grid once per constraint and `deliveryDateCT`. Use the
  slider’s exact UTC timestamp to outline the selected column and read the
  hour’s values. A cell click calls `setCurrentIndex` only for an exact hour
  in the loaded slider window. Direct URLs outside saved coverage show
  missing values. Render all 23, 24, or 25 Central Time delivery intervals
  and distinguish the repeated fall-back hour.

* Move **Peak |SF|** and the negative and positive member counts into the
  **Grid reach** header. Show zone and kV under the constraint name and
  contingency.

## Scope control

* Ship the Matrix UI with the API against the active run. Prefer final over
  preview within that run and keep all forecast values in the detail on the
  same run and horizon. [Plan 0231a](0231-mu-v2/pending-0231a-evaluate-zero-binding-threshold.md)
  evaluates v2. [Pending 0231d](0231-mu-v2/pending-0231d-v2-backfill-and-rollout.md) covers any production
  backfill.

## Acceptance

* [ ] Verify old and new forecast files round-trip with the expected
      availability of both model outputs. Existing forecast μ, shift
      factors, and nodal forecasts stay the same.
* [ ] Run the Map API tests. Check the opt-in hourly series on a complete
      day, a partial day, and a day with missing data. Check all three DAM
      states, including a small nonzero price. Ordinary reach calls keep
      their existing response.
* [ ] Check the local and production examples. Daily statistics stay fixed
      as the selected hour moves within a day and update at Central Time
      midnight. Verify nonbinding text, missing-value display, and the grid
      reach header and constraint metadata.
* [ ] Check legacy and new v1 files, plus a v2-shaped test file. Verify
      visibility and values for both model rows, the threshold label, exact
      slider clicks, out-of-coverage URLs, and daylight saving transition days.
