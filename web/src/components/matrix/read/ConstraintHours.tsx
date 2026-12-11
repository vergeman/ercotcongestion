import { useLayoutEffect, useRef, useState } from "react";
import type { ConstraintReachDay, ConstraintReachHour } from "../../../api/types";
import { marketValue } from "../../../lib/format";
import { formatCT } from "../../../lib/time";
import { ConstraintHourRow } from "./ConstraintHourRow";
import "./constraintHours.css";

const DAM_LABELS = {
  bound: "Bound",
  did_not_bind: "Did not bind",
  unavailable: "DAM unavailable",
} as const;

const MODEL_ROWS = [
  { key: "p_bind", label: "Forecast binding probability" },
  { key: "mu_gbm", label: "Expected μ if bound" },
] as const;

function hourEnding(ts: Date) {
  // ERCOT numbers intervals from their local start and repeats HE 02 in fall.
  return String(Number(formatCT(ts, "H")) + 1).padStart(2, "0");
}

export function DamResult({ hour }: { hour: ConstraintReachHour | undefined }) {
  if (hour?.dam_status !== "bound") return DAM_LABELS[hour?.dam_status ?? "unavailable"];
  return marketValue(hour.dam_mu);
}

export function ConstraintHours({
  series,
  timestamp,
  timestamps,
  setCurrentIndex,
}: {
  series: ConstraintReachDay;
  timestamp: Date | null;
  timestamps: Date[];
  setCurrentIndex: (index: number) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const scrollAnchor = useRef<HTMLTableCellElement>(null);
  const displayedSeries = useRef<ConstraintReachDay | null>(null);
  const [hoveredHour, setHoveredHour] = useState<string | null>(null);
  const selectedTime = timestamp?.getTime();
  const indices = new Map(timestamps.map((ts, index) => [ts.getTime(), index]));
  const columnHours = series.hours.map((hour) => hourEnding(new Date(hour.ts)));
  const selectedColumn = series.hours.findIndex((hour) => Date.parse(hour.ts) === selectedTime);
  const anchorColumn = selectedColumn >= 0 ? selectedColumn : columnHours.indexOf("08");
  const modelRows = MODEL_ROWS.filter(({ key }) => series.hours.some((hour) => hour[key] != null));
  const showProbability = modelRows.some(({ key }) => key === "p_bind");

  useLayoutEffect(() => {
    const container = scroll.current;
    const header = scrollAnchor.current;
    if (!container || !header) return;
    const column = header.getBoundingClientRect();
    const viewport = container.getBoundingClientRect();
    const labels = header.parentElement?.firstElementChild?.getBoundingClientRect().width ?? 0;
    const left = viewport.left + container.clientLeft + labels;
    const right = viewport.left + container.clientLeft + container.clientWidth;

    if (displayedSeries.current !== series) {
      displayedSeries.current = series;
      const offset = selectedColumn >= 0 ? (right - left - column.width) / 2 : 0;
      container.scrollLeft += column.left - left - offset;
    } else if (selectedColumn >= 0) {
      // After opening, scroll only when the selection leaves the visible cells.
      if (column.left < left) container.scrollLeft += column.left - left;
      else if (column.right > right) container.scrollLeft += column.right - right;
    }
  }, [selectedColumn, series]);

  const columns = series.hours.map((hour, position) => {
    const ts = new Date(hour.ts);
    const time = ts.getTime();
    const ending = columnHours[position];
    const zone = formatCT(ts, "zzz");
    const repeated = columnHours.indexOf(ending) !== columnHours.lastIndexOf(ending);
    const selected = time === selectedTime;
    return {
      hour,
      ending,
      zone,
      repeated,
      label: `HE ${ending} ${zone}`,
      index: indices.get(time),
      selected,
      outline: selected ? "is-selected" : hour.ts === hoveredHour ? "is-hovered" : "",
    };
  });

  const rows = [
    { key: "forecast_mu", label: "Forecast μ" },
    { key: "dam_status", label: "ERCOT Binding" },
    ...modelRows,
  ] as const;

  return (
    <>
      <div className="mrd-hours__scroll" ref={scroll}>
        <table
          className="mrd-hours"
          aria-label={`Hour ending in Central Time on ${series.delivery_date}`}
          onPointerOver={(event) => {
            if (event.pointerType === "touch" || !(event.target instanceof Element)) return;
            const cell = event.target.closest<HTMLElement>("th, td");
            setHoveredHour(cell?.dataset.hour ?? null);
          }}
          onPointerLeave={() => setHoveredHour(null)}
        >
          <thead>
            <tr>
              <th scope="col">Hour Ending</th>
              {columns.map(({ hour, ending, zone, repeated, label, index, selected, outline }, position) => (
                <th
                  key={hour.ts}
                  scope="col"
                  className={outline}
                  data-hour={hour.ts}
                  ref={position === anchorColumn ? scrollAnchor : undefined}
                >
                  {index == null ? <span title={label}>{ending}{repeated && <small>{zone}</small>}</span> : (
                    <button
                      type="button"
                      aria-label={label}
                      aria-current={selected ? "time" : undefined}
                      onClick={() => setCurrentIndex(index)}
                    >
                      {ending}{repeated && <small>{zone}</small>}
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, label }) => (
              <ConstraintHourRow
                key={key}
                field={key}
                rowLabel={label}
                columns={columns}
                damLabels={DAM_LABELS}
                setCurrentIndex={setCurrentIndex}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mrd-hours__legend" aria-label="Hourly grid legend">
        {Object.entries(DAM_LABELS).map(([status, label]) => (
          <span key={status}>
            <span className={`mrd-dam-swatch mrd-dam--${status}`} aria-hidden="true">
              {status === "unavailable" ? "—" : ""}
            </span>
            {label}
          </span>
        ))}
        {showProbability && (
          <span>0% <span className="mrd-hours__ramp" aria-hidden="true" /> 100% forecast probability</span>
        )}
      </div>
      {modelRows.length > 0 && series.binding_threshold != null && (
        <p className="mrd-hours__note">
          Model binding event is DAM μ above {`$${series.binding_threshold}/MWh`}.
        </p>
      )}
    </>
  );
}
