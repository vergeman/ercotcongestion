"""Day-aware Map click-detail response assembly."""

from __future__ import annotations

from datetime import date, datetime
from functools import partial
from math import isfinite
from typing import Callable, Literal

import pandas as pd
from psycopg.rows import dict_row

from compute.projection.codecs import SfMuArtifact, node_contributions
from compute.sf_map.model.fit import SF_ABS_CAP
from compute.time import ct_day_bounds
from api.db import get_pool
from api.schemas.map import (
    ConstraintReach, ConstraintReachDay, ConstraintReachHour, ConstraintReachHourly,
    ExposuresResponse, ReachSp, SpExposure,
)
from api.services.sf_artifacts import (
    coerce_utc, delivery_date_for, load_daily_artifact, resolve_daily_horizon,
)
from . import common

Coordinates = Callable[[], dict[str, tuple[float, float]]]
Metadata = Callable[[], dict[str, tuple[str | None, str | None]]]


def _absent_sp_reason(cur, run_id: str, day, sp: str) -> str:
    """Distinguish an out-of-service point from one omitted by the fit."""
    cur.execute(
        "SELECT count(*) FILTER (WHERE settlement_point = %s) AS sp_rows, count(*) AS day_rows FROM forecast_nodal WHERE run_id = %s AND delivery_date = %s",
        (sp, run_id, day),
    )
    row = cur.fetchone() or {}
    return (
        "sp_not_in_service"
        if row.get("day_rows") and not row.get("sp_rows")
        else "sp_not_in_fit"
    )


def exposures(
    sp: str,
    k: int,
    t: datetime | None,
    rank: Literal["contribution", "sf"],
    *,
    coordinates: Coordinates,
    metadata: Metadata,
) -> ExposuresResponse:
    with get_pool().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        run_id, day, artifact = common.click_artifact(cur, t)
        if artifact is None:
            return ExposuresResponse(
                sp=sp,
                run_id=run_id,
                window_start=t,
                window_end=t,
                k=k,
                rank=rank,
                available=False,
                unavailable_reason="artifact_missing",
                exposures=[],
            )
        window_start, window_end = common.artifact_window(artifact)
        if not common.interval_in_artifact(artifact, t):
            return ExposuresResponse(
                sp=sp,
                run_id=run_id,
                window_start=window_start,
                window_end=window_end,
                k=k,
                rank=rank,
                available=False,
                unavailable_reason="interval_not_in_artifact",
                exposures=[],
            )
        if sp not in artifact.SF.columns:
            # An empty exposure list means "in the fit, bound nothing"; preserve
            # the distinct unavailable reason for points absent from this day.
            return ExposuresResponse(
                sp=sp,
                run_id=run_id,
                window_start=window_start,
                window_end=window_end,
                k=k,
                rank=rank,
                available=False,
                unavailable_reason=_absent_sp_reason(cur, run_id, day, sp),
                exposures=[],
            )
        column = artifact.SF[sp]
        # Stable, unsigned headline across both ranking modes and any k.
        node_max = float(column.abs().max())
        node_gross_total = None
        if rank == "contribution":
            mu = common.hour_mu(artifact, t).reindex(artifact.SF.index).fillna(0.0)
            # Shared with /analysis/node to keep the two decompositions aligned.
            contributions = node_contributions(artifact, sp, mu)
            # Quiet constraints are not drivers and should not merely sort last.
            contributions = contributions[contributions != 0.0]
            # Gross magnitude is cancellation-safe for a bounded UI share.
            node_gross_total = float(contributions.abs().sum())
            ordered = contributions.abs().sort_values(ascending=False).index[:k]
        else:
            mu = contributions = None
            ordered = column.abs().sort_values(ascending=False).index[:k]
        geo = common.geo_metadata(cur, [str(key) for key in ordered])
        rows = [
            SpExposure(
                constraint_key=str(key),
                ctype=(geo.get(str(key)) or {}).get("ctype"),
                sf=float(column.loc[key]),
                sf_clipped=abs(float(column.loc[key])) >= SF_ABS_CAP,
                mu=None if mu is None else float(mu.loc[key]),
                contribution=(
                    None if contributions is None else float(contributions.loc[key])
                ),
                max_abs_sf=float(artifact.SF.loc[key].abs().max()),
                binding_hours=int((artifact.E_mu[key].abs() > 0).sum()),
            )
            for key in ordered
        ]
    return ExposuresResponse(
        sp=sp,
        run_id=run_id,
        window_start=window_start,
        window_end=window_end,
        k=k,
        rank=rank,
        node_max_abs_sf=node_max,
        node_gross_total=node_gross_total,
        exposures=rows,
    )


def _reach_day(
    cur, constraint: str, run_id: str, day: date, horizon: int | None,
    artifact: SfMuArtifact | None,
) -> ConstraintReachDay:
    """Align saved model values and sparse DAM records to the requested delivery day."""
    start, end = ct_day_bounds(day)
    hours = pd.date_range(start, end, freq="h", inclusive="left")
    # Check whether ERCOT published a price for any constraint that hour. Keep the
    # selected constraint and contingency's own record, even if it has no price.
    cur.execute(
        "SELECT DISTINCT ON (interval_ts) interval_ts, is_pair, shadow_price, "
        "bool_or(shadow_price IS NOT NULL) OVER (PARTITION BY interval_ts) AS covered "
        "FROM (SELECT interval_ts, constraint_name, contingency_name, dst_flag, shadow_price, "
        "btrim(constraint_name) || '|' || btrim(contingency_name) = %s AS is_pair "
        "FROM ercot_dam_shadow_prices WHERE interval_ts = ANY(%s)) AS dam "
        "ORDER BY interval_ts, is_pair DESC, constraint_name, contingency_name, dst_flag",
        (constraint, list(hours.to_pydatetime())),
    )
    dam = {row["interval_ts"]: row for row in cur.fetchall()}

    def values(frame: pd.DataFrame | None) -> dict:
        if frame is None or constraint not in frame:
            return {}
        return {
            ts: float(value)
            for ts, value in frame[constraint].items()
            if isfinite(value)
        }

    forecast = values(artifact.E_mu) if artifact else {}
    probability = values(artifact.p_bind) if artifact else {}
    severity = values(artifact.mu_gbm) if artifact else {}
    if artifact and artifact.p_bind is not None and artifact.mu_gbm is not None:
        # The saved forecast uses zero for hours the model skipped. Show a gap
        # if both the binding probability and the price if bound are missing.
        forecast = {ts: mu for ts, mu in forecast.items() if ts in probability or ts in severity}

    rows = []
    for ts in hours:
        record = dam.get(ts)
        price = record["shadow_price"] if record and record["is_pair"] else None
        # Matrix's ERCOT Binding row shows "Did not bind" if ERCOT published
        # other prices that hour and left out this constraint and contingency.
        # If ERCOT listed them without a price, the result is unavailable.
        rows.append(ConstraintReachHour(
            ts=ts,
            forecast_mu=forecast.get(ts),
            p_bind=probability.get(ts),
            mu_gbm=severity.get(ts),
            dam_mu=float(price) if price is not None else None,
            dam_status=(
                "bound" if price is not None and price != 0
                else "did_not_bind" if record and record["covered"] and
                (not record["is_pair"] or price == 0)
                else "unavailable"
            ),
        ))
    return ConstraintReachDay(
        delivery_date=day, run_id=run_id, horizon=horizon if artifact else None,
        binding_threshold=artifact.binding_threshold if artifact else None,
        hours=rows,
    )


def reach(
    constraint: str,
    k: int,
    t: datetime | None,
    full: bool,
    min_frac: float,
    abs_floor: float,
    *,
    hourly: bool = False,
    coordinates: Coordinates,
    metadata: Metadata,
) -> ConstraintReach:
    with get_pool().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        series = None
        response = ConstraintReach
        if hourly and t is not None:
            run_id, day = common.forecast_run_id(cur), delivery_date_for(t)
            horizon = resolve_daily_horizon(cur, run_id, day)
            artifact = (
                load_daily_artifact(cur, run_id, day, horizon)
                if horizon is not None else None
            )
            # Build the series before the fallback, which supplies grid reach only.
            series = _reach_day(cur, constraint, run_id, day, horizon, artifact)
            response = partial(ConstraintReachHourly, hourly=series)
        else:
            run_id, day, artifact = common.click_artifact(cur, t)
        basis = "artifact"
        if artifact is None:
            # Borrow reach only when the entire artifact is missing. A present
            # artifact defines which constraints are represented that day.
            fallback_day = common.nearest_past_artifact_day(cur, run_id, day)
            if fallback_day is not None:
                artifact, basis = (
                    load_daily_artifact(cur, run_id, fallback_day),
                    "nearest_past",
                )
            if artifact is None:
                return response(
                    constraint_key=constraint,
                    run_id=run_id,
                    window_start=t,
                    window_end=t,
                    k=k,
                    available=False,
                    unavailable_reason="artifact_missing",
                    sps=[],
                )
        window_start, window_end = common.artifact_window(artifact)
        geo = common.geo_metadata(cur, [constraint]).get(constraint) or {}
        # Ordinary requests require cursor-hour coverage. Hourly requests can
        # report gaps and still serve the day's structural reach.
        unavailable = (
            "interval_not_in_artifact"
            if series is None and basis == "artifact" and not common.interval_in_artifact(artifact, t)
            else (
                "constraint_not_in_artifact"
                if constraint not in artifact.SF.index
                else None
            )
        )
        if unavailable:
            return response(
                constraint_key=constraint,
                ctype=geo.get("ctype"),
                run_id=run_id,
                window_start=window_start,
                window_end=window_end,
                k=k,
                n_rail=geo.get("n_rail"),
                peak_offrail=geo.get("peak_offrail"),
                available=False,
                unavailable_reason=unavailable,
                sps=[],
            )
        row = artifact.SF.loc[constraint]
        # Geo supplies shape fields; these daily magnitudes must come from the
        # selected artifact so they match /matrix/frame.
        max_abs_sf = float(row.abs().max())
        shadow_price = dam_mu = forecast_error = None
        binding_hours = daily_rank = daily_sum = None
        if series is not None and t is not None:
            selected = next((hour for hour in series.hours if hour.ts == coerce_utc(t)), None)
            if selected is not None:
                shadow_price, dam_mu = selected.forecast_mu, selected.dam_mu
                if selected.dam_status == "bound" and shadow_price is not None and dam_mu is not None:
                    forecast_error = shadow_price - dam_mu
            prices = [hour.forecast_mu for hour in series.hours if hour.forecast_mu is not None]
            if prices:
                binding_hours = sum(price != 0 for price in prices)
                daily_sum = sum(abs(price) for price in prices)
        elif t is not None and basis == "artifact":
            shadow_price = float(artifact.E_mu.loc[pd.Timestamp(coerce_utc(t)), constraint])
            cur.execute(
                "SELECT DISTINCT ON (interval_ts, constraint_name, contingency_name) shadow_price FROM ercot_dam_shadow_prices WHERE interval_ts = %s AND btrim(constraint_name) || '|' || btrim(contingency_name) = %s ORDER BY interval_ts, constraint_name, contingency_name, dst_flag ASC",
                (pd.Timestamp(coerce_utc(t)).to_pydatetime(), constraint),
            )
            dam_row = cur.fetchone()
            if dam_row is not None and dam_row["shadow_price"] is not None:
                dam_mu = float(dam_row["shadow_price"])
                forecast_error = shadow_price - dam_mu
        if series is None or daily_sum is not None:
            daily_mu = artifact.E_mu
            if series is not None:
                daily_mu = daily_mu.reindex([hour.ts for hour in series.hours])
            daily_mass = daily_mu.abs().sum(axis=0)
            daily_rank = int(
                daily_mass.sort_values(ascending=False, kind="stable").index.get_loc(constraint)
            ) + 1
            if series is None:
                binding_hours = int((daily_mu[constraint].abs() > 0).sum())
                daily_sum = float(daily_mass.loc[constraint])
        # Relative and absolute floors prevent weak fits from padding the reach
        # with a long noise tail.
        floor = max(min_frac * max_abs_sf if max_abs_sf else 0.0, abs_floor)
        members = row[row != 0.0] if series is not None else row
        ranked = members[members.abs() >= floor].sort_values(
            key=lambda values: values.abs(), ascending=False
        )
        truncated = not full and len(ranked) > k
        if not full:
            ranked = ranked.iloc[:k]
        coords, metadata_rows = coordinates(), metadata()
        sps = [
            ReachSp(
                settlement_point=str(name),
                sf=float(sf),
                lat=coords.get(str(name), (None, None))[0],
                lon=coords.get(str(name), (None, None))[1],
                settlement_point_type=metadata_rows.get(str(name), (None, None))[0],
                load_zone=metadata_rows.get(str(name), (None, None))[1],
            )
            for name, sf in ranked.items()
        ]
    return response(
        constraint_key=constraint,
        ctype=geo.get("ctype"),
        run_id=run_id,
        window_start=window_start,
        window_end=window_end,
        k=k,
        max_abs_sf=max_abs_sf,
        n_rail=geo.get("n_rail"),
        peak_offrail=geo.get("peak_offrail"),
        binding_hours=binding_hours,
        shadow_price=shadow_price,
        dam_mu=dam_mu,
        forecast_error=forecast_error,
        daily_mu_rank=daily_rank,
        daily_mu_sum=daily_sum,
        negative_members=int((row < 0.0).sum()),
        positive_members=int((row > 0.0).sum()),
        **({"zero_members": int((row == 0.0).sum())} if series is not None else {}),
        available=bool(sps),
        basis=basis,
        truncated=truncated,
        sps=sps,
    )
