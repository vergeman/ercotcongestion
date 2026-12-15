# 0234 - matrix-dam-shadow-prices

Type: feat
Branch: feat/0234-matrix-dam-shadow-prices

## Goal

* Show the Brief’s settled DAM shadow price total in Matrix constraint detail
  and show the hours that contribute to it.

## Context

* The Brief ranks settled constraint pairs by the sum of absolute hourly DAM
  shadow prices across the Central Time delivery day.

* [0229](0229-matrix-constraint-detail.md) added hourly DAM prices to the API
  and displayed binding status in the grid.

## Approach

### Commit 1 — Show daily DAM totals and priced hours

* In `web/src/components/matrix/read/`, add settled DAM Σμ and the nonzero DAM
  hour count alongside the forecast figures. Use the full delivery day for both
  counts.

### Commit 2 — Compare hourly forecasts with DAM shadow prices

* Order hourly rows as forecast, ERCOT DAM μ, and forecast minus DAM. Show
  prices at enough precision to distinguish small values from zero. Use `-` when
  there is no binding price and `N/A` when DAM data is unavailable. Show DAM
  hours even when the forecast is missing.

### Commit 3 — Record the implementation

* Add this plan with the commit groups and local verification results.

## Scope control

* Reuse the hourly reach response and the Brief’s aggregation rule. Keep API
  fields, the Brief ranking, and the forecast probability shading as they are.

* A production check found zero duplicate Matrix keys across all 961,648 DAM
  rows available on December 14, 2026. Use the existing API record selection.

## Acceptance

* [x] Verify the daily total and nonzero DAM hour count against the hourly API
      in the local browser. Check hourly ordering, prices, and differences on
      the August fixture.

* [x] Pass TypeScript, lint, and Map API tests. The API suite reported 38 passed
      and one skipped.

* [ ] Compare the settled total directly with the Brief on the December 14
      example when priced DAM hours are available locally.
