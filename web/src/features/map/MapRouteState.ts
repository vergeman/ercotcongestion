import { useCallback, useMemo } from "react";
import type { MapDataMode, MapView } from "../../api/types";
import { type MapTarget, parseMapTarget, parseMapViewState } from "../../lib/mapLinks";

interface MapRouteStateOptions {
  active: boolean;
  search: string;
  onChange: (search: string) => void;
}

export function useMapRouteState({ active, search, onChange }: MapRouteStateOptions) {
  // Read the incoming route during render, including when the kept-alive Map reopens.
  const { view, data: dataMode } = useMemo(() => parseMapViewState(search), [search]);
  const target = useMemo(() => parseMapTarget(search), [search]);

  const write = useCallback((patch: Record<string, string | null>) => {
    if (!active) return;
    const params = new URLSearchParams(search);
    for (const [key, value] of Object.entries(patch)) {
      if (value == null) params.delete(key);
      else params.set(key, value);
    }
    const next = `?${params.toString()}`;
    if (next !== search) onChange(next);
  }, [active, search, onChange]);

  const setView = useCallback((nextView: MapView, nextData: MapDataMode) => {
    write({ view: nextView, data: nextData });
  }, [write]);

  const setDataMode = useCallback((nextData: MapDataMode) => {
    write({ view, data: view === "error" ? "congestion" : nextData });
  }, [view, write]);

  const selectTarget = useCallback((next: MapTarget) => {
    write({
      constraint: next.kind === "constraint" ? next.value : null,
      sp: next.kind === "sp" ? next.value : null,
    });
  }, [write]);

  return { view, setView, dataMode, setDataMode, target, selectTarget };
}
