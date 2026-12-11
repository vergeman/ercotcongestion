import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useExplorerSession } from "./useExplorerSession";
import { useTimeCursor, snapToFrames } from "./useTimeCursor";
import { ExplorerContext } from "./sharedExplorerContext";

// ExplorerLayout mounted once on the Map / Matrix /routes.
// Enables navigation among its child routes, and the live session — window, timestamps,
// cursor — data survives across pages.
export function ExplorerProvider({ children }: { children: ReactNode }) {
  const cursor = useTimeCursor();
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const keepExactCursor = pathname === "/matrix" &&
    Boolean(params.get("constraint")) && params.get("lens") !== "sf";
  const session = useExplorerSession({
    initialCursor: cursor.t,
    keepExactCursor,
    initialWindow:
      cursor.ws && cursor.we ? { start: cursor.ws, end: cursor.we } : null,
  });
  const { timestamps, currentIndex, setCurrentIndex } = session;

  const cursorRef = useRef(cursor);

  useEffect(() => {
    cursorRef.current = cursor;
  }, [cursor]);

  // index → URL: scrubbing (or a fresh window) mirrors the cursor hour + window
  // bounds into the URL, so the coordinate travels across pages. Written
  // immediately (not debounced): a lagged write can land a stale hour after the
  // index moved on, and the URL→index effect below then snaps the scrubber
  // backward — so the URL must always reflect the current index exactly, keeping
  // that effect the no-op fixed point its comment describes.
  useEffect(() => {
    if (!timestamps.length) return;
    const t = timestamps[currentIndex];
    // An unloaded Matrix deep link stays at its requested hour until the user seeks.
    if (!t) return;
    const ws = timestamps[0];
    const we = timestamps[timestamps.length - 1];
    const c = cursorRef.current;
    const same =
      c.t?.toISOString() === t?.toISOString() &&
      c.ws?.toISOString() === ws?.toISOString() &&
      c.we?.toISOString() === we?.toISOString();
    if (!same) c.setCoord({ t, ws, we }, { replace: true });
  }, [timestamps, currentIndex]);

  // URL → index: when a page control moves ?t (e.g. the Analysis peak buttons),
  // snap the scrubber to match. Not keyed on currentIndex, so it never tugs
  // against the mirror; snapping the mirror's own output is a fixed point.
  const tKey = cursor.t ? cursor.t.getTime() : null;
  useEffect(() => {
    if (!timestamps.length || tKey == null) return;
    const i = keepExactCursor
      ? timestamps.findIndex((frame) => frame.getTime() === tKey)
      : snapToFrames(new Date(tKey), timestamps);
    if (i !== currentIndex) setCurrentIndex(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepExactCursor, tKey, timestamps]);

  const value = useMemo(() => ({ session, cursor }), [session, cursor]);
  return (
    <ExplorerContext.Provider value={value}>
      {children}
    </ExplorerContext.Provider>
  );
}

// The layout element: provides the shared explorer, renders the active route.
export function ExplorerLayout() {
  return (
    <ExplorerProvider>
      <Outlet />
    </ExplorerProvider>
  );
}
