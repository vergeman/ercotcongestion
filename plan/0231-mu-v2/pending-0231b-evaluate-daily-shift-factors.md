# pending-0231b - Evaluate daily shift factors

Type: feat
Branch: feat/0231b-evaluate-daily-shift-factors
Depends on: [0231a v2 threshold evaluation](pending-0231a-evaluate-zero-binding-threshold.md)
Status: Pending the v2 threshold decision

## Goal

* Use a short paired sample to decide whether v2 should use weekly or daily shift factors (SF) when calculating nodal forecasts.

## Context

* ERCOT's NP4 constraint/shadow-price history changes daily. A weekly refit delays admission of a newly observed constraint after it crosses the existing 25-hour eligibility threshold, potentially omitting a material electrical footprint for several delivery days.
* The SF estimator is already causal over `[D-240d, D)` and can retain the 25-hour screen at daily cadence. The screen—not the cadence—controls when a new key has enough history.
* Sep. 14–20, 2026 is a material counterexample to treating daily cadence as an automatic fix: OOS SF R² was −0.139 while stability remained 0.680, because only 61.8% of realized absolute μ mass was represented by the prior fit. The largest omitted key, `215T215_1 | SGIDLIN8`, had zero positive-shadow-price hours in the preceding 240 days, then bound for 58 hours in the scored week. A daily refit could admit it only after it accumulated 25 prior binding hours; it cannot explain its first binding hours.

## Approach

* Start after 0231a accepts the zero threshold using weekly serving SF. Use the v2 settings validated there and keep v1 active through candidate evaluation.

* Pick a short, representative date range that includes a constraint crossing the 25-hour screen between weekly refreshes. For each sampled date and horizon, generate the v2 predictions once and project those same predictions through the historical weekly SF and a causal daily SF fit. Use the existing estimator and keep model settings, input vintages, and SF-derived input features fixed. Keep the sample out of the live forecast and Scoreboard.

* Compare how soon constraints appear, how much settled shadow-price magnitude each map represents, out-of-sample reconstruction, coefficient stability, and nodal forecast error on matched node-hours. Examine first-appearance and first-25-hour coverage to judge whether faster refreshes address the misses that matter. Use the results to decide whether to proceed with daily cadence, investigate targeted admission for newly active constraints, or keep weekly serving. Record the cadence decision and the evidence for it.

## Acceptance

* [ ] Confirm 0231a accepted the zero threshold.
* [ ] Record the paired results and the cadence decision, including the limits of daily refreshes for newly active constraints.

If daily fits justify the change, complete [0231c](pending-0231c-serve-daily-shift-factors.md) before rollout. If weekly fits stay, proceed directly to [0231d](pending-0231d-v2-backfill-and-rollout.md).
