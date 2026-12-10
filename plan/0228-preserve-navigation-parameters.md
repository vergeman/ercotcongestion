# 0228 - preserve-navigation-parameters

Type: fix Branch: fix/0228-preserve-navigation-parameters

## Goal

* Preserve the explorer’s selected time, entity, and view settings when
  navigating among Brief, Map, Matrix, Scoreboard, and About.
* Resolve the default forecast window quickly on bare Map and Matrix visits.

## Context

* Header links and detail links apply different rules to the same parameters.
  Scoreboard’s entry links and About’s page-list links drop the URL query. Map
  and Matrix header links can lose settings when opened in a new tab.

## Approach

### Navigation paths

The Brief lives at `/`. The table covers all 20 primary navigation paths among
Brief, Map, Matrix, Scoreboard, and About.

| From                           | To                             | Current behavior                                                                                                                                                                | Change                                                                                                                                   |
|--------------------------------|--------------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------|
| Brief                          | Map, Matrix                    | The header carries only `t`, `ws`, `we`, `run`, and `span`.                                                                                                                     | Carry the explorer selection and view settings as well, when present on the Brief URL.                                                   |
| Brief                          | Scoreboard                     | The full-page link drops the entire query.                                                                                                                                      | Include the navigation query in the literal reload link.                                                                                 |
| Map                            | Matrix                         | A normal click uses `ExplorerApp` and carries the entire query. The literal link carries only time keys.                                                                        | Use the same query for both. Carry the selected constraint or settlement point.                                                          |
| Matrix                         | Map                            | The header has the same click vs. literal-link mismatch. The detail panel's **Open in Map** already carries time, Map view, and the selected entity, but drops Matrix settings. | Use the common query for the header and detail links. The detail link supplies its own entity.                                           |
| Map, Matrix                    | Brief                          | The header carries time only. The brand link clears the whole query. A complete incoming time window already survives Brief's hero load.                                        | Carry explorer settings through the Brief URL on the primary link so the return trip can restore them. Keep the brand as a reset to `/`. |
| Map, Matrix                    | Scoreboard                     | The header reloads with a bare URL. Map's **View full scoreboard** link also opens a bare URL in a new tab.                                                                     | Put the navigation query in both links.                                                                                                  |
| Scoreboard                     | Brief, Map, Matrix             | The header can copy time keys if they were supplied in a direct URL, but it drops all other keys. Normal links into Scoreboard supply no context today.                         | Read the same navigation query from the Scoreboard URL and forward it on each exit.                                                      |
| Brief, Map, Matrix, Scoreboard | About                          | The header copies only time keys.                                                                                                                                               | Preserve the full navigation query on the About URL.                                                                                     |
| About                          | Brief, Map, Matrix, Scoreboard | The header copies only time keys where supported. The page-list links drop the query.                                                                                           | Use the same destination URL for header and page-list links so both resume the browse point.                                             |

### Commit 1 — Speed up bare Map and Matrix visits

* In `api/services/forecast_range.py`, add `GROUP BY delivery_date` to the
  default-window query that reads `MIN(ts)` and `MAX(ts)` for the latest
  delivery date. Keep the active run and optional horizon filters on both
  the date lookup and the bounds query. Handle an empty result with the
  existing status codes. Keep the actual stored bounds for partial and
  daylight saving transition days.

* The local query plan for the original lookup walked the timestamp index
  past 8.4 million rows and took 2.6 seconds. The grouped query used the
  existing delivery-date index and returned identical bounds in 18 ms.

* Run `api/tests/test_forecast.py` and check the default bounds locally
  with the horizon omitted and with an explicit horizon. Compare
  `EXPLAIN (ANALYZE, BUFFERS)` and the bare `/forecast_range` request
  before and after. Open bare `/map` and `/matrix` and verify they open
  the same latest window.

### Commit 2 — Keep the hidden Map from changing the URL

* When you switch to Matrix, the app keeps Map loaded in the background so
  it can reuse the data when you return. While Matrix is open, that hidden
  Map should leave the URL alone.

* When you open a Map link, the link's settings should take effect first.
  For example, if you were last viewing **Forecast** and open a link to
  **Market**, Map should show **Market** from the start.

* In `App.tsx`, `MapWorkspace.tsx`, and `MapRouteState.ts`, let Map update
  the URL only while Map is active. When entering Map or opening a Map link,
  apply the incoming `view` and `data` before letting the controls update
  the URL.

* Verify that Matrix stays open while the hidden Map has different settings.
  Then open a Map link with a different view and data mode and check that
  both take effect on the first render.

### Commit 3 — Use the same URL for all primary navigation links

Today, clicking **Matrix** from Map can keep your selected constraint, while
opening that same link in a new tab can lose it. Build the destination once
so either action opens at the same hour and selection. A trip through About
or Scoreboard should also let you pick up where you left off.

* Define one query builder with `URLSearchParams` for Brief, Map, Matrix,
  Scoreboard, and About. Preserve time keys `t`, `ws`, `we`, `run`, and `span`.
  Keep the selected entity (`constraint` or `sp`), Map's `view` and `data`,
  and Matrix's `tab`, `lens`, `val`, `q` (or legacy `constraint_search`),
  `type`, `zone`, `sp_a`,
  and `sp_b`. Preserve repeated `pinned_constraint` and `pinned_sp` values
  already in the URL with `getAll` and `append`. Exclude inherited `autoPlay`.
  Brief, Scoreboard, and About forward these settings for the return trip.

* In `HeaderNav.tsx`, build the actual destination once and use it for both
  router navigation and the anchor's `href`. Replace the header-only
  `onNavigate` path through `Header.tsx`, `MapWorkspace.tsx`, and `App.tsx` with
  links to the computed destination. Keep the Scoreboard header link's full-page
  load and reuse the builder for **View full scoreboard** in `SidePanel.tsx`.
  Keep the brand's reset to `/`.

* Use the builder for the four general page links in `AboutPage.tsx`. About
  renders the same article with or without the query. Its case-study links still
  open their own curated Map windows and start playback as before. Scoreboard
  also forwards the query for navigation. Its grades still come from
  `/scoreboard/summary` and its preview toggle stays local.
  [0230](0230-scoreboard-active-forecast-run.md) uses the forwarded timestamp to
  open the existing chart at a matching daily grade.

* Verify that a normal click, a copied or new-tab link, and a Scoreboard reload
  preserve the same URL settings, including multiple pins. Use a complete
  incoming time window for the Brief round trip. Reload an About URL and check
  an onward link in both the header and the page list.

### Commit 4 — Use the new selection and keep cleared filters cleared

If you have constraint A selected and click **Open in Map** for constraint B,
Map should open B. If you then pick a settlement point on Map and return to
Matrix, Matrix should show that point on the settlement-point tab. If you
clear a Matrix filter, moving the time slider should leave it cleared.

* Update `mapTargetSearch` in `mapLinks.ts` to start from the shared navigation
  query, delete both entity keys, and set the target supplied by
  `ConstraintRead` or `NodeRead`. Use the resulting `MiniMap` link for both
  normal clicks and new-tab opens from the Matrix detail. Apply the same
  replacement rule in `MapRouteState.ts` when a user picks an entity on Map.
  Clear an incompatible Matrix `tab` and `lens=basis` when replacing an entity.
  Preserve the explicit tab and lens on a plain round trip.

* For Matrix state writes in `App.tsx`, restore time and Map settings onto the
  newly serialized Matrix state. Let the serializer's omissions clear Matrix
  filters and selections. Keep the existing import of URL pins into Matrix's
  local pin storage.

* Verify both entity types in **Open in Map**, then pick a different entity on
  Map and confirm Matrix restores the new selection and the right tab. Clear a
  Matrix filter or selection and move the cursor to confirm it stays cleared.

### Commit 5 — Keep your place when opening Map from Brief

If you’re looking at a particular hour on Brief, **Open in Map** should take
you to that hour and keep your time window. **Watch on Map** opens the
featured window and starts playback.

* For Brief’s **Open in Map**, pass the live URL from `BriefPage.tsx` through
  `BriefDetailPanel.tsx` into `briefElementMapHref`. Prefer
  the user’s current time and window, use the hero cursor for missing time
  fields, and apply the row's entity and Forecast × Congestion defaults
  explicitly using the shared navigation and entity rules. On Brief itself, fill
  only missing time fields when the hero initializes an incoming URL. The Brief
  date picker and event controls can still replace the time and window together.

* Keep `briefMapWatchHref` as an explicit playback action. **Watch on Map** uses
  the hero's window, Price (LMP), and one-shot `autoPlay=true`.

* Verify that **Open in Map** uses the selected time, that a partial Brief URL
  fills in missing time fields, and that **Watch on Map** starts playback once.
  General navigation links open at the selected hour with playback stopped.

## Scope control

* Keep navigation context in the URL. Keep the shared Explorer layout for Map
  and Matrix and the existing independent Scoreboard page.

## Acceptance

* [ ] Run `npm run build` from `web/`. In the browser, cover each directional
      pair in the table. Start from the historical Matrix link in [plan
      0229](0229-matrix-constraint-detail.md#reference-examples) with a Matrix
      filter and Map view settings. Check the historical CT day on Brief, the
      restored view and window on Map, and the restored selection and filter on
      Matrix after passing through Brief, Scoreboard, and About. Confirm an
      About case-study link opens its curated Map window. Check a normal click,
      a copied or new-tab link, the Scoreboard reload, and browser Back/Forward.
      Open bare URLs to check that page defaults still work.

* [ ] Complete the focused checks listed under each commit, including the API
      and database checks for the default forecast window.
