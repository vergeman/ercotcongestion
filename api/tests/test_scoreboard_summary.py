"""Tests for the bundled Scoreboard route."""
from __future__ import annotations

from datetime import date

import pytest
from fastapi import HTTPException

from api.schemas.scoreboard import ScoreboardSummaryResponse
from api.services import scoreboard as scoreboard_service

WEEK = date(2026, 7, 11)
DAILY_RUN = "served-v2"


def _row(source, score, hours, **period):
    return {
        "source": f"scoreboard_{source}_nodal",
        "rank_spearman": score,
        "sign_agree": score,
        "topdecile_hit": score,
        "n_hours": hours,
        **period,
    }


def _load_summary(client, fake_pool, daily_rows):
    fake_pool.cursor.queue([{"run_id": "walk-v1"}])
    fake_pool.cursor.queue([
        _row("model_backtest", 0.9, 168, week=WEEK),
        _row("persistence_backtest", 0.4, 168, week=WEEK),
    ])
    fake_pool.cursor.queue(daily_rows)

    response = client.get("/scoreboard/summary")

    assert response.status_code == 200
    return ScoreboardSummaryResponse.model_validate(response.json())


def _daily(source, horizon, day, score):
    return _row(source, score, 24, run_id=DAILY_RUN, horizon=horizon, delivery_date=day)


def test_summary_bundles_horizons_with_independent_weekly_fallback(client, fake_pool):
    final_day = date(2026, 7, 15)
    preview_day = date(2026, 7, 17)
    body = _load_summary(client, fake_pool, [
        _daily("model_served", 1, final_day, 0.2),
        _daily("persistence_prior_day", 2, preview_day, 0.5),
    ])

    assert body.weekly.run_id == body.history.weekly_run_id == "walk-v1"
    assert body.daily.run_id == body.history.daily_run_id == body.preview.daily.run_id == DAILY_RUN
    assert body.availability["daily"].run_id == DAILY_RUN
    assert body.availability["daily"].available is True
    assert "headline" not in body.model_dump()
    assert [(p.week, p.series_id) for p in body.weekly.points] == [
        (WEEK, "model"), (WEEK, "persistence"),
    ]
    assert [(p.week, p.series_id) for p in body.history.weekly_points] == [(WEEK, "persistence")]
    assert [(p.delivery_date, p.series_id) for p in body.history.served_daily_points] == [
        (final_day, "model")
    ]
    assert [(p.delivery_date, p.series_id) for p in body.preview.served_daily_points] == [
        (preview_day, "persistence")
    ]
    assert body.preview.suppressed_weekly_keys == [(WEEK, "persistence")]
    assert {
        source.series_id: source.rank_spearman for source in body.weekly.splits[0].sources
    } == {"model": pytest.approx(0.2), "persistence": pytest.approx(0.4), "climatology": None, "oracle": None}
    assert {
        source.series_id: source.rank_spearman for source in body.preview.splits[0].sources
    } == {"model": pytest.approx(0.9), "persistence": pytest.approx(0.5), "climatology": None, "oracle": None}


@pytest.mark.parametrize("has_final", [True, False])
def test_summary_keeps_weekly_preview_when_preview_grades_are_missing(client, fake_pool, has_final):
    final = _daily("model_served", 1, date(2026, 7, 15), 0.2)
    body = _load_summary(client, fake_pool, [final] if has_final else [])

    assert body.availability["daily"].available is has_final
    assert body.history.daily_run_id == (DAILY_RUN if has_final else None)
    assert body.preview.daily is None
    assert body.preview.served_daily_points == []
    assert body.preview.suppressed_weekly_keys == []
    split = body.preview.splits[0]
    assert (split.n_days, split.n_weeks) == (0, 1)
    assert split.sources[0].rank_spearman == pytest.approx(0.9)


def test_summary_propagates_unexpected_weekly_errors(fake_pool, monkeypatch):
    def broken_weekly(cur):
        raise HTTPException(status_code=500, detail="boom")

    monkeypatch.setattr(scoreboard_service, "_read_weekly_rows", broken_weekly)
    with pytest.raises(HTTPException) as exc:
        scoreboard_service.build_summary()
    assert exc.value.status_code == 500
