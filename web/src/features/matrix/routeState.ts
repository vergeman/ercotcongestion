/* eslint-disable react-hooks/set-state-in-effect */
import { useEffect, useState } from "react";
import type { AnalysisBasis } from "../../api/types";
import type {
  MatrixEntitySelection,
  MatrixLens,
  MatrixTab,
  MatrixValTab,
} from "../../lib/matrix";
import { APP_STORAGE_PREFIX } from "../../lib/brand";

export const PIN_STORAGE_KEY = `${APP_STORAGE_PREFIX}.matrix-pins.v1`;
export const MAX_PINS = 20;

export interface MatrixRouteState {
  tab: MatrixTab;
  lens: MatrixLens;
  val: MatrixValTab;
  basisSource: AnalysisBasis;
  query: string;
  fType: string;
  fZone: string;
  selection: MatrixEntitySelection;
  pinnedConstraints: string[];
  pinnedSettlementPoints: string[];
  basisA: string | null;
  basisB: string | null;
  basisActiveSlot: "a" | "b";
}

export function boundedPins(values: string[]) {
  return [
    ...new Set(values.map((value) => value.trim()).filter(Boolean)),
  ].slice(0, MAX_PINS);
}

export function storedPins(): Pick<
  MatrixRouteState,
  "pinnedConstraints" | "pinnedSettlementPoints"
> {
  try {
    const value = JSON.parse(
      window.localStorage.getItem(PIN_STORAGE_KEY) ?? "null"
    ) as {
      version?: number;
      constraints?: string[];
      settlementPoints?: string[];
    } | null;
    if (value?.version === 1)
      return {
        pinnedConstraints: boundedPins(value.constraints ?? []),
        pinnedSettlementPoints: boundedPins(value.settlementPoints ?? []),
      };
  } catch {
    /* A malformed old value is recoverable through Reset. */
  }
  return { pinnedConstraints: [], pinnedSettlementPoints: [] };
}

export function storedSeeded(): boolean {
  try {
    return (
      (
        JSON.parse(window.localStorage.getItem(PIN_STORAGE_KEY) ?? "null") as {
          seeded?: boolean;
        } | null
      )?.seeded === true
    );
  } catch {
    return false;
  }
}

export function matrixRouteStateFromSearch(search: string): MatrixRouteState {
  const params = new URLSearchParams(search);
  const stored = storedPins();
  const constraintKey = params.get("constraint");
  const sp = params.get("sp");
  const tabParam = params.get("tab");
  const tab: MatrixTab =
    tabParam === "nodes" || tabParam === "constraints"
      ? tabParam
      : sp && !constraintKey
      ? "nodes"
      : "constraints";
  const lensParam = params.get("lens");
  const basisA = params.get("sp_a") || null;
  const basisB = params.get("sp_b") || null;
  const valParam = params.get("val");
  const basisSourceParam = params.get("basis_mu");
  const legacyBasisLink = lensParam === "basis" && tab === "nodes" && basisSourceParam == null;
  return {
    tab,
    lens:
      lensParam === "sf"
        ? "sf"
        : lensParam === "basis" && tab === "nodes"
        ? "basis"
        : "read",
    val: !legacyBasisLink && (valParam === "fmu" || valParam === "dmu") ? valParam : "sf",
    basisSource: basisSourceParam === "dam" || (legacyBasisLink && valParam === "dmu")
      ? "realized"
      : "predicted",
    query: (params.get("q") ?? params.get("constraint_search") ?? "").slice(
      0,
      64
    ),
    fType: params.get("type") ?? "",
    fZone: params.get("zone") ?? "",
    selection: constraintKey
      ? { kind: "constraint", key: constraintKey }
      : sp
      ? { kind: "node", point: sp }
      : null,
    pinnedConstraints: params.has("pinned_constraint")
      ? boundedPins(params.getAll("pinned_constraint"))
      : stored.pinnedConstraints,
    pinnedSettlementPoints: params.has("pinned_sp")
      ? boundedPins(params.getAll("pinned_sp"))
      : stored.pinnedSettlementPoints,
    basisA,
    basisB,
    basisActiveSlot: basisA && !basisB ? "b" : "a",
  };
}

export function matrixSearchFromRouteState(state: MatrixRouteState): string {
  const params = new URLSearchParams();
  params.set("tab", state.tab);
  if (state.lens !== "read") params.set("lens", state.lens);
  if (state.val !== "sf") params.set("val", state.val);
  if (state.lens === "basis" || state.basisSource === "realized") {
    params.set("basis_mu", state.basisSource === "realized" ? "dam" : "forecast");
  }
  if (state.query) params.set("q", state.query);
  if (state.fType) params.set("type", state.fType);
  if (state.fZone) params.set("zone", state.fZone);
  if (state.selection?.kind === "constraint")
    params.set("constraint", state.selection.key);
  if (state.selection?.kind === "node") params.set("sp", state.selection.point);
  if (state.basisA) params.set("sp_a", state.basisA);
  if (state.basisB) params.set("sp_b", state.basisB);
  return `?${params.toString()}`;
}

export function useMatrixRouteState(
  routeSearch: string,
  onRouteChange: (search: string) => void
) {
  const [state, setState] = useState(() => matrixRouteStateFromSearch(routeSearch));

  const update = (patch: Partial<MatrixRouteState>) => {
    const next = { ...state, ...patch };
    setState(next);

    const search = new URLSearchParams(matrixSearchFromRouteState(next));
    const current = new URLSearchParams(routeSearch);
    // Keep imported pins shareable until the user edits that set locally.
    for (const [key, pins] of [
      ["pinned_constraint", patch.pinnedConstraints],
      ["pinned_sp", patch.pinnedSettlementPoints],
    ] as const) {
      if (pins === undefined) {
        for (const value of current.getAll(key)) search.append(key, value);
      }
    }
    onRouteChange("?" + search.toString());
  };

  useEffect(() => {
    const params = new URLSearchParams(routeSearch);
    const next = matrixRouteStateFromSearch(routeSearch);
    setState((current) => ({
      ...next,
      pinnedConstraints: params.has("pinned_constraint")
        ? next.pinnedConstraints
        : current.pinnedConstraints,
      pinnedSettlementPoints: params.has("pinned_sp")
        ? next.pinnedSettlementPoints
        : current.pinnedSettlementPoints,
    }));
  }, [routeSearch]);

  return { state, update, setState };
}
