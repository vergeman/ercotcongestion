import { useMemo } from "react";
import type { ScoreboardLiveGrade, DailyPoint } from "../../api/types";
import { fmtDay } from "./format";

const LIVE_METRICS: { name: keyof DailyPoint; label: string }[] = [
  { name: "rank_spearman", label: "Rank ρ" },
  { name: "sign_agree", label: "Sign Agreement" },
  { name: "topdecile_hit", label: "Top-Decile Hit" },
];

export function LiveGradePanel({ daily }: { daily: ScoreboardLiveGrade }) {
  const selected = daily.selected_delivery_date;
  const days = daily.horizon;
  const bySource = useMemo(() => {
    const m = new Map<string, DailyPoint>();
    for (const p of daily.points) {
      if (p.delivery_date === selected) m.set(p.series_id, p);
    }
    return m;
  }, [daily, selected]);

  const model = bySource.get("model");
  const persistence = bySource.get("persistence");
  const oracle = bySource.get("oracle");
  const val = (
    row: DailyPoint | undefined,
    name: keyof DailyPoint
  ): number | null => {
    const v = row ? (row[name] as number | null) : null;
    return v == null ? null : v;
  };

  return (
    <section className="sb-live">
      <div className="sb-section-h label">
        Live · calculated {days} {days === 1 ? "day" : "days"} before delivery
      </div>
      <div className="sb-live__head">
        <span className="sb-live__ctx label">
          Delivery {fmtDay(selected)}
        </span>
        <div className="sb-live__meta">
          <span className="sb-live__ctx label">
            {model?.n_nodes != null ? `${model.n_nodes} nodes` : ""}
          </span>
        </div>
      </div>

      <div className="sb-tiles">
        {LIVE_METRICS.map((mk) => {
          const m = val(model, mk.name);
          const p = val(persistence, mk.name);
          const o = val(oracle, mk.name);
          const delta = m != null && p != null ? m - p : null;
          const good = delta == null ? null : delta >= 0;
          return (
            <div key={mk.name} className="sb-tile">
              <div className="label">{mk.label}</div>
              <div className="sb-tile__model">
                {m == null ? "—" : m.toFixed(2)}
              </div>
              <div className="sb-tile__cmp">
                {good != null && (
                  <span className="sb-delta" data-good={good}>
                    {good ? "▲" : "▼"} vs Prior-day (Persistence) {p!.toFixed(2)}
                  </span>
                )}
                <span className="sb-ceiling">
                  Settled-μ Benchmark (Oracle) {o == null ? "—" : o.toFixed(2)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
