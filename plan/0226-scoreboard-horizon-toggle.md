# 0226 - scoreboard-horizon-toggle

Type: feat Branch: feat/0226-scoreboard-horizon-toggle

## Goal

* Let readers select Final or Preview daily grades from the Scoreboard dropdown.
  The page opens on Final.

## Context

* `scoreboard_daily` stores Final (`1`) and Preview (`2`) by run, CT delivery
  date, and source. The same delivery day can have grades from both forecasts.

## Data check

* In the December 9, 2026 production check, `mu-all-v1` had complete Final
  grades from January 1, 2025 and Preview grades from July 30, 2026, both
  through December 10, 2026. The March 7 and December 10 Final repairs were
  verified. All dates with settled inputs and saved forecasts were graded.

* Coverage counts settled node-hours on each served SF map with a finite
  forecast for the same hour and point. Both horizons covered all eligible
  node-hours. The matched sets agreed on 133 of 134 paired dates. Preview had 48
  extra matches on September 21. This coverage supported deferring a node-hour
  comparison indicator.

* Bundling Preview history adds about 14 kB gzipped. A combined grade query took
  8.5 ms in one production run.

## Implementation

### Commit — Bundle Preview and Final Scoreboard grades in the API

* `/scoreboard/summary` reads both horizons in one daily-grade query, selecting
  the run from the latest Final grade. Each horizon uses its own latest delivery
  date and pools its own daily rows with weekly fallback, weighted by scored
  hours.

* The response retains the existing Final sections and adds `preview` with the
  latest live grade, served daily history, pooled splits, and the (week, series)
  keys suppressed by Preview daily grades. Preview reuses the weekly
  observations and source descriptors. If the run has no Preview grades, the
  response provides a null Preview live grade, empty Preview daily history, and
  weekly-only splits.

### Commit — Add Scoreboard forecast horizon selection on the web

* The dropdown contains `Final` and `Preview`, with Final selected on load. It
  has an accessible name, `Forecast horizon`, and 10 px of space above and below
  it before the live heading.

* The live heading reads `Live · calculated 1 day before delivery` for Final and
  `Live · calculated 2 days before delivery` for Preview. The card shows the
  delivery date returned for the selected horizon.

* One summary request supplies the live card, chart, and pooled splits for both
  selections. Preview filters the shared weekly points by the suppression keys
  in the response. The metric selection stays independent of the horizon. If the
  selected horizon has no daily grades, the dropdown remains available and the
  page shows an unavailable live grade and the labeled weekly fallback.

* Each split label uses its own `n_days` for the selected horizon and omits the
  count when it is zero.

  | Split      | Label                        |
  |------------|------------------------------|
  | All record | `All record · {n_days} days` |
  | Pre-RTC+B  | `Pre-RTC+B · {n_days} days`  |
  | Post-RTC+B | `Post-RTC+B · {n_days} days` |

## Scope

* The feature covers the Scoreboard summary and page. Both horizons use the
  existing scoring formulas and weekly grades.

## Verification

* [x] The production check confirmed grade availability, both Final repairs, and
      matched node-hour coverage.

* [x] All 14 daily, history, weekly, and summary API tests passed. They cover
      run isolation, independent latest dates, and weekly-only behavior when
      Preview is absent.

* [x] Frontend lint and production build passed. A Chrome smoke test verified
      the Final default, switching in both directions with one request,
      independent metric selection, weekly fallback, and the separate split
      counts, including omission when a count is zero.

* [x] A selective import of the December 9 backup into local Docker supplied the
      two Scoreboard tables and preserved matching local rows. The local API
      returned 707 Final days through December 9 and 134 Preview days through
      December 10 for `mu-all-v1`. Chrome verified the dropdown, the live
      heading for each horizon, and the equal spacing.
