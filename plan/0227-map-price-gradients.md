# 0227 - map-price-gradients

Type: refactor
Branch: refactor/0227-map-price-gradients

## Goal

* Adopt one fixed dollar-weighted congestion ramp for Forecast, ERCOT, and
  Compare. Remove the experimental Focus/Absolute toggle and its playback
  reference state.

## Production evidence

* The Nov 26–Dec 9, 2026 production window had 382,536 settled node-hours.
  **83%** were within ±$10/MWh and **15%** were within ±$0.25/MWh. The Dec 9
  01:00 CT hour had 236, 193, and 144 priced nodes in the +$2–$3, +$3–$4,
  and +$4–$5 bands, respectively. Use fine bins near zero and muted colors
  for small dollar values.

* During Winter Storm Fern on Jan 26, 2026 at 05:00 CT, 159 nodes were in
  +$100–$200 and 65 were in +$200–$650. Use wider bins at high magnitudes
  and give that span enough color contrast. Rabbit Hill (Feb 19–21, 2025)
  reached +$5,977 and Fern reached +$20,941, so group the tails.

* The other curated windows cover different kinds of congestion. Far West
  Sign Flip (Jun 20–22, 2025) ranged from −$80 to +$191/MWh. Congestion
  without scarcity (Apr 26–28, 2026) ranged from −$293 to +$756/MWh.

## What we tried

* **Previous fixed dollar ramp.** The ±$10 neutral band flattened 969 of
  1,143 ERCOT nodes at Dec 9, 2026, 01:00 CT. The ±$500 caps flattened
  181 negative and 15 positive nodes during the Jan 26 Fern hour.
  [0208 legend revision](0208-legend-color-revision.md)

* **Focus/Absolute toggle.** Hourly percentile fitting spread the quiet
  December prices across more colors. Focus held its reference during
  playback and refit on a manual seek, so the same hour could look
  different depending on how the user reached it. Earlier adaptive ramps
  used trimmed percentiles with gamma and then delivery-day bounds.
  [0058 palette work](0058-map-palette-mc-lmp.md) · [0120 delivery-day scale](0120-fix-map-legend-color.md)

* **Buckets fit once per window.** The December congestion fit of −$5 to
  +$35/MWh made small prices look severe. In Fern, the +$200–$650 fitted
  bucket blended prices that warranted distinct shades. In the LMP test,
  889 of 1,082 nodes in the Jan 26 stress hour exceeded the three-day
  P95 of $1,555. Using hourly percentile bounds widened that preview to
  $16–$2,330 and restored contrast during the stress hour.

* **5% halo cutoff.** At the Jan 26 Fern hour, the positive cutoff would
  fall from $568.83 to $370.58. With the $500 minimum, this would switch
  off all five positive halos. Keep the 1% rule and apply it separately
  on the negative side.

## Approach

* Share the ramp between node fills, legend, and histogram in
  `web/src/lib/colors.ts` and `web/src/components/map`. Blend blue for
  negative values and red for positive values using linear interpolation
  between these fixed anchors. Clamp the intensity above $1,000/MWh.

  ```text
  Magnitude ($/MWh)   0.25   1   3   5  10  25  50  100  150  200  350  500  650  1000
  Ramp intensity (%)    0   5  10  15  21  31  41   52   60   67   80   89   95   100
  ```

* Use a neutral bucket covering −$0.25 through +$0.25, inclusive. Mirror
  the positive bucket edges below around zero, with open-ended tails.
  For interior buckets, include the lower edge and exclude the upper edge,
  with both neutral endpoints assigned to the neutral bucket.

  ```text
  Positive edges ($/MWh)  0.25  2  3  4  5  10  25  100  200  350  650
  ```

* Show exactly five fixed legend ticks at their ramp positions
  **−$650, −$10, $0, +$10, +$650**. Use the full bucket list for the
  histogram and the continuous ramp for node colors.

* Rank the two halo tails separately each hour. Animate the highest 1%
  of positive values in red and the most negative 1% of negative values
  in blue when the cutoff on that side has magnitude at least $500/MWh.

## Scope control

* Apply the ramp, buckets, and two-sided halos to congestion. Keep SPP/LMP,
  forecast error, mini-map scales, and price calculations outside this change.

## Commits

1. `refactor(map): adopt fixed dollar-weighted congestion colors` — remove the
   experiment, share the fixed ramp across panes, and align legend ticks and bins.
2. `feat(map): show halos for negative congestion extremes` — add blue halos
   and show both signed tails in the congestion legend.

## Acceptance

* [x] Confirm equal congestion values share a color across both Compare panes,
  windows, playback, and scrubbing. Check that the five ticks and histogram
  align with the ramp.

* [x] Check the December baseline, Rabbit Hill, Far West Sign Flip, Winter
  Storm Fern, and Congestion without scarcity. Quiet values should stay
  muted, large values should show shade differences, and halo eligibility
  should follow the signed $500/MWh cutoff rule.
