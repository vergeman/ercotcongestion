# 0227 - map-price-gradients

Type: refactor
Branch: refactor/0227-map-price-gradients

## Goal

* Adopt fixed dollar-weighted congestion and LMP ramps for Forecast, ERCOT,
  and Compare. Remove the experimental Focus/Absolute toggle and its
  playback reference state.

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

* The middle 90% of settled LMPs was −$2 to $53 in the recent sample,
  $423 to $1,164 at Rabbit Hill (Feb 20, 2025, 06:00 CT), and $502 to
  $2,108 at the Fern curated hour (Jan 26, 2026, 06:00 CT). The old
  $500 cap saturated 831 of 973 Rabbit Hill nodes and 1,034 of 1,082 Fern
  nodes. A $2,500 cap reduces those counts to 3 and 11. About 84% of
  negative LMPs in the recent sample were from −$10 to $0.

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

* **Darker palette ends.** Tapering the outer 10% toward darker colors
  made the map look washed out. Restore the brighter endpoints.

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

* Rank the two halo tails separately each hour. Animate the highest 1%
  of positive values in red and the most negative 1% of negative values
  in blue when the cutoff on that side has magnitude at least $500/MWh.

* Give LMP a separate blue–neutral–orange ramp with the neutral color at zero.
  Zero sits at 26% of the axis. Match
  the [offline preview](../docs/price-gradient/index.html) using these
  anchors and 23 buckets. Clamp color at the ramp limits and keep the
  existing upper-tail LMP halo with its $500/MWh minimum.

  ```text
  LMP ($/MWh)    -100  -25   0  10  25  40  60  100  250  500  750  1000  1500  2000  2500
  Axis position     0   12  26  39  50  56  61   65   69   73   78    83    89    95   100 %
  Bucket edges   -100 -50 -25 -10 -5 -2 0 10 15 20 25 30 40 60 100 250 500 750 1000 1500 2000 2500
  ```

* Use 10px labels with a minus sign for negative values. Put units in the
  legend title. Congestion uses **−650, −100, −10, 0, 10, 100, 650**.
  LMP uses **−100, 0, 10, 25, 100, 1k, 2.5k**. Render all buckets
  in the histograms and interpolate node colors continuously. Align the
  end labels to the edges of a responsive panel up to 360px wide. Keep the
  tick marks at their ramp positions.

* Interpolate between stops in OKLab. Both negative ramps approach slate
  at zero. Exactly zero uses the warm stop and starts the positive ramp
  at 50% of the congestion legend and 26% of the LMP legend.

  | Ramp | Prices ($/MWh) | Light stops | Dark stops |
  | --- | --- | --- | --- |
  | Congestion | −650, −100, −10, 0 from below, 0, 10, 100, 650 | `#1e3a8a #3b82f6 #93c5fd #e2e8f0 #fef3c7 #f7eded #ef4444 #991b1b` | `#3b82f6 #4e7dc9 #4a638b #334155 #fde68a #895762 #d65b68 #ef4444` |
  | LMP | −100, −25, −10, 0 from below, 0, 10, 25, 100, 2500 | `#1e3a8a #60a5fa #93c5fd #e2e8f0 #fef3c7 #feedba #fde68a #d97732 #9a3412` | `#3b82f6 #4e7dc9 #4a638b #334155 #fde68a #fcd66c #fbbf58 #dd863e #f97316` |

* Use opaque fills and 0.75px outlines for both price modes. In light
  mode, use slate within ±$10/MWh and a slightly darkened fill color
  beyond that range. In dark mode, use `#e2e8f0` at 25% opacity.
  Prices from −$10/MWh up to zero use `#94a3b8` at 50% opacity in both themes.
  Draw the highest absolute prices above lower ones.
  Missing-price nodes use a gray fill and a 1px slate outline.

* Draw city labels above the price markers with a 1.75px background halo.
  Give hubs and load zones a 1.5px outline and a 1px outer casing.

## Scope control

* Apply the ramps and buckets to the main map. Forecast error, mini-map scales,
  and price calculations are outside this change.

## Commits

1. `refactor(map): adopt fixed dollar-weighted congestion colors` — remove the
   experiment, share the fixed ramp across panes, and align legend ticks and bins.
2. `feat(map): show halos for negative congestion extremes` — add blue halos
   and show both signed tails in the congestion legend.
3. `feat(map): refine price gradients and map styling` — add the fixed LMP
   ramp and update both themes' nodes, legends, labels, and constraint overlays.
4. `docs(map): add offline price gradient preview` — add the standalone page
   with embedded snapshots and link it from the docs index.

## Acceptance

* [x] Confirm equal congestion values share a color across both Compare panes,
  windows, playback, and scrubbing.

* [x] Check the December baseline, Rabbit Hill, Far West Sign Flip, Winter
  Storm Fern, and Congestion without scarcity. Quiet values should stay
  muted, large values should show shade differences, and halo eligibility
  should follow the signed $500/MWh cutoff rule.

* [x] Check the LMP ramp on quiet December, Far West, Rabbit Hill, and Fern.
  Verify both legends fit seven ticks and align the histogram with the ramp.
