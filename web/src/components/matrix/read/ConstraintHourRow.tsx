import type { CSSProperties } from "react";
import type { ConstraintReachHour } from "../../../api/types";
import { marketValue } from "../../../lib/format";

const probability = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});
const shadowPrice = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

type HourlyField = "forecast_mu" | "dam_status" | "p_bind" | "mu_gbm";

type HourColumn = {
  hour: ConstraintReachHour;
  label: string;
  outline: string;
  index: number | undefined;
};

export function ConstraintHourRow({
  field,
  rowLabel,
  columns,
  damLabels,
  setCurrentIndex,
}: {
  field: HourlyField;
  rowLabel: string;
  columns: HourColumn[];
  damLabels: Record<ConstraintReachHour["dam_status"], string>;
  setCurrentIndex: (index: number) => void;
}) {
  return (
    <tr>
      <th scope="row">
        {rowLabel}{(field === "forecast_mu" || field === "mu_gbm") && <small> $/MWh</small>}
      </th>
      {columns.map(({ hour, label, outline, index }) => {
        const cell = hour[field];
        const damStatus = typeof cell === "string" ? cell : null;
        const cellClass = [
          outline,
          damStatus && `mrd-dam--${damStatus}`,
        ].filter(Boolean).join(" ");
        let display: string;
        let detail: string;
        let shade: CSSProperties | undefined;
        if (typeof cell === "string") {
          display = cell === "unavailable" ? "—" : "";
          detail = damLabels[cell];
          if (cell === "bound") detail += `, ${marketValue(hour.dam_mu)}`;
        } else if (cell == null) {
          display = "—";
          detail = "unavailable";
        } else if (field === "p_bind") {
          display = detail = probability.format(cell);
          shade = { "--probability": Math.max(0, Math.min(1, cell)) } as CSSProperties;
        } else {
          display = shadowPrice.format(cell);
          detail = marketValue(cell);
        }
        const title = `${label}, ${rowLabel}, ${detail}`;
        return (
          <td key={hour.ts} className={cellClass} data-hour={hour.ts} style={shade} title={title}>
            {index != null ? (
              <button type="button" aria-label={title} onClick={() => setCurrentIndex(index)}>{display}</button>
            ) : typeof cell === "string" ? (
              <span role="img" aria-label={title}>{display}</span>
            ) : display}
          </td>
        );
      })}
    </tr>
  );
}
