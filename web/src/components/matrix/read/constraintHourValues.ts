import type { ConstraintReachHour } from "../../../api/types";

function damShadow(hour: ConstraintReachHour): number | null {
  if (hour.dam_status === "did_not_bind") return 0;
  return hour.dam_status === "bound" ? hour.dam_mu : null;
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
