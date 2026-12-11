import type { ReactNode } from "react";

export function DetailSummary({
  hourly,
  secondaryTitle,
  secondary,
}: {
  hourly: ReactNode;
  secondaryTitle: string;
  secondary: ReactNode;
}) {
  return (
    <div className="mrd-summary">
      <section className="mrd-summary__section mrd-summary__section--hourly" aria-label="Selected hour">
        <span className="mrd-section-title">Selected hour</span>
        <div className="mrd-kv">{hourly}</div>
      </section>
      <section
        className="mrd-summary__section"
        aria-label={secondaryTitle}
      >
        <span className="mrd-section-title">{secondaryTitle}</span>
        <div className="mrd-kv">{secondary}</div>
      </section>
    </div>
  );
}
