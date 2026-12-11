"""Tests for the live grades and shared daily run in the Scoreboard summary."""
from __future__ import annotations

from datetime import date
import sqlite3

from api.services import scoreboard as scoreboard_service


def _row(source: str, **kw):
    base = {
        "run_id": "mu-all-v2", "delivery_date": date(2026, 7, 18),
        "source": source, "horizon": 1,
        "rank_spearman": None, "sign_agree": None, "topdecile_hit": None, "n_hours": 24,
    }
    base.update(kw)
    return base


def test_summary_selects_each_horizons_latest_grade(fake_pool):
    newest = date(2026, 7, 19)
    fake_pool.cursor.queue([])  # no weekly board
    fake_pool.cursor.queue([
        _row("scoreboard_model_served_nodal"),
        _row("scoreboard_model_served_nodal", horizon=2),
        _row("scoreboard_model_served_nodal", delivery_date=newest, topdecile_hit=0.6),
        _row("scoreboard_persistence_prior_day_nodal", delivery_date=newest, topdecile_hit=0.5),
        _row("scoreboard_oracle_settled_mu_nodal", delivery_date=newest, topdecile_hit=0.8),
    ])

    summary = scoreboard_service.build_summary()
    daily = summary.daily
    preview = summary.preview.daily

    assert summary.weekly is None
    assert summary.history is None
    assert preview.run_id == daily.run_id
    assert preview.horizon == 2
    assert preview.selected_delivery_date == date(2026, 7, 18)
    assert [p.delivery_date for p in preview.points] == [date(2026, 7, 18)]
    assert "sources" not in preview.model_dump()

    assert daily.run_id == "mu-all-v2"
    assert daily.horizon == 1
    assert daily.selected_delivery_date == newest
    assert {point.delivery_date for point in daily.points} == {newest}
    assert {point.source_id for point in daily.points} == {
        "scoreboard_model_served_nodal", "scoreboard_persistence_prior_day_nodal",
        "scoreboard_oracle_settled_mu_nodal",
    }
    assert {point.series_id for point in daily.points} == {"model", "persistence", "oracle"}
    assert all("source" not in point.model_dump() for point in daily.points)
    assert "primary_source" not in daily.model_dump()
    assert {source.id for source in daily.sources} == {
        "scoreboard_model_served_nodal", "scoreboard_persistence_prior_day_nodal",
        "scoreboard_climatology_trailing_window_nodal", "scoreboard_oracle_settled_mu_nodal",
        "scoreboard_null_flat_nodal",
    }
    oracle = next(source for source in daily.sources if source.series_id == "oracle")
    persistence = next(source for source in daily.sources if source.series_id == "persistence")
    assert oracle.label == "Settled-μ Benchmark (Oracle)"
    assert "served forecast SF artifact" in oracle.definition
    assert "served forecast SF artifact" in persistence.definition
    daily_queries = [
        (sql, params) for sql, params in fake_pool.cursor.queries if "scoreboard_daily" in sql
    ]
    (sql, params), = daily_queries
    assert "WHERE horizon IN (%s, %s) AND run_id = (" in sql
    assert "SELECT run_id FROM forecast_current WHERE layer = 'ercot'" in sql
    assert params == (1, 2)


def test_daily_query_follows_active_forecast_for_both_horizons():
    class Cursor:
        def __init__(self, db):
            self.db = db

        def execute(self, sql, params):
            self.result = self.db.execute(sql.replace("%s", "?"), params)

        def fetchall(self):
            return self.result.fetchall()

    with sqlite3.connect(":memory:") as db:
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE forecast_current (layer PRIMARY KEY, run_id NOT NULL)")
        db.execute("INSERT INTO forecast_current VALUES ('ercot', 'served'), ('other', 'candidate')")
        db.execute("""
            CREATE TABLE scoreboard_daily (
                run_id, horizon, delivery_date, source, rank_spearman, sign_agree,
                topdecile_hit, sf_coverage, model_coverage, n_hours, n_nodes
            )
        """)
        db.executemany(
            "INSERT INTO scoreboard_daily (run_id, horizon, delivery_date) VALUES (?, ?, ?)",
            [
                ("served", 1, "2026-07-19"),
                ("served", 2, "2026-07-18"),
                ("candidate", 1, "2026-07-20"),
                ("candidate", 2, "2026-07-20"),
                ("preview-only", 2, "2026-07-21"),
            ],
        )
        run_id, rows = scoreboard_service._read_daily_rows(Cursor(db))
        assert run_id == "served"
        assert {h: [row["run_id"] for row in grades] for h, grades in rows.items()} == {
            1: ["served"], 2: ["served"],
        }

        db.execute("UPDATE forecast_current SET run_id = 'candidate' WHERE layer = 'ercot'")
        run_id, rows = scoreboard_service._read_daily_rows(Cursor(db))
        assert run_id == "candidate"
        assert {h: [row["run_id"] for row in grades] for h, grades in rows.items()} == {
            1: ["candidate"], 2: ["candidate"],
        }

        db.execute("UPDATE forecast_current SET run_id = 'preview-only' WHERE layer = 'ercot'")
        run_id, rows = scoreboard_service._read_daily_rows(Cursor(db))
        assert run_id == "preview-only"
        assert rows[1] == []
        assert [row["run_id"] for row in rows[2]] == ["preview-only"]

        db.execute("UPDATE forecast_current SET run_id = 'ungraded' WHERE layer = 'ercot'")
        assert scoreboard_service._read_daily_rows(Cursor(db)) == (None, {1: [], 2: []})
