import type { ConstraintReachHour } from "../../../api/types";
import { marketValue } from "../../../lib/format";

export function isSmallDamPrice(value: number): boolean {
  return value !== 0 && Math.abs(value) < 0.005;
}

export function damMarketValue(value: number | null): string {
  if (value != null && isSmallDamPrice(value)) {
    return `${value < 0 ? "−" : ""}$${Math.abs(value)}/MWh`;
  }
  return marketValue(value);
}

export function damShadow(hour: ConstraintReachHour | undefined): number | null {
  if (hour?.dam_status === "did_not_bind") return 0;
  return hour?.dam_status === "bound" ? hour.dam_mu : null;
}

export function shadowError(hour: ConstraintReachHour | undefined): number | null {
  const dam = damShadow(hour);
  return hour?.forecast_mu == null || dam == null ? null : hour.forecast_mu - dam;
}

export function dailyDamSummary(hours: ConstraintReachHour[]) {
  let total: number | null = null;
  let pricedHours = 0;
  for (const hour of hours) {
    const dam = damShadow(hour);
    if (dam == null) continue;
    total = (total ?? 0) + Math.abs(dam);
    if (dam !== 0) pricedHours++;
  }
  return total == null ? null : { total, pricedHours };
}
