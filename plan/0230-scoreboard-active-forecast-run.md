# 0230 - scoreboard-active-forecast-run

Type: fix
Branch: fix/0230-scoreboard-active-forecast-run
Depends on: [0228 navigation parameters](0228-preserve-navigation-parameters.md) for the chart-date change

## Goal

* Show daily grades for the same active forecast run as Map and Matrix.
* Open the existing Scoreboard chart at the delivery date selected in the
  Explorer when a daily grade is available.

## Context

* The Scoreboard currently uses the `run_id` with the latest Final grade for
  both daily horizons. Map and Matrix use the `run_id` selected by the
  `forecast_current` pointer for the `ercot` layer. These can differ: staging
  a newer Final grade for a candidate run can switch the public Scoreboard
  while Map and Matrix still show v1. Have the Scoreboard read the same
  pointer for daily grades. This can ship while v1 is the only active model.

## Approach

### Commit 1 — Use the active forecast run for daily grades

* In `api/services/scoreboard.py`, have `_read_daily_rows` select both
  horizons using `forecast_current` for the `ercot` layer in the same
  query. Keep the existing final and preview controls.

* Use the active run's available dates for served daily history. Keep missing
  grades unavailable. When a horizon has no grades, leave that horizon's
  daily section empty. Keep the existing weekly backtest as labeled
  backtest history where applicable and retain its own run provenance.

### Commit 2 — Open the chart on the selected delivery date

* In `ScoreboardPage.tsx`, read the `t` timestamp forwarded by
  [0228](0228-preserve-navigation-parameters.md) and use `deliveryDateCT`
  to find its Central Time delivery date. Look for an exact daily grade in
  the current horizon's chart data.

* In `SeriesChart.tsx`, initialize the existing marker and tooltip on that
  match once the chart data loads. Bring the marker into view inside the
  horizontal chart scroller if needed. Keep the page's vertical position and
  let mouse and keyboard interaction take over normally. With no exact
  daily match or a missing or invalid timestamp, use the chart's usual
  opening view. Reuse the existing summary response and latest-grade card.

## Scope control

* Ship this fix before staging candidate grades in
  [0231d](0231-mu-v2/pending-0231d-v2-backfill-and-rollout.md). The metric changes
  and model comparison UI are future work in [pending
  0232](pending-0232-scoreboard-mae-and-crr-spreads.md).

## Acceptance

* [x] With v1 active, stage newer candidate grades locally and confirm both
      horizons still show v1 grades.
* [x] Switch the local active pointer and confirm both horizons read only
      the selected run. Check a missing horizon and an active run with no
      grades. Weekly backtest history keeps its own provenance.
* [x] Run the Scoreboard API tests and verify the final and preview views
      in the browser.
* [x] Open Scoreboard from an older scored hour whose UTC date differs from
      its Central Time delivery date. Verify the chart exposes the exact day's
      marker and tooltip, and check the result when switching horizons.
      Check a date with no daily grade and a bare Scoreboard URL.
