import { useMemo, useState } from "react";
import { useTimeCursor } from "../hooks/useTimeCursor";
import { deliveryDateCT } from "../lib/time";
import HeaderNav from "../components/layout/HeaderNav";
import HeaderStatus from "../components/layout/HeaderStatus";
import Tooltip from "../components/ui/Tooltip";
import { useScoreboard } from "../features/scoreboard/useScoreboard";
import { ScoreboardControls } from "../features/scoreboard/ScoreboardControls";
import { METRICS, useScoreboardControls } from "../features/scoreboard/scoreboardControlsState";
import { SERIES, CHART_LABELS } from "../features/scoreboard/seriesMeta";
import { SeriesChart } from "../features/scoreboard/SeriesChart";
import { LiveGradePanel } from "../features/scoreboard/LiveGradePanel";
import { SplitTable } from "../features/scoreboard/SplitTable";
import { Glossary } from "../features/scoreboard/Glossary";
import "../features/scoreboard/scoreboard.css";

export default function ScoreboardPage() {
  const { t } = useTimeCursor();
  const [previewSelected, setPreviewSelected] = useState(false);
  const [controls, dispatchControls] = useScoreboardControls();
  const {
    weekly, daily, history, preview, backtestLoading, liveLoading, liveError,
    connectionState, lastUpdated,
  } = useScoreboard();

  const horizon = previewSelected ? "Preview" : "Final";
  const grade = previewSelected ? preview?.daily : daily;
  const splits = previewSelected ? preview?.splits : weekly?.splits;
  const servedDailyPoints = previewSelected ? preview?.served_daily_points : history?.served_daily_points;
  const deliveryDate = t ? deliveryDateCT(t) : null;
  const initialDate = servedDailyPoints?.some((point) => point.delivery_date === deliveryDate)
    ? deliveryDate
    : null;
  const previewWeeklyPoints = useMemo(() => {
    if (!weekly || !preview) return undefined;
    const suppressed = new Set(
      preview.suppressed_weekly_keys.map(([week, seriesId]) => `${week}|${seriesId}`)
    );
    return weekly.points
      .filter((point) => !suppressed.has(`${point.week}|${point.series_id}`))
      .map((point) => ({ ...point, delivery_date: null }));
  }, [weekly, preview]);
  const weeklyPoints = previewSelected ? previewWeeklyPoints : history?.weekly_points;

  return (
    <div className="sb-page">
      <header className="sb-topbar">
        <HeaderNav active="scoreboard" />
        <HeaderStatus connectionState={connectionState} lastUpdated={lastUpdated} />
      </header>

      <div className="sb-body">
        <main className="sb-main">
          <div className="sb-horizon-control">
            <select
              className="sb-horizon-select"
              aria-label="Forecast horizon"
              value={horizon}
              onChange={(event) => setPreviewSelected(event.currentTarget.value === "Preview")}
            >
              <option value="Final">Final</option>
              <option value="Preview">Preview</option>
            </select>
          </div>
          {grade && <LiveGradePanel daily={grade} />}
          {!liveLoading && !grade && (
            <div className="sb-empty label" role="status">
              {liveError ? `${horizon} grades could not be loaded.` : `No ${horizon} grades available.`}
            </div>
          )}

          {backtestLoading && <div className="sb-empty label">loading…</div>}
          {!backtestLoading && !weekly && (
            <div className="sb-empty label">
              no board loaded.
            </div>
          )}

          {weekly && (
            <>
              <ScoreboardControls state={controls} dispatch={dispatchControls} />

              <div className="sb-section-h label">
                Track record · {horizon} daily grades with weekly fallback ({METRICS[controls.metric].label})
              </div>
              {weeklyPoints && servedDailyPoints ? (
                <SeriesChart
                  key={`${horizon}:${initialDate ?? ""}`}
                  weeklyPoints={weeklyPoints}
                  servedDailyPoints={servedDailyPoints}
                  initialDate={initialDate}
                  metric={controls.metric}
                  cutover={weekly.rtc_b_cutover}
                />
              ) : (
                <div className="sb-empty label">track history could not be loaded.</div>
              )}

              {/* legend */}
              <div className="sb-legend">
                {SERIES.map((s) => (
                  <span key={s.seriesId} className="sb-legend__item">
                    <i
                      className="sb-legend__swatch"
                      style={{ background: s.color }}
                    />{" "}
                    {CHART_LABELS[s.seriesId]}
                  </span>
                ))}
              </div>

              <Tooltip
                as="div"
                className="sb-section-h label"
                placement="bottom"
                tip="Each cell is an independent hours-weighted pool. Served daily grades take precedence; weekly grades fill only weeks with no served coverage."
              >
                Track record · {horizon} pooled pre/post-RTC+B (
                {METRICS[controls.metric].label})
              </Tooltip>
              <div className="sb-section-copy">
                Weekly grades fill gaps in {horizon} daily coverage. Results are weighted by scored hours.
              </div>
              {splits && <SplitTable splits={splits} sources={weekly.sources} metric={controls.metric} />}
            </>
          )}
        </main>
        <Glossary />
      </div>

    </div>
  );
}
