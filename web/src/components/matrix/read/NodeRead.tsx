/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AnalysisNodeResponse } from "../../../api/types";
import { getAnalysisNode, getCachedAnalysisNode } from "../../../api/analysisNode";
import MiniMap from "../../map/MiniMap";
import { mapLinkTo } from "../../../lib/mapLinks";
import { marketValue, percent, zoneLabel } from "../../../lib/format";
import { formatCT } from "../../../lib/time";
import { Fact } from "../../detail/Fact";
import { DetailSummary } from "./DetailSummary";
import { DriverTable } from "./DriverTable";
import type { NodeSort, NodeSortKey } from "./sort";

export function NodeRead({
  point,
  meta,
  timestamp,
  deliveryDate,
  routeSearch,
  sort,
  onToggleSort,
}: {
  point: string;
  meta: {
    type: string | null;
    zone: string | null;
    lat: number | null;
    lon: number | null;
  } | null;
  timestamp: Date | null;
  deliveryDate: string | null;
  routeSearch: string;
  sort: NodeSort;
  onToggleSort: (key: NodeSortKey) => void;
}) {
  const [node, setNode] = useState<AnalysisNodeResponse | null>(null);
  const [dam, setDam] = useState<AnalysisNodeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  const nodeLat = meta?.lat;
  const nodeLon = meta?.lon;
  const nodeLocation = useMemo(() =>
    nodeLat != null && nodeLon != null
      ? { lat: nodeLat, lng: nodeLon }
      : null,
    [nodeLat, nodeLon]
  );

  useEffect(() => {
    if (!timestamp || !deliveryDate) {
      setNode(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const id = ++requestId.current;
    const hour = timestamp.toISOString();
    void getAnalysisNode(point, deliveryDate, hour, "realized", controller.signal).then(
      (response) => { if (!controller.signal.aborted) setDam(response); },
      () => { if (!controller.signal.aborted) setDam(null); },
    );
    const cached = getCachedAnalysisNode(
      point, deliveryDate, hour, "predicted", true
    );
    if (cached) {
      setNode(cached);
      setLoading(false);
      return () => controller.abort();
    }
    setNode((current) =>
      current?.available && current.settlement_point === point &&
      current.delivery_date === deliveryDate
        ? current
        : null
    );
    setLoading(true);
    getAnalysisNode(
      point,
      deliveryDate,
      hour,
      "predicted",
      controller.signal,
      true
    )
      .then((response) => {
        if (!controller.signal.aborted && id === requestId.current) setNode(response);
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === "AbortError") return;
        if (id === requestId.current) setNode(null);
      })
      .finally(() => {
        if (id === requestId.current) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [point, deliveryDate, timestamp]);

  const mapHref = mapLinkTo({ kind: "sp", value: point }, routeSearch);
  const terms = node?.available ? node.terms ?? [] : [];
  const structuralTerms = node?.available ? node.structural_terms ?? [] : [];
  // One table over the full nonzero-SF set when we have it (it is the superset
  // that includes the drivers), else the drivers alone.
  const tableTerms = structuralTerms.length > 0 ? structuralTerms : terms;
  const market = node?.available ? node.market_state : null;
  const esspMembers = node?.essp_member_count ?? 0;
  const isSelectedHour = node?.available && node.settlement_point === point &&
    node.hours?.[0] != null &&
    Date.parse(node.hours[0]) === timestamp?.getTime();
  const forecastAttribution = isSelectedHour ? node : null;
  const damAttribution = isSelectedHour && dam?.available &&
    dam.settlement_point === point && dam.run_id === node.run_id &&
    dam.horizon === node.horizon && dam.hours?.[0] === node.hours?.[0] ? dam : null;

  return (
    <>
      <div className="mrd__main" aria-busy={loading}>
        <header className="mrd__head">
          <span className="mrd__eyebrow">Settlement point</span>
          <div className="mrd__heading">
            <h2 className="mrd__title">{point}</h2>
            <span className="mrd__meta">
              Zone {zoneLabel(meta?.zone ?? null)} · {meta?.type ?? "—"}
            </span>
          </div>
        </header>
        {node?.available && (
          <div style={{ opacity: loading ? 0.55 : 1 }}>
            <DetailSummary
              hourly={
                <>
                  <Fact label="Interval" value={timestamp ? formatCT(timestamp, "MMM d HH:mm zzz") : "—"} />
                  <Fact
                    label="Forecast Congestion"
                    value={marketValue(market?.forecast_congestion)}
                    numeric
                  />
                  <Fact
                    label="Realized Congestion"
                    value={marketValue(market?.realized_congestion)}
                    numeric
                  />
                  <Fact
                    label="Congestion Forecast Error"
                    value={marketValue(market?.forecast_error)}
                    numeric
                  />
                  <Fact
                    label="Forecast LMP"
                    value={marketValue(market?.forecast_lmp)}
                    numeric
                  />
                  <Fact
                    label="DAM LMP"
                    value={marketValue(market?.dam_lmp)}
                    numeric
                  />
                </>
              }
              secondaryTitle="Constraint attribution"
              secondary={
                <>
                  <Fact
                    label="Forecast μ attribution"
                    value={marketValue(forecastAttribution?.total)}
                    tooltip="For the selected hour, sum −(this node’s shift factor) × forecast shadow price across all modeled constraints. This should match Forecast Congestion."
                    numeric
                  />
                  <Fact
                    label="DAM μ attribution"
                    value={marketValue(damAttribution?.total)}
                    tooltip="DAM μ attribution uses modeled shift factors, so it can differ from realized congestion. For the selected hour, sum −(this node’s shift factor) × settled DAM shadow price across all modeled constraints. Constraints without a published price contribute zero."
                    numeric
                  />
                  <Fact
                    label="SF coverage"
                    value={damAttribution?.coverage == null ? "—" : percent(damAttribution.coverage)}
                    tooltip="Σ(−model SF × realized DAM μ) / realized congestion"
                    numeric
                  />
                  <Fact
                    label="Active drivers"
                    value={`${node.n_terms ?? terms.length}`}
                    tooltip="Number of constraints with nonzero forecast congestion contribution for the selected hour."
                    numeric
                  />
                  {esspMembers > 1 && <Fact label="ESSP members" value={`≈${esspMembers}`} numeric />}
                </>
              }
            />
          </div>
        )}

        {loading && !node && (
          <div className="mrd-loading">Loading node column…</div>
        )}
        {!loading && node && !node.available && (
          <div className="mrd-notice">
            No forecast artifact for this node on this delivery day.
          </div>
        )}
        {node?.available && tableTerms.length > 0 && (
          <div className="mrd-drivers">
            <span className="mrd-section-title">
              Drivers &amp; exposure{" "}
              <em>
                {`${node.structural_n_terms ?? tableTerms.length} constraints · forecast −SF·μ · sort any column`}
              </em>
            </span>
            <DriverTable terms={tableTerms} sort={sort} onToggleSort={onToggleSort} />
          </div>
        )}
      </div>
      <div className="mrd__map">
        <MiniMap
          mode="node"
          selectionKey={point}
          mapHref={mapHref}
          showTitle={false}
          nodeLocation={nodeLocation}
        />
      </div>
    </>
  );
}
