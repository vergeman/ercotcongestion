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

  const { session } = useSharedExplorer();
  const { timestamps, currentIndex, connectionState, lastUpdated } = session;
  const autoPlayRequested = hasAutoPlayRequest(location.search);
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
            timestamp={timestamps[currentIndex] ?? null}
            routeSearch={location.search}
            onSelectionRouteChange={writeMatrixSearch}
          />
        </>
      )}

      <ExplorerScrubber
        session={session}
        autoPlay={autoPlayRequested}
        onAutoPlayConsumed={consumeAutoPlay}
      />
    </div>
  );
}
