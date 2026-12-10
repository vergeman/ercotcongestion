import { useMemo } from "react";
import { cssVar, useTheme } from "../../lib/theme";
import { formatDollar } from "../../lib/format";
import Tooltip from "../ui/Tooltip";
import type { SpRow, MapDataMode } from "../../api/types";
import {
  normalizeLmp,
  localExtremeThreshold,
  EXTREME_PRICE_THRESHOLD,
  LMP_BUCKET_EDGES,
  lmpBucketIndex,
  CONGESTION_BUCKET_EDGES,
  FORECAST_ERROR_SCALE_CONTROLS,
  congestionBucketIndex,
  normalizeCongestion,
  normalizeForecastError,
  congestionAlarmColor,
  congestionColor,
  congestionMapHaloColor,
  congestionMapGradientCss,
  lmpMapColor,
  lmpGradientCss,
  type LmpStats,
  type CongestionStats,
  type CongestionExtremeThresholds,
} from "../../lib/colors";

interface Props {
  dataMode: MapDataMode;
  rows: SpRow[];
  lmpStats: LmpStats | null;
  mcStats: CongestionStats | null;
  forecastError?: boolean;
  congestionExtremes: CongestionExtremeThresholds | null;
  // Forecast-error palette options.
  titleOverride?: string;
  signLabels?: { neg: string; pos: string };
  barGradientOverride?: string;
  constraintOverlay?: boolean;
  // Show the GTC, transmission, and radial mark key.
  overviewTypes?: boolean;
  constraintsToggle?: { checked: boolean; onChange: (v: boolean) => void };
  // Mark forecast LMPs that use the prior system price.
  lambdaIndicative?: boolean;
}

// Constraint mark types used by the overview.
const OVERVIEW_TYPES: {
  label: string;
  mark: "region" | "corridor" | "point";
  token: string;
}[] = [
  { label: "GTC / interface — region", mark: "region", token: "--sf-gtc" },
  {
    label: "Transmission — corridor",
    mark: "corridor",
    token: "--sf-transmission",
  },
  { label: "Radial — point", mark: "point", token: "--sf-radial" },
];

function TypeMark({
  mark,
  color,
}: {
  mark: "region" | "corridor" | "point";
  color: string;
}) {
  return (
    <svg width="18" height="12" className="legend__type-svg" aria-hidden="true">
      {mark === "region" && (
        <g stroke={color} strokeLinecap="round">
          <path d="M1 6h16" strokeWidth="1.2" strokeDasharray="2 2" opacity=".7" />
          <path d="M6 3v6m6-6v6" strokeWidth="2" opacity=".9" />
        </g>
      )}
      {mark === "corridor" && (
        <g style={{ opacity: "var(--sf-line-opacity)" }}>
          <line x1="2" y1="6" x2="16" y2="6" stroke={color} strokeWidth="2" />
          <circle cx="2" cy="6" r="2" fill={color} />
          <circle cx="16" cy="6" r="2" fill={color} />
        </g>
      )}
      {mark === "point" && (
        <>
          <circle cx="9" cy="6" r="4" fill="none" stroke={cssVar("--sf-radial-halo")} strokeWidth="4" />
          <circle cx="9" cy="6" r="4" fill="none" stroke={color} strokeWidth="2" />
        </>
      )}
    </svg>
  );
}

function AggregateMark({ label }: { label: "H" | "Z" }) {
  return (
    <span className="legend__aggregate-mark-box" aria-hidden="true">
      <span
        className={`legend__aggregate-mark legend__aggregate-mark--${label === "H" ? "hub" : "load-zone"} mono`}
      >
        <span className="legend__aggregate-mark-label">{label}</span>
      </span>
    </span>
  );
}

const HIST_BINS = 24;
// Leave room for a compact set of dollar ticks without turning the overlay into
// a side panel.
const BAR_W = 280;

type LegendTick = { value: number; pct: number };
type LegendDomain = { start: number; end: number };

function fixedLegend(
  ticks: number[], edges: readonly number[], position: (value: number) => number,
) {
  return {
    ticks: ticks.map((value) => ({ value, pct: position(value) })),
    edges: [0, ...edges.map(position), 100],
  };
}

const CONGESTION_LEGEND = fixedLegend(
  [-650, -100, -10, 0, 10, 100, 650],
  CONGESTION_BUCKET_EDGES,
  (value) => (normalizeCongestion(value) + 1) * 50,
);
const LMP_LEGEND = fixedLegend(
  [-100, 0, 10, 25, 100, 1000, 2500],
  LMP_BUCKET_EDGES,
  (value) => normalizeLmp(value) * 100,
);
const FORECAST_ERROR_ANCHORS = [
  ...FORECAST_ERROR_SCALE_CONTROLS.slice(1).map(([value]) => -value).reverse(),
  0,
  ...FORECAST_ERROR_SCALE_CONTROLS.map(([value]) => value),
];

function legendDomain(min: number, max: number): LegendDomain {
  const anchors = FORECAST_ERROR_ANCHORS;
  const start = [...anchors].reverse().find((value) => value <= min) ?? anchors[0];
  const end = anchors.find((value) => value >= max) ?? anchors[anchors.length - 1];
  return { start, end };
}

function errorPosition(value: number): number {
  return (normalizeForecastError(value) + 1) / 2;
}

function slicePosition(value: number, domainSlice: LegendDomain): number {
  const start = errorPosition(domainSlice.start);
  const end = errorPosition(domainSlice.end);
  const span = end - start;
  // The neutral congestion plateau intentionally shares one color position.
  if (Math.abs(span) < 1e-9) {
    return ((value - domainSlice.start) / (domainSlice.end - domainSlice.start || 1)) * 100;
  }
  return ((errorPosition(value) - start) / span) * 100;
}

function legendTicks(domainSlice: LegendDomain): LegendTick[] {
  const { start, end } = domainSlice;
  const anchors = FORECAST_ERROR_ANCHORS;
  const candidates = anchors.filter((value) => value >= start && value <= end);
  const extreme = start <= EXTREME_PRICE_THRESHOLD && end >= EXTREME_PRICE_THRESHOLD
    ? EXTREME_PRICE_THRESHOLD
    : null;
  const ordered = [start, end, 0, extreme]
    .filter((value): value is number => value != null && value >= start && value <= end)
    .concat(candidates.filter((value) => value !== start && value !== end && value !== 0 && value !== extreme)
      .sort((a, b) => Math.abs(a - (start + end) / 2) - Math.abs(b - (start + end) / 2)));
  const selected: number[] = [];
  const width = (value: number) => tickLabel(value, true).length * 7 + 6;
  const fits = (value: number) => {
    const center = (slicePosition(value, domainSlice) / 100) * BAR_W;
    const half = width(value) / 2;
    const left = value === start ? 0 : value === end ? BAR_W - width(value) : center - half;
    const right = left + width(value);
    return selected.every((other) => {
      const otherCenter = (slicePosition(other, domainSlice) / 100) * BAR_W;
      const otherLeft = other === start ? 0 : other === end ? BAR_W - width(other) : otherCenter - width(other) / 2;
      return right + 4 <= otherLeft || left >= otherLeft + width(other) + 4;
    });
  };
  for (const value of ordered) {
    if (selected.length === 5 || selected.includes(value) || !fits(value)) continue;
    selected.push(value);
  }
  selected.sort((a, b) => a - b);
  return selected.map((value) => ({ value, pct: slicePosition(value, domainSlice) }));
}

function tickLabel(value: number, signed: boolean): string {
  return signed && value > 0 ? `+${formatDollar(value)}` : formatDollar(value);
}

function priceTickLabel(value: number): string {
  const magnitude = Math.abs(value);
  const label = magnitude >= 1000 ? `${magnitude / 1000}k` : String(magnitude);
  return value < 0 ? `−${label}` : label;
}

function slicedErrorGradient({ start, end }: LegendDomain): string {
  if (start === end) return congestionColor(0);
  const values = [start, ...FORECAST_ERROR_ANCHORS.filter((value) => value > start && value < end), end];
  const stops = values.map((value) => {
    const color = congestionColor(normalizeForecastError(value));
    return `${color} ${slicePosition(value, { start, end })}%`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function fixedBinStyle(edges: number[], index: number, height: string) {
  const start = edges[index];
  const end = edges[index + 1];
  // Values on a color plateau share one position. Give those bins a visible stem.
  if (start === end) {
    const left = start === 0 ? "0" : start === 100 ? "calc(100% - 3px)" : `calc(${start}% - 1.5px)`;
    return { left, width: "3px", height };
  }
  const startInset = start === 0 && edges[index - 1] === 0 ? 3 : 0;
  const endInset = end === 100 && edges[index + 2] === 100 ? 3 : 0;
  return {
    left: startInset ? "3px" : `${start}%`,
    width: `calc(${end - start}% - ${1 + startInset + endInset}px)`,
    height,
  };
}

export default function Legend({
  dataMode,
  rows,
  lmpStats,
  mcStats,
  forecastError = false,
  congestionExtremes,
  titleOverride,
  signLabels,
  barGradientOverride,
  constraintOverlay = false,
  overviewTypes = false,
  constraintsToggle,
  lambdaIndicative = false,
}: Props) {
  const theme = useTheme();
  const isCongestion = dataMode === "congestion";
  const isLmp = dataMode === "lmp";
  const isPriceCongestion = isCongestion && !forecastError;

  const fixed = forecastError ? null : isLmp ? LMP_LEGEND : CONGESTION_LEGEND;
  const domainSlice = useMemo(
    () => forecastError && mcStats?.n ? legendDomain(mcStats.min, mcStats.max) : null,
    [forecastError, mcStats]
  );
  const ticks = useMemo(
    () => fixed?.ticks ?? (domainSlice ? legendTicks(domainSlice) : []),
    [domainSlice, fixed]
  );
  const hist = useMemo(() => {
    if (!rows.length || (!fixed && !domainSlice)) return null;
    const counts = new Array<number>(fixed ? fixed.edges.length - 1 : HIST_BINS).fill(0);
    for (const row of rows) {
      const value = isLmp ? row.spp : row.congestion;
      if (value == null || !Number.isFinite(value)) continue;
      const index = domainSlice
        ? Math.max(0, Math.min(HIST_BINS - 1, Math.floor(slicePosition(value, domainSlice) / 100 * HIST_BINS)))
        : isLmp ? lmpBucketIndex(value) : congestionBucketIndex(value);
      counts[index] += 1;
    }
    const peak = Math.max(...counts);
    return peak ? { counts, peak } : null;
  }, [rows, isLmp, fixed, domainSlice]);

  // The gradient is expressed in the same color space as the ticks and histogram.
  const barGradient =
    barGradientOverride ??
    (domainSlice && slicedErrorGradient(domainSlice)) ??
    (isPriceCongestion
      ? congestionMapGradientCss(theme)
      : isLmp
      ? lmpGradientCss(theme)
      : `linear-gradient(to right, ${congestionColor(-1)}, ${congestionColor(0)}, ${congestionColor(1)})`);

  // Title splits into a name (own line) and the quantity/equation (own line,
  // smaller). Built-ins carry both explicitly; an override is split on " · ".
  let titleName: string;
  let titleEq: string;
  if (titleOverride) {
    const dot = titleOverride.indexOf(" · ");
    titleName = dot >= 0 ? titleOverride.slice(0, dot) : titleOverride;
    titleEq = dot >= 0 ? titleOverride.slice(dot + 3) : "";
  } else if (isCongestion) {
    titleName = "Congestion";
    titleEq = "SPP − λ ($/MWh)";
  } else {
    titleName = "DAM SPP / LMP";
    titleEq = "($/MWh)";
  }
  const alarmThreshold = useMemo(
    () => congestionExtremes ? null : localExtremeThreshold(
      rows.map((row) => isCongestion ? row.congestion : row.spp),
      isCongestion
    ),
    [congestionExtremes, isCongestion, rows]
  );
  // Keep the halo key visible so the legend does not shift.
  const extremePrices = isPriceCongestion && mcStats && congestionExtremes
    ? [
        { color: congestionMapHaloColor(-1, theme), active: congestionExtremes.negative != null },
        { color: congestionMapHaloColor(1, theme), active: congestionExtremes.positive != null },
      ]
    : isCongestion && mcStats
    ? [{
        color: congestionAlarmColor(theme),
        active: alarmThreshold != null,
      }]
    : isLmp && lmpStats
    ? [{
        color: lmpMapColor(1, theme),
        active: alarmThreshold != null,
      }]
    : [];
  const extremePriceTip = isPriceCongestion
    ? `Blue marks the most negative 1% of negative congestion. Red marks the highest 1% of positive congestion. Each side activates when its cutoff magnitude reaches $${EXTREME_PRICE_THRESHOLD}/MWh.`
    : alarmThreshold != null
    ? `Highlights the highest-priced 1% of nodes at the current hour, only when their cutoff is at least $${EXTREME_PRICE_THRESHOLD}/MWh. The highlighted nodes may change as playback advances.`
    : `No local outlier halos at this hour. Halos highlight the highest-priced 1% of nodes only when their cutoff is at least $${EXTREME_PRICE_THRESHOLD}/MWh.`;

  return (
    <div className={`legend${fixed ? " legend--dollar-scale" : ""}`}>
      <div className="legend__title label">{titleName}</div>
      {titleEq && <div className="legend__eq label">{titleEq}</div>}
      {/* This hour uses the most recent settled system price. */}
      {isLmp && lambdaIndicative && (
        <div className="legend__indicative label">Indicative — persisted λ</div>
      )}

      {hist && (
        <div className={`legend__hist${fixed ? " legend__hist--fixed" : ""}`}>
          {hist.counts.map((count, index) => {
            const height = `${count / hist.peak * 100}%`;
            const style = fixed ? fixedBinStyle(fixed.edges, index, height) : { height };
            return <div key={index} className="legend__hist-bar" style={{ ...style, minHeight: count > 0 ? 1 : 0 }} />;
          })}
        </div>
      )}

      <div className="legend__bar" style={{ background: barGradient }} />

      {(fixed || mcStats) && (
        <div className={`legend__ticks${fixed ? " legend__ticks--fixed" : ""}`}>
          {fixed && ticks.map(({ value, pct }) => (
            <span
              key={`mark-${value}`}
              className="legend__tick-mark"
              style={{ left: `clamp(0px, ${pct}%, calc(100% - 1px))` }}
              aria-hidden="true"
            />
          ))}
          {ticks.map(({ value, pct }, index) => {
            const atStart = fixed ? index === 0 : pct === 0;
            const atEnd = fixed ? index === ticks.length - 1 : pct === 100;
            const edgeClass = atStart ? " legend__tick--start" : atEnd ? " legend__tick--end" : "";
            const style = atStart || atEnd ? undefined : { left: `${pct}%` };
            return (
              <span key={value} className={`label mono legend__tick${edgeClass}`} style={style}>
                {fixed ? priceTickLabel(value) : tickLabel(value, true)}
              </span>
            );
          })}
        </div>
      )}

      {forecastError && (
        <div className="legend__labels">
          <span className={mcStats ? "label" : "label mono"}>{mcStats ? signLabels?.neg : "—"}</span>
          <span className={mcStats ? "label" : "label mono"}>{mcStats ? signLabels?.pos : "—"}</span>
        </div>
      )}

      {extremePrices.length > 0 && (
        <Tooltip
          as="div"
          className="legend__alarm"
          tip={extremePriceTip}
        >
          {extremePrices.map(({ active, color }) => (
            <span
              key={color}
              aria-hidden="true"
              className={`legend__alarm-swatch${active ? "" : " legend__alarm-swatch--inactive"}`}
              style={{ backgroundColor: color }}
            />
          ))}
          <span className="label legend__alarm-text">Extreme 1% prices</span>
        </Tooltip>
      )}

      {/* Constraints-overlay control (0130): lives on the pane that draws it. */}
      {constraintsToggle && (
        <label className="legend__toggle">
          <input
            type="checkbox"
            checked={constraintsToggle.checked}
            onChange={(e) => constraintsToggle.onChange(e.target.checked)}
          />
          <span className="label legend__toggle-text">Constraints overlay</span>
        </label>
      )}

      <div className="legend__types">
        {overviewTypes &&
          OVERVIEW_TYPES.map((t) => (
            <div key={t.mark} className="legend__type-row">
              <TypeMark mark={t.mark} color={cssVar(t.token)} />
              <span className="label legend__type-text">{t.label}</span>
            </div>
          ))}
        <div className="legend__type-row">
          <AggregateMark label="H" />
          <span className="label legend__type-text">Hub</span>
        </div>
        <div className="legend__type-row">
          <AggregateMark label="Z" />
          <span className="label legend__type-text">Load zone</span>
        </div>
      </div>

      {constraintOverlay && !overviewTypes && (
        <div className="legend__overlay">
          <span className="legend__overlay-dot" />
          <span className="label legend__overlay-text">
            Constraints · size ∝ max |SF|
          </span>
        </div>
      )}

      <style>{`
        .legend {
          position: absolute;
          bottom: 88px;
          left: 12px;
          background: var(--bg-glass);
          border: 1px solid var(--border);
          border-radius: 4px;
          padding: 8px 10px;
          width: ${BAR_W + 20}px;
          backdrop-filter: blur(4px);
        }
        .legend--dollar-scale {
          width: 360px;
          max-width: calc(100% - 24px);
        }
        .legend__title {
          font-size: var(--fs-md);
          font-weight: 600;
          color: var(--text-primary);
          line-height: 1.25;
        }
        .legend__eq {
          margin-top: 3px;
          margin-bottom: 7px;
          font-size: var(--fs-label);
          color: var(--text-muted);
          line-height: 1.25;
        }
        .legend__indicative {
          margin-top: -3px;
          margin-bottom: 7px;
          font-size: var(--fs-label);
          color: var(--accent);
        }
        .legend__toggle {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-top: 9px;
          padding-top: 9px;
          border-top: 1px solid var(--border);
          cursor: pointer;
        }
        .legend__toggle-text {
          font-size: var(--fs-label);
          opacity: 0.85;
        }
        .legend__hist {
          height: 26px;
          width: 100%;
          display: flex;
          align-items: flex-end;
          gap: 1px;
          margin-bottom: 2px;
        }
        .legend__hist-bar {
          flex: 1;
          background: var(--text-muted, #64748b);
          opacity: 0.55;
        }
        .legend__hist--fixed {
          position: relative;
        }
        .legend__hist--fixed .legend__hist-bar {
          position: absolute;
          bottom: 0;
        }
        .legend__bar {
          height: 8px;
          width: 100%;
          border-radius: 4px;
          margin-bottom: 3px;
        }
        .legend__labels {
          display: flex;
          justify-content: space-between;
          width: 100%;
        }
        .legend__labels .label {
          font-size: var(--fs-body);
        }
        .legend__ticks {
          position: relative;
          width: 100%;
          height: 12px;
        }
        .legend__tick {
          position: absolute;
          top: 0;
          transform: translateX(-50%);
          font-size: var(--fs-label);
          opacity: 0.8;
          white-space: nowrap;
        }
        .legend__ticks--fixed .legend__tick {
          font-size: 10px;
        }
        .legend__ticks:not(.legend__ticks--fixed) .legend__tick::before {
          content: "";
          left: 50%;
          background: var(--text-muted);
        }
        .legend__tick::before,
        .legend__tick-mark {
          position: absolute;
          top: -6px;
          width: 1px;
          height: 4px;
        }
        .legend__tick-mark {
          background: color-mix(in srgb, var(--text-muted), var(--text-secondary) 40%);
          opacity: 0.85;
        }
        /* Keep endpoint labels inside the bar edges. */
        .legend__tick--start {
          left: 0;
          transform: none;
        }
        .legend__tick--end {
          left: auto;
          right: 0;
          transform: none;
        }
        .legend__ticks:not(.legend__ticks--fixed) .legend__tick--start::before {
          left: 0;
        }
        .legend__ticks:not(.legend__ticks--fixed) .legend__tick--end::before {
          left: auto;
          right: 0;
        }
        .legend__alarm {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-top: 7px;
          padding-top: 7px;
          border-top: 1px solid var(--border);
        }
        .legend__alarm-swatch {
          width: 11px;
          height: 11px;
          border-radius: 50%;
          border: 1px solid var(--map-aggregate-label);
          flex: 0 0 11px;
          /* Mirrors the map's extreme-price pulse (GridMap ALARM_PULSE_*): a
             1.4s raised-cosine fade between 0.28 and full so the legend key
             breathes in step with the outlier nodes. */
          animation: legend-alarm-pulse 1.4s ease-in-out infinite;
        }
        .legend__alarm-swatch--inactive {
          animation: none;
          opacity: 0.35;
        }
        @keyframes legend-alarm-pulse {
          0%,
          100% {
            opacity: 0.28;
          }
          50% {
            opacity: 1;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .legend__alarm-swatch {
            animation: none;
          }
        }
        .legend__alarm-text {
          font-size: var(--fs-label);
          opacity: 0.9;
        }
        .legend__types {
          margin-top: 9px;
          padding-top: 9px;
          border-top: 1px solid var(--border);
        }
        .legend__type-row {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-bottom: 6px;
        }
        .legend__type-svg {
          flex-shrink: 0;
        }
        .legend__type-text {
          font-size: var(--fs-label);
          opacity: 0.85;
        }
        .legend__aggregate-mark {
          display: grid;
          place-items: center;
          width: 16px;
          height: 16px;
          border: 1px solid var(--map-aggregate-label);
          border-radius: 50%;
          color: var(--map-aggregate-label);
          font-size: 11px;
          font-weight: 600;
          line-height: 1;
        }
        .legend__aggregate-mark--load-zone {
          /* A rotated square's diagonal is √2 larger than its side. Reducing
             the side keeps the diamond's visible footprint aligned with the
             16px circular Hub mark. */
          width: 12px;
          height: 12px;
          border-radius: 0;
          transform: rotate(45deg);
        }
        .legend__aggregate-mark--load-zone .legend__aggregate-mark-label {
          font-size: 9px;
          transform: rotate(-45deg);
        }
        .legend__aggregate-mark--hub .legend__aggregate-mark-label {
          font-size: 10px;
        }
        /* Light mode keeps the original near-black outline. In dark mode the
           same unfilled treatment needs its colour inverted to remain visible
           over the legend panel. */
        :root:not([data-theme='light']) .legend__aggregate-mark {
          border-color: var(--map-node-idle);
          color: var(--text-primary);
        }
        .legend__aggregate-mark-box {
          display: grid;
          place-items: center;
          width: 18px;
          flex: 0 0 18px;
        }
        .legend__overlay {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-top: 6px;
          padding-top: 5px;
          border-top: 1px solid var(--border);
        }
        .legend__overlay-dot {
          width: 9px;
          height: 9px;
          border-radius: 50%;
          background: rgba(167, 139, 250, 0.55);
          border: 1px solid #c4b5fd;
          flex-shrink: 0;
        }
        .legend__overlay-text {
          font-size: var(--fs-label);
          opacity: 0.8;
        }
      `}</style>
    </div>
  );
}
