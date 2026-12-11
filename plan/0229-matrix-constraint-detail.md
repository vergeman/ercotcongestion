# 0229 - Matrix constraint detail

Type `feat` on branch `feat/0229-matrix-constraint-detail`.

## Goal

Distinguish daily forecast statistics, selected-hour shadow prices, and ERCOT
binding results. Align constraint and node details and keep lens settings independent.

## Implementation

### Forecast artifact and hourly API

- Save the model’s hourly binding probability (`p_bind`), expected μ if bound
  (`mu_gbm`), and binding threshold as optional SF/μ artifact fields. Match by
  exact UTC hour and constraint key. Forecast μ remains their product. Older
  artifacts load without the optional fields, and the cache counts both arrays.
- `/map/reach?hourly=true` requires a timestamp and returns the selected pair’s
  23, 24, or 25 Central Time delivery intervals with forecast and DAM values,
  run, horizon, and threshold. Serve the final artifact when present and the
  preview otherwise within the active run. Older artifacts can supply structural
  reach for missing days. Ordinary reach responses keep their existing shape.
- Use raw ERCOT prices for **ERCOT Binding**. A zero price or an absent
  constraint and contingency means **Did not bind** if ERCOT published prices
  that hour. Show **DAM unavailable** when no prices were published or ERCOT
  listed the pair without a price.

### Constraint detail

- Put **Selected Hour** and **Daily / Structural** above **Hourly Shadow Price**.
  Show zone and kV in the header. Count nonzero forecast μ against the full
  Central Time day and use a dash when forecast error cannot be calculated.
- Fetch the grid by constraint and Central Time delivery date. Open around the
  selected hour or at HE 08 without a selected column. Distinguish the
  repeated fall-back hour. Highlight hovered and selected columns separately,
  and seek only to an exact UTC hour in the loaded slider window.
- In **ERCOT Binding**, tint bound cells, leave nonbinding cells blank, and use a
  dash for unavailable data. Show model rows only when saved values exist for
  the day. The probability legend follows its row. The binding event uses the
  stored threshold, which is $1/MWh for new v1 forecasts and zero in the
  [v2 evaluation](0231-mu-v2/pending-0231a-evaluate-zero-binding-threshold.md).
- Render each hourly row in `ConstraintHourRow.tsx`.
- Show the no-forecast notice in place of the grid on completely missing days.
  Keep the selected hour’s DAM result in the summary. Partial days retain the
  full grid with gaps.
- **Grid Reach** shows peak |SF| and Negative, Positive, and Zero counts. The
  hourly response returns strictly signed members for the **SF < 0** and
  **SF > 0** lists. The located count includes members with both coordinates.

### Node detail and lens settings

- Move zone and type to the header. Put market values under **Selected Hour**
  and both μ attributions, SF coverage, and active forecast drivers under
  **Constraint Attribution**. Show ESSP members for aggregate points. Use
  standard text color and minus signs for negative values.
- Match attribution by node, exact hour, run, and horizon. Forecast congestion
  reads the published nodal result, and forecast μ attribution reconstructs it
  from the saved artifact. Its tooltip ends with **This should match Forecast
  Congestion.** The DAM tooltip explains why modeled SFs can differ from
  realized congestion and why constraints without a published price contribute
  zero. SF coverage divides DAM attribution by realized congestion.
- Keep SF and Basis source choices independent and preserve legacy Basis links.
  Detail always shows both attributions and uses forecast drivers.

## Verification

- 84 Map and forecast tests passed, including the local DB integration. One
  opt-in slow test was skipped. Frontend build, lint, and type checks passed.
- API and local browser checks covered legacy and synthetic model outputs,
  exact-hour navigation, midnight and daylight saving transitions, missing
  values, and zero SF counts. Route checks covered independent lens settings
  and legacy Basis links.
- Reference forecast and DAM prices below were verified through `/map/reach`.
  Prices are in $/MWh. The two nonbinding hours have DAM coverage for other pairs.

| Environment | Constraint pair | Matrix link (UTC) | Forecast μ | ERCOT DAM μ |
| --- | --- | --- | ---: | ---: |
| Local Compose | `BRUNI_69_1\|SLAQLOB8` | [Aug. 12, 2026 07:00](http://localhost:5173/matrix?tab=constraints&constraint=BRUNI_69_1%7CSLAQLOB8&t=2026-08-12T07Z&ws=2026-08-12T05Z&we=2026-08-13T04Z) | 0.26 | 36.51 |
| Local Compose | `BRUNI_69_1\|SLAQLOB8` | [Aug. 12, 2026 18:00](http://localhost:5173/matrix?tab=constraints&constraint=BRUNI_69_1%7CSLAQLOB8&t=2026-08-12T18Z&ws=2026-08-12T05Z&we=2026-08-13T04Z) | 0.95 | Did not bind |
| Production | `BRUNI_69_1\|DFOAVLO5` | [Dec. 7, 2026 07:00](https://ercotcongestion.com/matrix?tab=constraints&constraint=BRUNI_69_1%7CDFOAVLO5&t=2026-12-07T07Z&ws=2026-12-06T16Z&we=2026-12-09T16Z) | 121.01 | 164.23 |
| Production | `BRUNI_69_1\|DFOAVLO5` | [Dec. 8, 2026 12:00](https://ercotcongestion.com/matrix?tab=constraints&constraint=BRUNI_69_1%7CDFOAVLO5&t=2026-12-08T12Z&ws=2026-12-06T16Z&we=2026-12-09T16Z) | 14.15 | Did not bind |

Additional local checks:

- [Grid Reach](http://localhost:5173/matrix?tab=constraints&constraint=FREER_LOBO1_1%7CDFOAVLO5&t=2026-06-30T12Z&ws=2026-06-29T18Z&we=2026-06-30T18Z) has 179 negative, 280 positive, and 652 zero SFs. Of 459 signed members, 456 are located.
- [Missing day](http://localhost:5173/matrix?tab=constraints&constraint=6215__A%7CSECRDMT8&t=2026-06-29T17Z&ws=2026-06-29T05Z&we=2026-07-01T04Z) shows the no-forecast notice. [Partial day](http://localhost:5173/matrix?tab=constraints&constraint=6215__A%7CSECRDMT8&t=2026-07-01T00Z&ws=2026-06-29T05Z&we=2026-07-01T04Z) shows a missing selected-hour forecast and a settled DAM price of $0.401/MWh.
- [LZ_SOUTH](http://localhost:5173/matrix?tab=nodes&sp=LZ_SOUTH&t=2026-06-30T17Z&ws=2026-06-29T18Z&we=2026-06-30T18Z) verifies both attributions. The local fixture’s published forecast ($1.33/MWh) disagrees with its saved attribution inputs ($4.60/MWh).

For a synthetic model walkthrough, run:

```sh
docker compose exec -T -e OMP_NUM_THREADS=1 -e OPENBLAS_NUM_THREADS=1 api \
  python -m compute.experiments.model_tutorial.walkthrough
```

[Plan 0230](0230-scoreboard-active-forecast-run.md) covers Scoreboard run
selection. [Plan 0231d](0231-mu-v2/pending-0231d-v2-backfill-and-rollout.md)
covers production backfill and rollout.
