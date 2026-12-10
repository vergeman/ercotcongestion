import { useCallback, useMemo } from "react";
import type { MapDataMode, MapView } from "../../api/types";
import { type MapTarget, parseMapTarget, parseMapViewState, replaceMapTarget } from "../../lib/mapLinks";

interface MapRouteStateOptions {
  active: boolean;
  search: string;
  onChange: (search: string) => void;
}

export function useMapRouteState({ active, search, onChange }: MapRouteStateOptions) {
  // Read the incoming route during render, including when the kept-alive Map reopens.
  const { view, data: dataMode } = useMemo(() => parseMapViewState(search), [search]);
  const target = useMemo(() => parseMapTarget(search), [search]);

  const write = useCallback((update: (params: URLSearchParams) => void) => {
    if (!active) return;
    const params = new URLSearchParams(search);
    update(params);
    const next = "?" + params.toString();
    if (next !== search) onChange(next);
  }, [active, search, onChange]);

  const setView = useCallback((nextView: MapView, nextData: MapDataMode) => {
    write((params) => {
      params.set("view", nextView);
      params.set("data", nextView === "error" ? "congestion" : nextData);
    });
  }, [write]);

  const setDataMode = useCallback((nextData: MapDataMode) => {
    setView(view, nextData);
  }, [setView, view]);

  const selectTarget = useCallback((next: MapTarget) => {
    write((params) => replaceMapTarget(params, next));
  }, [write]);

  return { view, setView, dataMode, setDataMode, target, selectTarget };
}
