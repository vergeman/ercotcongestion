import type { CSSProperties } from "react";
import type { ConstraintReachHour } from "../../../api/types";
import { marketValue } from "../../../lib/format";
import { damMarketValue, damShadow, isSmallDamPrice, shadowError } from "./constraintHourValues";

const probability = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});
const shadowPrice = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

type HourlyField = "forecast_mu" | "dam_mu" | "p_bind" | "mu_gbm" | "shadow_error";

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
    <tr className={field === "dam_mu" || field === "shadow_error" ? "mrd-hours__group-start" : undefined}>
      <th scope="row">
        {rowLabel}{field !== "p_bind" && <small> $/MWh</small>}
      </th>
      {columns.map(({ hour, label, outline, index }) => {
        const cell = field === "dam_mu" ? damShadow(hour)
          : field === "shadow_error" ? shadowError(hour)
          : hour[field];
        let display = "—";
        let detail = "Unavailable";
        let shade: CSSProperties | undefined;
        if (cell != null) {
          display = shadowPrice.format(cell);
          detail = marketValue(cell);
          if (field === "p_bind") {
            display = detail = probability.format(cell);
            shade = { "--probability": Math.max(0, Math.min(1, cell)) } as CSSProperties;
          } else if (field === "dam_mu") {
            if (hour.dam_status === "did_not_bind") display = "-";
            else if (isSmallDamPrice(cell)) display = String(cell);
            detail = `${damLabels[hour.dam_status]}, ${damMarketValue(cell)}`;
          }
        } else if (field === "dam_mu") {
          display = "N/A";
          detail = damLabels.unavailable;
        }
        const title = `${label}, ${rowLabel}, ${detail}`;
        return (
          <td key={hour.ts} className={outline} data-hour={hour.ts} style={shade} title={title}>
            {index != null ? (
              <button type="button" aria-label={title} onClick={() => setCurrentIndex(index)}>{display}</button>
            ) : <span aria-label={title}>{display}</span>}
          </td>
        );
      })}
    </tr>
  );
}
