"""Forecast congestion range query service.

This is the prediction counterpart to ``/ercot_range``: it reads the promoted
``forecast_current[ercot]`` model run and returns deterministic congestion per
settlement point.  Each interval also carries the DAM ``system_lambda`` used
by the client to resolve predicted LMP.  Unsettled hours use the most recent
settled day's same-Central-hour lambda as a display-only persistence fallback.

An empty coalesced window returns 503 so the client can render the realized
pane alone.  An explicitly requested horizon returns 404 instead: that is the
preserved-preview "what changed" view and must not fall back to another track.
"""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from fastapi import HTTPException
from psycopg.rows import dict_row

from api.db import get_pool
from api.schemas.forecast import ForecastRangeEntry, ForecastRangeResponse
from api.services.system_lambda import (
    forecast_system_lambda,
    persisted_system_lambdas_by_ct_hour,
    settled_system_lambdas,
)
from api.services.time import coerce_utc


def _round_congestion(value: float | None) -> float | None:
    if value is None:
        return None
    return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def forecast_range(
    run_id: str | None,
    start: datetime | None,
    end: datetime | None,
    horizon: int | None,
) -> ForecastRangeResponse:
    """Return forecast congestion for a normalized optional interval."""
    with get_pool().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        # Resolve this feature's promoted run, independently of the SF-map run.
        if run_id is None:
            cur.execute("SELECT run_id FROM forecast_current WHERE layer = 'ercot'")
            row = cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=503,
                    detail="no forecast run is published yet (forecast_current is empty).",
                )
            run_id = row["run_id"]

        # Omitted horizon coalesces per (ts, SP), preferring final/t+1 over
        # preview/t+2.  Use the same clause for the default-window probe and
        # the main read so both select the same served track.
        hz_clause = "" if horizon is None else " AND horizon = %s"
        hz_args: tuple = () if horizon is None else (horizon,)
        if start is not None and end is not None:
            start_u, end_u = start, end
        else:
            # The landing view is the stored UTC span of the run's latest
            # delivery date, not a reconstructed Central operating day.  Reading
            # MIN/MAX keeps short or incomplete published days honest.
            cur.execute(
                f"""
                SELECT MIN(ts) AS lo, MAX(ts) AS hi
                FROM forecast_nodal
                WHERE run_id = %s{hz_clause} AND delivery_date = (
                    SELECT MAX(delivery_date)
                    FROM forecast_nodal WHERE run_id = %s{hz_clause}
                )
                GROUP BY delivery_date
                """,
                (run_id, *hz_args, run_id, *hz_args),
            )
            span = cur.fetchone()
            if span is None or span["lo"] is None:
                raise HTTPException(
                    status_code=404 if horizon is not None else 503,
                    detail=(
                        f"run_id={run_id}"
                        + (f" horizon={horizon}" if horizon is not None else "")
                        + " has no forecast_nodal rows to default a window from."
                    ),
                )
            start_u, end_u = coerce_utc(span["lo"]), coerce_utc(span["hi"])

        # DISTINCT ON keeps the lowest available horizon: final when present,
        # otherwise preview.  With an explicit horizon it is a harmless no-op.
        cur.execute(
            f"""
            SELECT DISTINCT ON (ts, settlement_point)
                   ts, settlement_point, point AS forecast_congestion,
                   delivery_date, horizon
            FROM forecast_nodal
            WHERE run_id = %s AND ts >= %s AND ts <= %s{hz_clause}
            ORDER BY ts, settlement_point, horizon ASC
            """,
            (run_id, start_u, end_u, *hz_args),
        )
        rows = cur.fetchall()
        # DAM lambda is the shared LMP reference for every forecast hour.
        lam_by_ts_raw = settled_system_lambdas(cur, start_u, end_u)
        unsettled = {
            coerce_utc(row["ts"])
            for row in rows
            if coerce_utc(row["ts"]) not in lam_by_ts_raw
        }
        # Only query the persistence curve when an unsettled hour needs it.
        persisted_by_hour = persisted_system_lambdas_by_ct_hour(cur) if unsettled else {}

    if not rows:
        raise HTTPException(
            status_code=404 if horizon is not None else 503,
            detail=(
                f"no forecast_nodal rows for run_id={run_id}"
                + (f" horizon={horizon}" if horizon is not None else "")
                + f" in window {start_u} .. {end_u}. The served forecast run has no hours here."
            ),
        )

    # Each row of a delivery date carries its coalesced horizon provenance.
    horizons: dict[str, int] = {}
    # Keep a shared index across the entire response. Missing SPs remain null
    # at their index rather than changing positions between intervals.
    sp_ids = sorted({str(row["settlement_point"]) for row in rows})
    sp_index = {sp_id: index for index, sp_id in enumerate(sp_ids)}
    by_ts: dict[datetime, ForecastRangeEntry] = {}
    for row in rows:
        ts = coerce_utc(row["ts"])
        horizons[row["delivery_date"].isoformat()] = int(row["horizon"])
        entry = by_ts.get(ts)
        if entry is None:
            system_lambda, lambda_source = forecast_system_lambda(
                ts, lam_by_ts_raw, persisted_by_hour
            )
            entry = ForecastRangeEntry(
                interval_ts=ts,
                system_lambda=system_lambda,
                lambda_source=lambda_source,
                congestion=[None] * len(sp_ids),
            )
            by_ts[ts] = entry
        entry.congestion[sp_index[str(row["settlement_point"])]] = _round_congestion(
            row["forecast_congestion"]
        )

    entries = [by_ts[ts] for ts in sorted(by_ts)]
    return ForecastRangeResponse(
        start=start_u,
        end=end_u,
        run_id=run_id,
        count=len(entries),
        sp_ids=sp_ids,
        entries=entries,
        horizons=horizons,
    )
