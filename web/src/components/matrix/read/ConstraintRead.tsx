import { useEffect, useMemo, useState } from "react";
import type {
  AnalysisConstraintRow,
  ConstraintReach,
} from "../../../api/types";
import { SignSplit } from "../../panels/ConstraintReach";
import { REACH_K } from "../../panels/constraintReachData";
import { fetchMapReach, REACH_THRESHOLD_OPTS } from "../../../api/client";
import MiniMap from "../../map/MiniMap";
import { mapLinkTo } from "../../../lib/mapLinks";
import { constraintName, marketValue, usd, zoneLabel } from "../../../lib/format";
import { Fact } from "../../detail/Fact";
import { ConstraintHours, DamResult } from "./ConstraintHours";
import { dailyDamSummary } from "./constraintHourValues";
import { useSharedExplorer } from "../../../hooks/sharedExplorerContext";
import { ctInputToUtc, deliveryDateCT, formatCT } from "../../../lib/time";
import { DetailSummary } from "./DetailSummary";
import { MemberLobe } from "./MemberLobe";

// The reach the footprint map draws: members past the display threshold, capped
// at REACH_K.
function footprintReach(reach: ConstraintReach | null) {
  if (!reach) return reach;
  const floor = Math.max(
    (REACH_THRESHOLD_OPTS.minFrac ?? 0) * (reach.max_abs_sf ?? 0),
    REACH_THRESHOLD_OPTS.absFloor ?? 0
  );
  return {
    ...reach,
    sps: reach.sps.filter((sp) => Math.abs(sp.sf) >= floor).slice(0, REACH_K),
  };
}

export function ConstraintRead({
  selectionKey,
  row,
  timestamp,
  routeSearch,
}: {
  selectionKey: string;
  row: AnalysisConstraintRow | null;
  timestamp: Date | null;
  routeSearch: string;
}) {
  const { session: { timestamps, setCurrentIndex } } = useSharedExplorer();
  const day = timestamp ? deliveryDateCT(timestamp) : null;
  const requestKey = day ? `${day}|${selectionKey}` : null;
  const [result, setResult] = useState<{
    key: string;
    reach: ConstraintReach | null;
  } | null>(null);
  // Clear the previous pair or day's data immediately when the request key changes.
  const reach = result?.key === requestKey ? result?.reach ?? null : null;
  const loading = requestKey != null && result?.key !== requestKey;

  useEffect(() => {
    if (!day || !requestKey) return;
    // CT midnight keeps the request stable during same-day scrubbing.
    // The cleanup ignores late responses without canceling the shared cache request.
    let live = true;
    void fetchMapReach(selectionKey, {
      full: true,
      minFrac: 0,
      hourly: true,
      t: ctInputToUtc(`${day}T00:00`),
    }).then(
      (reach) => { if (live) setResult({ key: requestKey, reach }); },
      () => { if (live) setResult({ key: requestKey, reach: null }); },
    );
    return () => { live = false; };
  }, [day, requestKey, selectionKey]);

  const series = reach?.hourly;
  const hasForecast = series?.hours.some((hour) => hour.forecast_mu != null);
  const selected = series?.hours.find((hour) => Date.parse(hour.ts) === timestamp?.getTime());
  const damDay = series ? dailyDamSummary(series.hours) : null;
  const forecastError = selected?.dam_status === "bound" &&
    selected.forecast_mu != null && selected.dam_mu != null
    ? selected.forecast_mu - selected.dam_mu
    : null;
  const name = constraintName(selectionKey);
  const contingency = selectionKey.includes("|")
    ? selectionKey.split("|")[1]
    : null;
  const mapHref = mapLinkTo(
    { kind: "constraint", value: selectionKey },
    routeSearch
  );

  const sps = reach?.sps ?? [];
  const mapReach = useMemo(() => footprintReach(reach), [reach]);
  const negativeLobe = sps
    .filter((sp) => sp.sf < 0)
    .sort((a, b) => a.sf - b.sf);
  const positiveLobe = sps
    .filter((sp) => sp.sf > 0)
    .sort((a, b) => b.sf - a.sf);
  const located = sps.filter((sp) => sp.sf !== 0 && sp.lat != null && sp.lon != null).length;

  return (
    <>
      <div className="mrd__main" aria-busy={loading}>
        <header className="mrd__head">
          <span className="mrd__eyebrow">Constraint</span>
          <div className="mrd__heading">
            <h2 className="mrd__title">
              {name}
              {contingency && (
                <span className="mrd__contingency"> {contingency}</span>
              )}
            </h2>
            <span className="mrd__meta">
              Zone {zoneLabel(row?.zone ?? null)} · {row?.kv_max == null ? "—" : Math.round(row.kv_max)} kV
            </span>
          </div>
        </header>

        <DetailSummary
          hourly={
            <>
              <Fact label="Interval" value={timestamp ? formatCT(timestamp, "MMM d HH:mm zzz") : "—"} />
              <Fact label="Forecast μ" value={marketValue(selected?.forecast_mu)} numeric />
              <Fact label="ERCOT DAM μ (settled)" value={<DamResult hour={selected} />} numeric />
              <Fact
                label="Forecast Error"
                value={marketValue(forecastError)}
                numeric
              />
            </>
          }
          secondaryTitle="Delivery Day"
          secondary={
            <>
              <Fact label="Forecast μ rank" value={reach?.daily_mu_rank ?? "—"} numeric />
              <Fact
                label="Forecast Σμ"
                value={reach?.daily_mu_sum == null ? "—" : `${usd(reach.daily_mu_sum, 2)}/MW`}
                numeric
              />
              <Fact
                label="DAM settled Σμ"
                value={damDay ? `${usd(damDay.total, 2)}/MW` : "—"}
                tooltip="The Brief ranks settled constraints by the sum of absolute published DAM shadow prices for the full Central Time delivery day."
                numeric
              />
              <Fact
                label="Hours with nonzero forecast μ"
                value={series && hasForecast ? `${reach?.binding_hours ?? 0} / ${series.hours.length}` : "—"}
                numeric
              />
              <Fact
                label="Hours with nonzero DAM μ"
                value={series && damDay ? `${damDay.pricedHours} / ${series.hours.length}` : "—"}
                tooltip="Counts nonzero published DAM shadow prices across the full Central Time delivery day."
                numeric
              />
            </>
          }
        />

        <section className="mrd-hourly" aria-labelledby="matrix-hourly-shadow-price">
          <h3 id="matrix-hourly-shadow-price" className="mrd-section-title">Hourly Shadow Price</h3>
          {series && hasForecast ? (
            <ConstraintHours
              series={series}
              timestamp={timestamp}
              timestamps={timestamps}
              setCurrentIndex={setCurrentIndex}
            />
          ) : (
            <p className="mrd-hours__note" role="status">
              {series && "No forecast data for this delivery day"}
              {!series && (loading ? "Loading hourly results…" : "Hourly results unavailable")}
            </p>
          )}
        </section>

        <div className="mrd-reach">
          <h3 className="mrd-section-title">
            Grid reach{" "}
            {reach && (
              <em>
                · {located} located{reach.truncated ? " · truncated" : ""}
              </em>
            )}
          </h3>
          <div className="mrd-constraint__facts">
            <Fact label="Peak |SF|" value={reach?.max_abs_sf?.toFixed(3) ?? "—"} />
            <Fact label="Negative" value={reach?.negative_members ?? "—"} />
            <Fact label="Positive" value={reach?.positive_members ?? "—"} />
            <Fact label="Zero" value={reach?.zero_members ?? "—"} />
          </div>
          <div className="mrd-reach__dipole">
            <SignSplit negative={negativeLobe.length} positive={positiveLobe.length} />
          </div>
          {loading && !reach ? (
            <div className="cr-mem-msg">loading members…</div>
          ) : (
            <div className="mrd-lobes">
              <MemberLobe title="SF < 0" members={negativeLobe} />
              <MemberLobe title="SF > 0" members={positiveLobe} />
            </div>
          )}
        </div>
      </div>
      <div className="mrd__map">
        <MiniMap
          mode="constraint"
          selectionKey={selectionKey}
          mapHref={mapHref}
          showTitle={false}
          t={timestamp ?? undefined}
          reach={mapReach}
          reachLoading={loading}
        />
      </div>
    </>
  );
}
