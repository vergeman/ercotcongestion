import { useMemo } from "react";
import type { MapOverview } from "../../api/types";
import { localCongestionExtremeThresholds } from "../../lib/colors";
import GridMap from "../../components/map/GridMap";
import Legend from "../../components/map/Legend";
import DetailCard from "../../components/map/DetailCard";
import { MapPaneBadge } from "./MapPaneBadge";
import type { MapPaneConfig, MapPaneInteractions, PaneBadge } from "./mapPaneTypes";

interface MapPaneProps {
  config: MapPaneConfig;
  interactions: MapPaneInteractions;
  points: GeoJSON.FeatureCollection | null;
  overview: MapOverview | null;
  showConstraints: boolean;
  constraintsToggle?: { checked: boolean; onChange: (v: boolean) => void };
  cursorTs: Date | undefined;
  badge: PaneBadge;
  isMobile: boolean;
}

/** Shared map presentation; config supplies each view's data and provenance. */
export function MapPane({
  config, interactions: ix, points, overview, showConstraints,
  constraintsToggle, cursorTs, badge, isMobile,
}: MapPaneProps) {
  const hasOverlay = showConstraints && !!overview?.constraints.length;
  const { dataMode, rows, view } = config;
  const congestionExtremes = useMemo(
    () => dataMode === "congestion" && view !== "error"
      ? localCongestionExtremeThresholds(rows.map((row) => row.congestion))
      : null,
    [dataMode, rows, view]
  );
  return (
    <>
      <GridMap
        points={points}
        rows={config.rows}
        dataMode={config.dataMode}
        lmpStats={config.lmpStats}
        mcStats={config.mcStats}
        onMapClick={ix.onMapBackgroundClick}
        selectedSpId={ix.pinnedSp?.spId ?? null}
        side={config.side}
        onSpHover={ix.onSpHover}
        onSpClick={ix.onSpClick}
        onMapReady={ix.onMapReady}
        showConstraints={showConstraints}
        reach={ix.reach}
        overview={overview}
        isolatedConstraint={ix.effectiveConstraintId}
        onIsolateConstraint={ix.onIsolateConstraint}
        onConstraintPreview={ix.onConstraintPreview}
        onConstraintSelect={ix.onConstraintSelect}
        focusReach={ix.focusReach}
        ringedSpId={isMobile ? null : ix.hoveredMemberSp}
        forecastError={config.view === "error"}
        congestionExtremes={congestionExtremes}
        tapOnly={isMobile}
      />
      <MapPaneBadge
        cursorLabel={badge.cursorLabel}
        nodeCount={badge.nodeCount}
        emptyTopology={badge.emptyTopology}
        label={config.label}
        view={config.view}
        dataMode={config.dataMode}
        litCount={config.litCount}
        litNoun={config.litNoun}
        litHint={config.litHint}
      >
        {config.previewBadge && (
          <span className="pane-badge__preview" role="status">
            Preview — refreshes at noon CT
          </span>
        )}
      </MapPaneBadge>
      <Legend
        dataMode={config.dataMode}
        rows={config.rows}
        lmpStats={config.lmpStats}
        mcStats={config.mcStats}
        forecastError={config.view === "error"}
        congestionExtremes={congestionExtremes}
        constraintOverlay={hasOverlay}
        overviewTypes={hasOverlay}
        constraintsToggle={constraintsToggle}
        lambdaIndicative={config.lambdaIndicative}
        titleOverride={config.titleOverride}
        signLabels={config.signLabels}
        barGradientOverride={config.barGradientOverride}
      />
      <DetailCard
        hoveredSp={ix.hoveredSp}
        pinnedSp={ix.pinnedSp}
        valueMode={config.valueMode}
        exposures={ix.exposures}
        exposuresLoading={ix.exposuresLoading}
        cursorTs={cursorTs}
        reach={ix.reach}
        onClose={ix.onClearPinned}
        onCloseReach={ix.onCloseReach}
        onSelectConstraint={ix.onConstraintSelect}
        onHoverConstraint={isMobile ? undefined : ix.onHoverConstraint}
        onHoverMember={isMobile ? undefined : ix.onHoverMember}
        onSelectMember={ix.onSelectMember}
        reachValueMode={config.valueMode}
        mobile={isMobile}
      />
    </>
  );
}
