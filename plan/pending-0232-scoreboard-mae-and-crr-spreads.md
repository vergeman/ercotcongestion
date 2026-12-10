# pending-0232 - scoreboard-mae-and-crr-spreads

Type: feat
Branch: feat/0232-scoreboard-mae-and-crr-spreads
Status: Future work after the [0231d v2 rollout decision](0231-mu-v2/pending-0231d-v2-backfill-and-rollout.md)

## Goal

* Explore adding dollar-error grades for nodal congestion and CRR-relevant spreads to the Scoreboard.

* Explore whether users should be able to select a model run or compare runs
  side by side.

## Context

* Rank ρ grades spatial ordering. The daily grade currently has no dollar-error metric. [Scoreboard metrics](../docs/METRICS.md#metrics)

* [Plan 0230](0230-scoreboard-active-forecast-run.md) makes the default
  Scoreboard follow the active forecast run and keeps preview and final
  within that run.

## Approach

* **Decide whether to expose model comparisons.** Consider a model picker or
  side-by-side view for published runs, including v1 history after promotion.
  Keep the model choice independent of the final and preview control.

* **Define comparable coverage.** Compare models over the same horizon,
  delivery dates, and settled node-hours or path-hours. Label the model run,
  horizon, and coverage for each series. Decide when the weekly backtest can
  fill gaps and how its provenance appears alongside daily grades.

* **Write a detailed implementation plan first.** Verify ERCOT auction and DAM data products, access and historical coverage. Specify which award and price fields to ingest, how to match endpoints and time-of-use blocks, and what needs storage or backfill. Define the evaluation window and how to surface the scores. [ERCOT CRR data products](https://www.ercot.com/mktinfo/crr/index)

* **Add nodal MAE.** Compare forecast and persistence against settled `SPP − system λ` on the same node-hours. Report $/MWh.

* **Score awarded CRR paths.** Use prior auction awards to select a fixed set of source–sink pairs. Join forecast and settled DAM prices at both endpoints and grade the hourly sink-minus-source spread against persistence. Treat auction clearing prices as award context and settled DAM spreads as the grading target.

* **Score spreads across all nodes.** Sort matched nodal forecast errors each hour and use prefix sums to compute the exact all-pairs spread MAE without materializing the pairs. Verify it against enumeration on a small fixture.

## Scope control

* This note records a possible feature. The follow-up plan will define the data and implementation scope.

## Acceptance

* [ ] Write a follow-up plan with verified data sources, path selection, metric definitions, and any backfill needed for the three grades.

* [ ] Decide whether to expose model comparisons and specify matched
      coverage and weekly backtest labeling if they are added.
