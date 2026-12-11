import { useCallback } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import Header from "./components/layout/Header";
import ExplorerScrubber from "./components/playback/ExplorerScrubber";
import { useSharedExplorer } from "./hooks/sharedExplorerContext";
import { hasAutoPlayRequest, stripAutoPlay } from "./lib/mapLinks";
import { MAP_VIEW_PARAMS, TIME_PARAMS } from "./lib/navigation";
import MapWorkspace from "./workspaces/MapWorkspace";
import MatrixWorkspace from "./workspaces/MatrixWorkspace";

/** Persistent route shell shared by the Brief, Map, and Matrix pages. */
export default function App() {
  return <Outlet />;
}

/** Persistent live-data shell shared by the Map and Matrix workspaces. */
export function ExplorerApp() {
  const location = useLocation();
  const routerNavigate = useNavigate();
  const workspace = location.pathname.startsWith("/matrix") ? "matrix" : "map";
  const writeMapSearch = useCallback((search: string) => {
    routerNavigate({ pathname: "/map", search });
  }, [routerNavigate]);

  const writeMatrixSearch = useCallback((search: string) => {
    const next = new URLSearchParams(search);
    const current = new URLSearchParams(location.search);
    // Matrix owns its filters and selection, including fields omitted on clear.
    for (const key of [...TIME_PARAMS, ...MAP_VIEW_PARAMS]) {
      const value = current.get(key);
      if (value !== null) next.set(key, value);
    }
    routerNavigate({ pathname: "/matrix", search: next.toString() });
  }, [location.search, routerNavigate]);

  const { session, cursor } = useSharedExplorer();
  const { timestamps, currentIndex, connectionState, lastUpdated } = session;
  // Let the explorer publish its loaded window before consuming the request.
  const autoPlayRequested = hasAutoPlayRequest(location.search)
    && cursor.t?.getTime() === timestamps[currentIndex]?.getTime()
    && cursor.ws?.getTime() === timestamps[0]?.getTime()
    && cursor.we?.getTime() === timestamps.at(-1)?.getTime();
  const consumeAutoPlay = useCallback(() => {
    routerNavigate(
      { pathname: location.pathname, search: stripAutoPlay(location.search) },
      { replace: true }
    );
  }, [location.pathname, location.search, routerNavigate]);

  return (
    <div className="app-shell">
      {/* Keep MapWorkspace alive across route changes: its map-only state and
          one-time map requests survive a visit to Matrix. */}
      <div style={{ display: workspace === "map" ? "contents" : "none" }}>
        <MapWorkspace
          active={workspace === "map"}
          session={session}
          routeSearch={location.search}
          onSelectionRouteChange={writeMapSearch}
        />
      </div>

      {workspace === "matrix" && (
        <>
          <Header
            activeWorkspace="matrix"
            view="forecast"
            onView={() => {}}
            dataMode="congestion"
            onDataMode={() => {}}
            lastUpdated={lastUpdated}
            connectionState={connectionState}
          />
          <MatrixWorkspace
            timestamp={timestamps[currentIndex] ?? cursor.t}
            routeSearch={location.search}
            onSelectionRouteChange={writeMatrixSearch}
          />
        </>
      )}

      {/* Start with playback paused on ordinary workspace switches. */}
      <ExplorerScrubber
        key={workspace}
        session={session}
        autoPlay={autoPlayRequested}
        onAutoPlayConsumed={consumeAutoPlay}
      />
    </div>
  );
}
