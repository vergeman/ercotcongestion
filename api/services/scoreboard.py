"""Scoreboard summary data builders."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from fastapi import HTTPException
from psycopg.rows import dict_row

from api.db import get_pool
from api.schemas.common import BootstrapSectionStatus, SourceDescriptor
from api.schemas.scoreboard import (
    DailyPoint,
    ScoreboardDaily,
    ScoreboardHistory,
    ScoreboardLiveGrade,
    ScoreboardPreview,
    ScoreboardSummaryResponse,
    ScoreboardWeekly,
    ScoreHistoryPoint,
    SourcePooled,
    WeeklyPoint,
    WeeklySplit,
)
from api.services.bootstrap import availability_status, soft_fail


@dataclass(frozen=True)
class SourceDefinition:
    """Scoreboard API-owned provenance and logical chart series."""

    id: str
    series_id: str
    label: str
    definition: str


WEEKLY_SOURCE_DEFINITIONS = (
    SourceDefinition(
        "scoreboard_model_backtest_nodal",
        "model",
        "Model Forecast",
        "Walk-forward model projected to nodal congestion.",
    ),
    SourceDefinition(
        "scoreboard_persistence_backtest_nodal",
        "persistence",
        "Prior-day (Persistence)",
        "Prior-day μ baseline projected by each backtest map.",
    ),
    SourceDefinition(
        "scoreboard_climatology_backtest_nodal",
        "climatology",
        "Trailing-window Average (Baseline)",
        "Hourly μ climatology projected by each backtest map.",
    ),
    SourceDefinition(
        "scoreboard_oracle_backtest_nodal",
        "oracle",
        "Settled-μ Benchmark (Oracle)",
        "Realized μ projected by the held-out backtest map.",
    ),
    SourceDefinition(
        "scoreboard_null_flat_nodal",
        "null",
        "Flat nodal control",
        "Flat nodal congestion tripwire.",
    ),
)
DAILY_SOURCE_DEFINITIONS = (
    SourceDefinition(
        "scoreboard_model_served_nodal",
        "model",
        "Model Forecast",
        "Served deterministic nodal forecast.",
    ),
    SourceDefinition(
        "scoreboard_persistence_prior_day_nodal",
        "persistence",
        "Prior-day (Persistence)",
        "Prior-day μ projected through the served forecast SF artifact.",
    ),
    SourceDefinition(
        "scoreboard_climatology_trailing_window_nodal",
        "climatology",
        "Trailing-window Average (Baseline)",
        "Trailing-window μ climatology projected through the served forecast SF artifact.",
    ),
    SourceDefinition(
        "scoreboard_oracle_settled_mu_nodal",
        "oracle",
        "Settled-μ Benchmark (Oracle)",
        "Settled-day μ projected through the served forecast SF artifact.",
    ),
    SourceDefinition(
        "scoreboard_null_flat_nodal",
        "null",
        "Flat nodal control",
        "Flat nodal congestion tripwire.",
    ),
)
_WEEKLY_BY_ID = {source.id: source for source in WEEKLY_SOURCE_DEFINITIONS}
_DAILY_BY_ID = {source.id: source for source in DAILY_SOURCE_DEFINITIONS}
_WEEKLY_BY_SERIES = {
    source.series_id: source for source in WEEKLY_SOURCE_DEFINITIONS
}
_SOURCES = tuple(
    source.id for source in WEEKLY_SOURCE_DEFINITIONS if source.series_id != "null"
)
_POOL_METRICS = ("rank_spearman", "sign_agree", "topdecile_hit")
RTC_B_CUTOVER = date(2025, 12, 5)
FINAL_HORIZON = 1
PREVIEW_HORIZON = 2


def _served_keys(daily_rows: list[dict]) -> set[tuple[date, str]]:
    return {
        (row["delivery_date"], _DAILY_BY_ID[row["source"]].series_id)
        for row in daily_rows
    }


def _weekly_has_served_coverage(
    week: date,
    series_id: str,
    served_keys: set[tuple[date, str]],
) -> bool:
    return any(
        (week + timedelta(days=offset), series_id) in served_keys
        for offset in range(7)
    )


def _resolve_weekly_run_id(cur) -> str:
    cur.execute(
        "SELECT run_id FROM scoreboard_weekly ORDER BY week DESC, run_id LIMIT 1"
    )
    row = cur.fetchone()
    if row is None:
        raise HTTPException(
            status_code=503,
            detail="no scoreboard board is loaded (scoreboard_weekly is empty).",
        )
    return row["run_id"]


def _wmean(rows: list[dict], key: str) -> float | None:
    weighted = [
        (row[key], row["n_hours"])
        for row in rows
        if row[key] is not None and row["n_hours"] is not None
    ]
    total_hours = sum(hours for _, hours in weighted)
    return (
        sum(value * hours for value, hours in weighted) / total_hours
        if total_hours
        else None
    )


def _pooled_source(rows: list[dict], source: str) -> SourcePooled:
    source_rows = [row for row in rows if row["source"] == source]
    return SourcePooled(
        source_id=source,
        series_id=_WEEKLY_BY_ID[source].series_id,
        **{key: _wmean(source_rows, key) for key in _POOL_METRICS},
    )


def _beats_persistence(model: SourcePooled, persistence: SourcePooled) -> bool:
    """Require the model to beat persistence on every scoreboard gate metric."""
    return all(getattr(model, key) > getattr(persistence, key) for key in _POOL_METRICS)


def _build_splits(rows: list[dict]) -> list[WeeklySplit]:
    slices = [
        ("all", rows),
        ("pre_rtc_b", [row for row in rows if row["period"] < RTC_B_CUTOVER]),
        ("post_rtc_b", [row for row in rows if row["period"] >= RTC_B_CUTOVER]),
    ]
    splits: list[WeeklySplit] = []
    for label, slice_rows in slices:
        pooled = {source: _pooled_source(slice_rows, source) for source in _SOURCES}
        model = pooled["scoreboard_model_backtest_nodal"]
        persistence = pooled["scoreboard_persistence_backtest_nodal"]
        beats: bool | None = None
        if all(getattr(model, key) is not None for key in _POOL_METRICS) and all(
            getattr(persistence, key) is not None for key in _POOL_METRICS
        ):
            beats = _beats_persistence(model, persistence)
        splits.append(
            WeeklySplit(
                label=label,
                n_weeks=len(
                    {
                        row["period"]
                        for row in slice_rows
                        if row["cadence"] == "backtest_weekly"
                    }
                ),
                n_days=len(
                    {
                        row["period"]
                        for row in slice_rows
                        if row["cadence"] == "served_daily"
                    }
                ),
                sources=[pooled[source] for source in _SOURCES],
                beats_persistence=beats,
            )
        )
    return splits


def _read_daily_rows(cur) -> tuple[str | None, dict[int, list[dict]]]:
    # Anchor both horizons to the latest Final run in the same query snapshot.
    cur.execute(
        """
        SELECT run_id, horizon, delivery_date, source, rank_spearman, sign_agree,
               topdecile_hit, sf_coverage, model_coverage, n_hours, n_nodes
        FROM scoreboard_daily
        WHERE horizon IN (%s, %s) AND run_id = (
            SELECT run_id FROM scoreboard_daily
            WHERE horizon = %s
            ORDER BY delivery_date DESC, run_id
            LIMIT 1
        )
        ORDER BY delivery_date, source
        """,
        (FINAL_HORIZON, PREVIEW_HORIZON, FINAL_HORIZON),
    )
    rows = cur.fetchall()
    by_horizon = {FINAL_HORIZON: [], PREVIEW_HORIZON: []}
    for row in rows:
        by_horizon[row["horizon"]].append(row)
    return rows[0]["run_id"] if rows else None, by_horizon


def _split_rows(weekly_rows: list[dict], daily_rows: list[dict]) -> list[dict]:
    """Normalize served-first history for independently pooled splits."""
    served_keys = _served_keys(daily_rows)

    def weekly_is_fallback(row: dict) -> bool:
        series_id = _WEEKLY_BY_ID[row["source"]].series_id
        return not _weekly_has_served_coverage(
            row["week"], series_id, served_keys
        )

    rows = [
        {**row, "period": row["week"], "cadence": "backtest_weekly"}
        for row in weekly_rows
        if weekly_is_fallback(row)
    ]
    rows.extend(
        {
            **row,
            "source": _WEEKLY_BY_SERIES[
                _DAILY_BY_ID[row["source"]].series_id
            ].id,
            "period": row["delivery_date"],
            "cadence": "served_daily",
        }
        for row in daily_rows
        if _DAILY_BY_ID[row["source"]].series_id != "null"
    )
    return rows


def _read_weekly_rows(cur) -> tuple[str, list[dict]]:
    run_id = _resolve_weekly_run_id(cur)
    cur.execute(
        """
        SELECT week, source, rank_spearman, sign_agree, topdecile_hit,
               sf_coverage, model_coverage, n_hours, n_nodes
        FROM scoreboard_weekly
        WHERE run_id = %s
        ORDER BY week, source
        """,
        (run_id,),
    )
    rows = cur.fetchall()
    if not rows:
        raise HTTPException(
            status_code=503,
            detail=(
                f"no scoreboard_weekly rows for run_id={run_id}. "
                "Load the board first (compute.jobs.backfill_scoreboard)."
            ),
        )
    return run_id, rows


def _build_weekly(
    run_id: str, rows: list[dict], final_rows: list[dict]
) -> ScoreboardWeekly:
    return ScoreboardWeekly(
        run_id=run_id,
        primary_source_id="scoreboard_model_backtest_nodal",
        rtc_b_cutover=RTC_B_CUTOVER,
        points=[
            WeeklyPoint(
                **row,
                source_id=row["source"],
                series_id=_WEEKLY_BY_ID[row["source"]].series_id,
            )
            for row in rows
        ],
        splits=_build_splits(_split_rows(rows, final_rows)),
        sources=[
            SourceDescriptor(**source.__dict__) for source in WEEKLY_SOURCE_DEFINITIONS
        ],
    )


def _build_live_grade(
    run_id: str | None, rows: list[dict],
) -> ScoreboardLiveGrade | None:
    if run_id is None or not rows:
        return None
    latest_date = rows[-1]["delivery_date"]
    return ScoreboardLiveGrade(
        run_id=run_id,
        primary_source_id="scoreboard_model_served_nodal",
        horizon=rows[-1]["horizon"],
        selected_delivery_date=latest_date,
        points=[
            DailyPoint(
                **row,
                source_id=row["source"],
                series_id=_DAILY_BY_ID[row["source"]].series_id,
            )
            for row in rows
            if row["delivery_date"] == latest_date
        ],
    )


def _served_history(daily_rows: list[dict]) -> list[ScoreHistoryPoint]:
    return [
        ScoreHistoryPoint(
            **row,
            source_id=row["source"],
            series_id=_DAILY_BY_ID[row["source"]].series_id,
        )
        for row in daily_rows
    ]


def _suppressed_weekly_keys(
    weekly_points: list[WeeklyPoint], daily_rows: list[dict],
) -> set[tuple[date, str]]:
    served_keys = _served_keys(daily_rows)
    return {
        (point.week, point.series_id)
        for point in weekly_points
        if _weekly_has_served_coverage(point.week, point.series_id, served_keys)
    }


def _build_history(
    weekly: ScoreboardWeekly, daily_run_id: str | None, daily_rows: list[dict],
) -> ScoreboardHistory:
    suppressed = _suppressed_weekly_keys(weekly.points, daily_rows)
    return ScoreboardHistory(
        primary_source_id=weekly.primary_source_id,
        weekly_run_id=weekly.run_id,
        daily_run_id=daily_run_id,
        weekly_points=[
            ScoreHistoryPoint(**point.model_dump())
            for point in weekly.points
            if (point.week, point.series_id) not in suppressed
        ],
        served_daily_points=_served_history(daily_rows),
        sources=[
            SourceDescriptor(**source.__dict__)
            for source in WEEKLY_SOURCE_DEFINITIONS + DAILY_SOURCE_DEFINITIONS
            if source.id != "scoreboard_null_flat_nodal"
            or source in WEEKLY_SOURCE_DEFINITIONS
        ],
    )


def build_summary() -> ScoreboardSummaryResponse:
    """Compose both horizons using shared daily and weekly reads."""
    with get_pool().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        weekly_data = soft_fail(lambda: _read_weekly_rows(cur))
        daily_run_id, daily_rows = _read_daily_rows(cur)

    final_rows = daily_rows[FINAL_HORIZON]
    preview_rows = daily_rows[PREVIEW_HORIZON]

    final_grade = _build_live_grade(daily_run_id, final_rows)
    daily = (
        ScoreboardDaily(
            **final_grade.model_dump(),
            sources=[
                SourceDescriptor(**source.__dict__) for source in DAILY_SOURCE_DEFINITIONS
            ],
        )
        if final_grade is not None else None
    )
    weekly = history = None
    weekly_rows = []
    if weekly_data is not None:
        weekly_run_id, weekly_rows = weekly_data
        weekly = _build_weekly(weekly_run_id, weekly_rows, final_rows)
        history = _build_history(weekly, daily_run_id, final_rows)

    preview = ScoreboardPreview(
        daily=_build_live_grade(daily_run_id, preview_rows),
        served_daily_points=_served_history(preview_rows),
        splits=_build_splits(_split_rows(weekly_rows, preview_rows)),
        suppressed_weekly_keys=sorted(
            _suppressed_weekly_keys(weekly.points if weekly else [], preview_rows)
        ),
    )
    return ScoreboardSummaryResponse(
        weekly=weekly,
        daily=daily,
        history=history,
        preview=preview,
        availability={
            "weekly": availability_status(weekly, BootstrapSectionStatus),
            "daily": availability_status(daily, BootstrapSectionStatus),
            "history": availability_status(history, BootstrapSectionStatus),
        },
    )
