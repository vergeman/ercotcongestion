import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  SpRow,
  MapDataMode,
  ConstraintReach,
  MapOverview,
} from "../../api/types";
import OverviewPopover from "./OverviewPopover";
import {
  buildOverviewSources,
  buildSpMembers,
  type OvMember,
} from "./overviewSources";
import {
  lmpMapColor,
  isLocalExtreme,
  localExtremeThreshold,
  normalizeLmp,
  congestionMapColor,
  congestionMapHaloColor,
  congestionAlarmColor,
  forecastErrorColor,
  normalizeCongestion,
  normalizeForecastError,
  shiftFactorColor,
  type LmpStats,
  type CongestionStats,
  type CongestionExtremeThresholds,
} from "../../lib/colors";
import { cssVar, onThemeChange, useTheme } from "../../lib/theme";

// Animate node color changes between playback hours.
const TWEEN_MS = 300;
const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

// MapLibre needs resolved theme colors rather than CSS variables.
function chromeColors() {
  return {
    label: cssVar("--map-label"),
    halo: cssVar("--map-halo"),
    outline: cssVar("--map-outline"),
    outlineFill: cssVar("--map-outline-fill"),
    nodeNull: cssVar("--map-node-null"),
    nodeNullStroke: cssVar("--map-node-null-stroke"),
    nodeHover: cssVar("--map-node-hover"),
    nearZeroStroke: cssVar("--map-node-near-zero-stroke"),
    coolPriceStroke: cssVar("--map-node-cool-price-stroke"),
    darkPriceStroke: cssVar("--map-node-dark-price-stroke"),
    aggregateLabel: cssVar("--map-aggregate-label"),
    aggregateStroke: cssVar("--map-aggregate-stroke"),
    aggregateCasing: cssVar("--map-aggregate-casing"),
    accent: cssVar("--accent"),
  };
}

function spRadius(): maplibregl.ExpressionSpecification {
  return [
    "interpolate", ["linear"], ["zoom"],
    4, ["match", ["get", "sp_type"], "hub", 6.5, "load_zone", 0, 3],
    8, ["match", ["get", "sp_type"], "hub", 10.5, "load_zone", 0, 5.5],
    12, ["match", ["get", "sp_type"], "hub", 15, "load_zone", 0, 9],
  ] as maplibregl.ExpressionSpecification;
}

const hasNodeColor: maplibregl.ExpressionSpecification = ["!=", ["feature-state", "color"], null];
const hasPrice: maplibregl.ExpressionSpecification = [
  "all",
  ["boolean", ["feature-state", "priced"], false],
  hasNodeColor,
];

function spStrokeWidth(): maplibregl.ExpressionSpecification {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false], 5,
    ["boolean", ["feature-state", "ringed"], false], 4,
    ["boolean", ["feature-state", "hovered"], false], 4,
    ["!", hasNodeColor], 1,
    ["==", ["get", "sp_type"], "hub"], 1.5,
    0.75,
  ] as maplibregl.ExpressionSpecification;
}

function fanOutAggregateMarkers(points: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const features = points.features.map((feature) => ({
    ...feature,
    properties: { ...(feature.properties ?? {}) },
  }));
  const groups = new Map<string, typeof features>();
  for (const feature of features) {
    const props = feature.properties as Record<string, unknown>;
    const coords = feature.geometry?.type === "Point" ? feature.geometry.coordinates : null;
    if (!coords || (props.sp_type !== "hub" && props.sp_type !== "load_zone")) continue;
    props.aggregate_marker_offset = [0, 0];
    const key = `${coords[0]},${coords[1]}`;
    groups.set(key, [...(groups.get(key) ?? []), feature]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => {
      const aProps = a.properties as Record<string, unknown>;
      const bProps = b.properties as Record<string, unknown>;
      const aType = aProps.sp_type === "hub" ? 0 : 1;
      const bType = bProps.sp_type === "hub" ? 0 : 1;
      return aType - bType || String(aProps.sp_id).localeCompare(String(bProps.sp_id));
    });
    const offsets = group.length === 2
      ? [[-0.55, 0], [0.55, 0]]
      : [[-0.7, 0.5], [0.7, -0.5], [-0.7, -0.5], [0.7, 0.5]];
    group.forEach((feature, index) => {
      (feature.properties as Record<string, unknown>).aggregate_marker_offset =
        offsets[index % offsets.length];
    });
  }
  return { ...points, features };
}

function spStrokeColor(chrome: ReturnType<typeof chromeColors>): maplibregl.ExpressionSpecification {
  return [
    "case",
    ["boolean", ["feature-state", "selected"], false], chrome.nodeHover,
    ["boolean", ["feature-state", "ringed"], false], chrome.nodeHover,
    ["boolean", ["feature-state", "hovered"], false], chrome.accent,
    ["!", hasNodeColor], chrome.nodeNullStroke,
    ["==", ["get", "sp_type"], "hub"], chrome.aggregateStroke,
    ["all", hasPrice, ["==", ["feature-state", "priceOutline"], "cool"]], chrome.coolPriceStroke,
    ...(chrome.darkPriceStroke
      ? [hasPrice, chrome.darkPriceStroke]
      : [["all", hasPrice, ["==", ["feature-state", "priceOutline"], "nearZero"]], chrome.nearZeroStroke]),
    [
      "interpolate", ["linear"], ["case", hasPrice, .86, .78],
      0, "#000000",
      1, ["to-color", ["feature-state", "color"], chrome.accent],
    ],
  ] as maplibregl.ExpressionSpecification;
}

function loadZoneHaloColor(chrome: ReturnType<typeof chromeColors>): maplibregl.ExpressionSpecification {
  return [
    "case",
    ["boolean", ["feature-state", "hovered"], false], chrome.accent,
    ["boolean", ["feature-state", "selected"], false], chrome.nodeHover,
    ["boolean", ["feature-state", "ringed"], false], chrome.nodeHover,
    hasNodeColor, chrome.aggregateStroke,
    chrome.nodeNullStroke,
  ];
}

const loadZoneHaloWidth: maplibregl.ExpressionSpecification = [
  "case",
  ["boolean", ["feature-state", "selected"], false], 3,
  ["boolean", ["feature-state", "ringed"], false], 2.5,
  ["boolean", ["feature-state", "hovered"], false], 2.5,
  ["!", hasNodeColor], 1,
  1.5,
];

// City labels provide map orientation without a basemap.
const CITY_LABELS: GeoJSON.FeatureCollection<GeoJSON.Point> = {
  type: "FeatureCollection",
  features: (
    [
      ["Houston", -95.37, 29.76],
      ["Dallas", -96.8, 32.78],
      ["Fort Worth", -97.33, 32.75],
      ["San Antonio", -98.49, 29.42],
      ["Austin", -97.74, 30.27],
      ["Corpus Christi", -97.4, 27.8],
      ["Laredo", -99.51, 27.51],
      ["Lubbock", -101.86, 33.58],
      ["Amarillo", -101.83, 35.22],
      ["Midland", -102.08, 31.99],
      ["Waco", -97.15, 31.55],
      ["McAllen", -98.23, 26.2],
      ["Abilene", -99.73, 32.45],
    ] as [string, number, number][]
  ).map(([name, lng, lat]) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { name },
  })),
};

interface Props {
  points: unknown | null;
  rows: SpRow[];
  dataMode: MapDataMode;
  lmpStats: LmpStats | null;
  mcStats: CongestionStats | null;
  onSpHover: (
    spId: string | null,
    props: Record<string, unknown> | null
  ) => void;
  onSpClick: (spId: string, props: Record<string, unknown>) => void;
  onMapClick: () => void;
  selectedSpId: string | null;
  // Show or hide constraint marks.
  showConstraints?: boolean;
  // Constraint marks drawn beneath settlement points.
  overview?: MapOverview | null;
  // Highlight one constraint mark and report mark hover.
  isolatedConstraint?: string | null;
  onIsolateConstraint?: (id: string | null) => void;
  // Recolor nodes for the highlighted constraint without opening a card.
  focusReach?: ConstraintReach | null;
  ringedSpId?: string | null;
  onConstraintPreview?: (key: string | null) => void;
  onConstraintSelect?: (key: string) => void;
  // Selected constraint footprint; overrides normal node colors.
  reach?: ConstraintReach | null;
  side?: "prediction" | "actual";
  onMapReady?: (map: maplibregl.Map) => void;
  forecastError?: boolean;
  congestionExtremes: CongestionExtremeThresholds | null;
  // Disable hover-only interactions on touch screens.
  tapOnly?: boolean;
}

export default function GridMap({
  points,
  rows,
  dataMode,
  lmpStats,
  mcStats,
  onSpHover,
  onSpClick,
  onMapClick,
  selectedSpId,
  showConstraints = true,
  reach,
  overview,
  isolatedConstraint = null,
  onIsolateConstraint,
  focusReach = null,
  ringedSpId = null,
  onConstraintPreview,
  onConstraintSelect,
  onMapReady,
  forecastError = false,
  congestionExtremes,
  tapOnly = false,
}: Props) {
  const theme = useTheme();
  const prevSelectedRef = useRef<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Wait for the settlement-point source before updating feature state.
  const [sourcesReady, setSourcesReady] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const alarmMarkersRef = useRef<
    Map<string, { marker: maplibregl.Marker; element: HTMLDivElement }>
  >(new Map());
  const tapOnlyRef = useRef(tapOnly);
  const onMapReadyRef = useRef(onMapReady);
  useEffect(() => {
    onMapReadyRef.current = onMapReady;
  }, [onMapReady]);

  // Map event handlers read current callbacks without rebinding.
  const callbacksRef = useRef({
    onSpHover,
    onSpClick,
    onMapClick,
    onIsolateConstraint,
    onConstraintPreview,
    onConstraintSelect,
  });
  useEffect(() => {
    callbacksRef.current = {
      onSpHover,
      onSpClick,
      onMapClick,
      onIsolateConstraint,
      onConstraintPreview,
      onConstraintSelect,
    };
  }, [
    onSpHover,
    onSpClick,
    onMapClick,
    onIsolateConstraint,
    onConstraintPreview,
    onConstraintSelect,
  ]);

  const [popover, setPopover] = useState<{
    name: string;
    kind: "node" | "gtc" | "transmission";
    members?: OvMember[];
    meta?: string | null;
    x: number;
    y: number;
  } | null>(null);
  // Keep member popovers open while moving the pointer into them.
  const popoverRef = useRef(popover);
  useEffect(() => {
    popoverRef.current = popover;
  }, [popover]);
  const overStickyNodeCard = () => {
    const p = popoverRef.current;
    return p?.kind === "node" && !!p.members?.length;
  };
  useEffect(() => {
    tapOnlyRef.current = tapOnly;
    if (tapOnly) mapRef.current?.getCanvas().style.setProperty("cursor", "");
  }, [tapOnly]);
  const hoveredNodeHasMembersRef = useRef(false);
  const spMembers = useMemo(() => buildSpMembers(overview ?? null), [overview]);
  const spMembersRef = useRef(spMembers);
  useEffect(() => {
    spMembersRef.current = spMembers;
  }, [spMembers]);
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {},
        layers: [],
        glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
      },
      center: [-99.5, 31.5], // Texas center
      zoom: 5.5,
      minZoom: 4,
      maxZoom: 14,
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "bottom-right"
    );

    mapRef.current = map;
    onMapReadyRef.current?.(map);
    // Resize when a single map becomes a split pane.
    const resizeObserver = new ResizeObserver((entries) => {
      map.resize();
      setContainerWidth(entries[0]?.contentRect.width ?? 0);
    });
    resizeObserver.observe(containerRef.current);
    const alarmMarkers = alarmMarkersRef.current;
    return () => {
      resizeObserver.disconnect();
      for (const { marker } of alarmMarkers.values()) marker.remove();
      alarmMarkers.clear();
      map.remove();
      mapRef.current = null;
      setSourcesReady(false);
    };
  }, []);

  // Refresh MapLibre paint values after a theme change.
  useEffect(() => {
    return onThemeChange(() => {
      const map = mapRef.current;
      if (!map) return;
      const c = chromeColors();

      const set = (layer: string, prop: string, value: unknown) => {
        if (map.getLayer(layer)) map.setPaintProperty(layer, prop, value);
      };

      set("texas-fill", "fill-color", c.outlineFill);
      set("texas-line", "line-color", c.outline);
      set("city-labels", "text-color", c.label);
      set("city-labels", "text-halo-color", c.halo);
      set("sps", "circle-stroke-color", spStrokeColor(c));
      set("hub-casing", "circle-stroke-color", c.aggregateCasing);
      set("sps", "circle-color", [
        "case",
        ["!=", ["feature-state", "color"], null],
        ["feature-state", "color"],
        c.nodeNull,
      ]);
      set("load-zone-diamonds", "text-color", [
        "case",
        ["!=", ["feature-state", "color"], null],
        ["feature-state", "color"],
        c.nodeNull,
      ]);
      set("load-zone-diamonds", "text-halo-color", loadZoneHaloColor(c));
      set("load-zone-casing", "text-halo-color", c.aggregateCasing);
      set("aggregate-labels", "text-color", c.aggregateLabel);
    });
  }, []);

  // Load settlement points and base layers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !points) return;

    const fc = fanOutAggregateMarkers(points as GeoJSON.FeatureCollection);

    const onLoad = () => {
      if (!map.getSource("sps")) {
        map.addSource("sps", {
          type: "geojson",
          data: fc,
          promoteId: "sp_id",
        });
      }

      const chrome = chromeColors();

      if (!map.getSource("texas")) {
        map.addSource("texas", { type: "geojson", data: "/texas.geojson" });
      }
      if (!map.getLayer("texas-fill")) {
        map.addLayer({
          id: "texas-fill",
          type: "fill",
          source: "texas",
          paint: { "fill-color": chrome.outlineFill },
        });
      }
      if (!map.getLayer("texas-line")) {
        map.addLayer({
          id: "texas-line",
          type: "line",
          source: "texas",
          layout: { "line-join": "round" },
          paint: {
            "line-color": chrome.outline,
            "line-width": [
              "interpolate",
              ["linear"],
              ["zoom"],
              4,
              0.8,
              8,
              1.4,
              12,
              2,
            ],
          },
        });
      }

      if (!map.getSource("cities")) {
        map.addSource("cities", { type: "geojson", data: CITY_LABELS });
      }
      if (!map.getLayer("sps")) {
        map.addLayer({
          id: "sps",
          type: "circle",
          source: "sps",
          filter: ["all",
            ["!=", ["get", "sp_type"], "load_zone"],
          ],
          layout: { "circle-sort-key": ["number", ["get", "priceMagnitude"], -1] },
          paint: {
            "circle-color": [
              "case",
              ["!=", ["feature-state", "color"], null],
              ["feature-state", "color"],
              chrome.nodeNull,
            ],
            "circle-opacity": [
              "case",
              ["boolean", ["feature-state", "faded"], false],
              0.08,
              ["!", hasNodeColor],
              1,
              hasPrice,
              1,
              0.9,
            ],
            "circle-radius": spRadius(),
            "circle-stroke-width": spStrokeWidth(),
            "circle-stroke-color": spStrokeColor(chrome),
            "circle-stroke-opacity": [
              "case",
              ["boolean", ["feature-state", "faded"], false],
              0,
              1,
            ],
          },
        });
      }

      if (!map.getLayer("hub-casing")) {
        map.addLayer({
          id: "hub-casing",
          type: "circle",
          source: "sps",
          filter: ["==", ["get", "sp_type"], "hub"],
          paint: {
            "circle-radius": spRadius(),
            "circle-color": "transparent",
            "circle-stroke-color": chrome.aggregateCasing,
            "circle-stroke-width": ["+", spStrokeWidth(), 1],
            "circle-stroke-opacity": ["case", ["boolean", ["feature-state", "faded"], false], 0, 1],
          },
        }, "sps");
      }

      if (!map.getLayer("load-zone-diamonds")) {
        const loadZoneLayout: maplibregl.SymbolLayerSpecification["layout"] = {
          "text-field": "◆",
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 4, 18, 8, 28, 12, 38],
          "text-offset": ["get", "aggregate_marker_offset"],
          "text-allow-overlap": true,
          "text-ignore-placement": true,
        };
        map.addLayer({
          id: "load-zone-casing",
          type: "symbol",
          source: "sps",
          filter: ["==", ["get", "sp_type"], "load_zone"],
          layout: loadZoneLayout,
          paint: {
            "text-color": "transparent",
            "text-halo-color": chrome.aggregateCasing,
            "text-halo-width": ["+", loadZoneHaloWidth, 1],
            "text-opacity": ["case", ["boolean", ["feature-state", "faded"], false], 0, 1],
          },
        });
        map.addLayer({
          id: "load-zone-diamonds",
          type: "symbol",
          source: "sps",
          filter: ["==", ["get", "sp_type"], "load_zone"],
          layout: loadZoneLayout,
          paint: {
            "text-color": [
              "case",
              ["!=", ["feature-state", "color"], null],
              ["feature-state", "color"],
              chrome.nodeNull,
            ],
            "text-opacity": [
              "case",
              ["boolean", ["feature-state", "faded"], false],
              0,
              ["!", hasNodeColor],
              1,
              hasPrice,
              1,
              0.9,
            ],
            "text-halo-width": loadZoneHaloWidth,
            "text-halo-color": loadZoneHaloColor(chrome),
          },
        });
      }

      if (!map.getLayer("city-labels")) {
        map.addLayer({
          id: "city-labels",
          type: "symbol",
          source: "cities",
          layout: {
            "text-field": ["get", "name"],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 14],
            "text-anchor": "left",
            "text-offset": [0.6, 0],
            "text-letter-spacing": 0.08,
            "text-transform": "uppercase",
          },
          paint: {
            "text-color": chrome.label,
            "text-halo-color": chrome.halo,
            "text-halo-width": 1.75,
          },
        });
      }

      if (!map.getLayer("aggregate-labels")) {
        map.addLayer({
          id: "aggregate-labels",
          type: "symbol",
          source: "sps",
          filter: ["in", ["get", "sp_type"], ["literal", ["hub", "load_zone"]]],
          layout: {
            "text-field": ["match", ["get", "sp_type"], "hub", "H", "Z"],
            "text-font": ["Noto Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 14, 12, 17],
            "text-offset": [
              "case",
              ["==", ["get", "sp_type"], "load_zone"],
              ["get", "aggregate_marker_offset"],
              ["literal", [0, 0]],
            ],
            "text-allow-overlap": true,
            "text-ignore-placement": true,
          },
          paint: {
            "text-color": chrome.aggregateLabel,
            "text-halo-width": 0,
            "text-opacity": [
              "case",
              ["boolean", ["feature-state", "faded"], false],
              0,
              1,
            ],
          },
        });
      }

      const handleSpMove = (e: maplibregl.MapLayerMouseEvent) => {
        if (tapOnlyRef.current) return;
        if (!e.features?.length) return;
        map.getCanvas().style.cursor = "crosshair";
        const props = e.features[0].properties as Record<string, unknown>;
        const sp = props.sp_id as string;
        callbacksRef.current.onSpHover(sp, props);
        const mem = spMembersRef.current.get(sp);
        const hasMembers = !!mem && mem.length >= 2;
        hoveredNodeHasMembersRef.current = hasMembers;
        setPopover({
          name: sp,
          kind: "node",
          members: hasMembers ? mem : undefined,
          meta: typeof props.load_zone === "string" ? props.load_zone : null,
          x: e.point.x,
          y: e.point.y,
        });
      };
      for (const layer of ["sps", "load-zone-diamonds"]) {
        map.on("mousemove", layer, handleSpMove);
      }

      const handleSpLeave = () => {
        if (tapOnlyRef.current) return;
        map.getCanvas().style.cursor = "";
        callbacksRef.current.onSpHover(null, null);
        if (!hoveredNodeHasMembersRef.current) setPopover(null);
      };
      for (const layer of ["sps", "load-zone-diamonds"]) {
        map.on("mouseleave", layer, handleSpLeave);
      }

      const handleSpClick = (e: maplibregl.MapLayerMouseEvent, layer: string) => {
        if (!e.features?.length) return;
        // Prefer an overlapping load-zone marker.
        if (layer === "sps" && map.queryRenderedFeatures(e.point, {
          layers: ["load-zone-diamonds"],
        }).length) return;
        e.preventDefault?.();
        const props = e.features[0].properties as Record<string, unknown>;
        callbacksRef.current.onSpClick(props.sp_id as string, props);
      };
      for (const layer of ["sps", "load-zone-diamonds"]) {
        map.on("click", layer, (e) => handleSpClick(e, layer));
      }

      setSourcesReady(true);
    };

    // Clear selection when the map background is clicked.
    map.on("click", (e) => {
      if (e.defaultPrevented) return;
      setPopover(null);
      callbacksRef.current.onMapClick();
    });

    if (map.isStyleLoaded()) {
      onLoad();
    } else {
      map.once("load", onLoad);
    }
  }, [points]);

  // Sort by the target hour's absolute price. Layout expressions use source
  // properties, while feature state animates the fills independently.
  const priceMagnitudesRef = useRef(new Map<string, number>());
  useEffect(() => {
    const source = mapRef.current?.getSource<maplibregl.GeoJSONSource>("sps");
    if (!sourcesReady || !source) return;

    const next = new Map<string, number>();
    if (!forecastError) {
      for (const row of rows) {
        const price = dataMode === "congestion" ? row.congestion : row.spp;
        if (price != null && Number.isFinite(price)) {
          next.set(row.sp_id, Math.abs(price));
        }
      }
    }

    const previous = priceMagnitudesRef.current;
    const update: NonNullable<maplibregl.GeoJSONSourceDiff["update"]> = [];
    for (const [id, value] of next) {
      if (previous.get(id) !== value) {
        update.push({ id, addOrUpdateProperties: [{ key: "priceMagnitude", value }] });
      }
    }
    for (const id of previous.keys()) {
      if (!next.has(id)) update.push({ id, removeProperties: ["priceMagnitude"] });
    }
    if (update.length) source.updateData({ update });
    priceMagnitudesRef.current = next;
  }, [dataMode, forecastError, rows, sourcesReady]);

  // Update node colors when data or the active palette changes.
  const reachIdsRef = useRef<Set<string>>(new Set());
  const normValsRef = useRef<Map<string, number>>(new Map());
  const lastPaintRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("sps") || !points) return;
    const fc = points as GeoJSON.FeatureCollection<
      GeoJSON.Point,
      { sp_id: string }
    >;
    const isCongestion = dataMode === "congestion";
    const isPriceCongestion = isCongestion && !forecastError;
    const priced = !forecastError;

    // Highlight the full reach; use overview nodes only while it loads.
    const rch = focusReach ?? reach;
    const members =
      rch && rch.sps.length > 0
        ? rch.sps
        : isolatedConstraint
        ? overview?.constraints.find(
            (c) => c.constraint_key === isolatedConstraint
          )?.nodes ?? null
        : null;
    if (members && members.length > 0) {
      const bySp = new Map<string, number>();
      for (const s of members) {
        bySp.set(s.settlement_point, s.sf);
      }
      const touched = new Set<string>();
      for (const feat of fc.features) {
        const id = feat.properties.sp_id;
        const sf = bySp.get(id);
        if (sf === undefined) {
          map.setFeatureState(
            { source: "sps", id },
            { color: null, faded: true }
          );
        } else {
          map.setFeatureState(
            { source: "sps", id },
            { color: shiftFactorColor(sf), faded: false, priced: false }
          );
        }
        touched.add(id);
      }
      reachIdsRef.current = touched;
      lastPaintRef.current.clear(); // reach overwrote fills; force a full repaint next
      return;
    }

    if (reachIdsRef.current.size) {
      for (const id of reachIdsRef.current) {
        map.setFeatureState(
          { source: "sps", id },
          forecastError ? { faded: false } : { faded: false, color: null }
        );
      }
      reachIdsRef.current = new Set();
    }

    if (!rows.length) {
      for (const feat of fc.features) {
        map.setFeatureState(
          { source: "sps", id: feat.properties.sp_id },
          { color: null }
        );
      }
      normValsRef.current.clear();
      lastPaintRef.current.clear();
      return;
    }

    const palette = isPriceCongestion ? congestionMapColor : forecastError ? forecastErrorColor : lmpMapColor;
    const normalizePrice = isCongestion ? normalizeCongestion : normalizeLmp;
    const nearZeroMin = normalizePrice(-10);
    const nearZeroMax = normalizePrice(10);
    const zero = normalizePrice(0);
    const base = (nv: number) => palette(nv, theme);
    const rampCache = new Map<number, string>();
    const ramp = (nv: number, belowZero: boolean) => {
      // Keep the two sides of zero in separate cache entries.
      const key = Math.round(nv * 512) * 2 + Number(belowZero);
      let c = rampCache.get(key);
      if (c === undefined) { c = base(nv); rampCache.set(key, c); }
      return c;
    };
    const targets = new Map<string, number>();
    for (const row of rows) {
      if (forecastError) {
        targets.set(row.sp_id, mcStats ? normalizeForecastError(row.congestion) : 0);
        continue;
      }
      const price = isCongestion ? row.congestion : row.spp;
      if (price != null && Number.isFinite(price)) {
        targets.set(row.sp_id, normalizePrice(price));
      }
    }

    // Continue transitions from the current on-screen color.
    const norms = normValsRef.current;
    if (!forecastError) {
      for (const id of norms.keys()) {
        if (targets.has(id)) continue;
        map.setFeatureState({ source: "sps", id }, { color: null });
        norms.delete(id);
        lastPaintRef.current.delete(id);
      }
    }
    const start = new Map(norms);
    const paint = (frac: number) => {
      for (const [id, target] of targets) {
        const from = start.get(id) ?? target;
        const nv = frac === 1 || from === target ? target : from + (target - from) * frac;
        const belowZero = priced && (nv < zero || Object.is(nv, -0));
        norms.set(id, nv);
        // Final colors use the same exact transform in both Compare panes.
        const color = !forecastError && frac === 1 ? base(target) : ramp(nv, belowZero);
        let priceOutline = null;
        if (priced && nv >= nearZeroMin && nv <= nearZeroMax) {
          priceOutline = belowZero ? "cool" : "nearZero";
        }
        const paintKey = priced ? `${color}:${priceOutline}` : color;
        if (lastPaintRef.current.get(id) === paintKey) continue;
        lastPaintRef.current.set(id, paintKey);
        map.setFeatureState({ source: "sps", id }, { color, priced, priceOutline });
      }
    };

    if (start.size === 0 || prefersReducedMotion()) {
      paint(1);
      return;
    }

    // Limit color transitions to 30 fps.
    let rafId = 0;
    let lastPaint = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const frac = Math.min(1, (now - t0) / TWEEN_MS);
      if (frac >= 1 || now - lastPaint >= 1000 / 30) {
        paint(1 - (1 - frac) ** 3); // ease-out cubic
        lastPaint = now;
      }
      rafId = frac < 1 ? requestAnimationFrame(tick) : 0;
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    rows,
    dataMode,
    mcStats,
    points,
    sourcesReady,
    reach,
    focusReach,
    isolatedConstraint,
    overview,
    forecastError,
    theme,
  ]);

  // DOM markers provide animated halos over MapLibre data layers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !points || !sourcesReady) return;

    const rch = focusReach ?? reach;
    const focusMembers =
      rch?.sps.length ||
      (isolatedConstraint
        ? overview?.constraints.find((c) => c.constraint_key === isolatedConstraint)
            ?.nodes.length
        : 0);
    const desired = new Map<string, { coordinate: [number, number]; color: string }>();
    const alarmThreshold = congestionExtremes ? congestionExtremes.positive : localExtremeThreshold(
      rows.map((row) => dataMode === "congestion" ? row.congestion : row.spp),
      dataMode === "congestion"
    );
    const negativeCutoff = congestionExtremes?.negative ?? null;
    const alarmColor =
      dataMode === "congestion"
        ? (congestionExtremes ? congestionMapHaloColor(1, theme) : congestionAlarmColor(theme))
        : lmpMapColor(1, theme);
    const negativeAlarmColor = congestionMapHaloColor(-1, theme);
    if (
      !focusMembers &&
      (alarmThreshold != null || negativeCutoff != null) &&
      ((dataMode === "congestion" && mcStats) || (dataMode === "lmp" && lmpStats))
    ) {
      const coordinates = new Map<string, [number, number]>();
      for (const feature of (points as GeoJSON.FeatureCollection).features) {
        if (feature.geometry?.type !== "Point") continue;
        const props = feature.properties as { sp_id?: string } | null;
        const [lng, lat] = feature.geometry.coordinates;
        if (props?.sp_id && Number.isFinite(lng) && Number.isFinite(lat)) {
          coordinates.set(props.sp_id, [lng, lat]);
        }
      }
      for (const row of rows) {
        const coordinate = coordinates.get(row.sp_id);
        if (!coordinate) continue;
        const price = dataMode === "congestion" ? row.congestion : row.spp;
        if (price == null || !Number.isFinite(price)) continue;
        if (negativeCutoff != null && price <= negativeCutoff) {
          desired.set(row.sp_id, { coordinate, color: negativeAlarmColor });
        } else if (isLocalExtreme(price, alarmThreshold)) {
          desired.set(row.sp_id, { coordinate, color: alarmColor });
        }
      }
    }

    for (const [spId, current] of alarmMarkersRef.current) {
      if (desired.has(spId)) continue;
      current.marker.remove();
      alarmMarkersRef.current.delete(spId);
    }
    for (const [spId, { coordinate, color }] of desired) {
      const current = alarmMarkersRef.current.get(spId);
      if (current) {
        current.element.style.setProperty("--alarm-halo", color);
        continue;
      }
      const element = document.createElement("div");
      element.className = "map-alarm-halo";
      element.setAttribute("aria-hidden", "true");
      element.style.setProperty("--alarm-halo", color);
      element.style.pointerEvents = "none";
      const marker = new maplibregl.Marker({ element, anchor: "center" })
        .setLngLat(coordinate)
        .addTo(map);
      alarmMarkersRef.current.set(spId, { marker, element });
    }
  }, [
    rows,
    dataMode,
    mcStats,
    lmpStats,
    points,
    sourcesReady,
    reach,
    focusReach,
    isolatedConstraint,
    overview,
    congestionExtremes,
    theme,
  ]);

  // Selected SP
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("sps")) return;
    if (prevSelectedRef.current && prevSelectedRef.current !== selectedSpId) {
      map.setFeatureState(
        { source: "sps", id: prevSelectedRef.current },
        { selected: false }
      );
    }
    if (selectedSpId) {
      map.setFeatureState(
        { source: "sps", id: selectedSpId },
        { selected: true }
      );
    }
    prevSelectedRef.current = selectedSpId;
  }, [selectedSpId, sourcesReady]);

  const prevRingedRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("sps")) return;
    if (prevRingedRef.current && prevRingedRef.current !== ringedSpId) {
      map.setFeatureState(
        { source: "sps", id: prevRingedRef.current },
        { ringed: false }
      );
    }
    if (ringedSpId) {
      map.setFeatureState({ source: "sps", id: ringedSpId }, { ringed: true });
    }
    prevRingedRef.current = ringedSpId ?? null;
  }, [ringedSpId, sourcesReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReady) return;
    if (map.getLayer("reach-corridor")) map.removeLayer("reach-corridor");
    if (map.getSource("reach-corridor")) map.removeSource("reach-corridor");
  }, [sourcesReady]);

  // Draw constraint marks below settlement points.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReady) return;

    const apply = () => {
      const src = buildOverviewSources(
        showConstraints ? overview ?? null : null
      );
      const sf = {
        gtc: cssVar("--sf-gtc"),
        transmission: cssVar("--sf-transmission"),
        radial: cssVar("--sf-radial"),
        radialHalo: cssVar("--sf-radial-halo"),
        lineOpacity: Number(cssVar("--sf-line-opacity")),
      };
      const setData = (id: string, data: GeoJSON.FeatureCollection) => {
        const s = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (s) s.setData(data);
        else map.addSource(id, { type: "geojson", data });
      };
      setData("ov-gtc-axis", src.gtcAxis);
      setData("ov-gtc-gate", src.gtcGate);
      setData("ov-gtc-hit", src.gtcHit);
      setData("ov-corridor", src.corridor);
      setData("ov-radial", src.radial);

      const before = map.getLayer("hub-casing") ? "hub-casing" : undefined;
      if (!map.getLayer("ov-gtc-axis")) {
        map.addLayer(
          {
            id: "ov-gtc-axis",
            type: "line",
            source: "ov-gtc-axis",
            layout: { "line-cap": "round" },
            paint: {
              "line-color": sf.gtc,
              "line-width": 1.2,
              "line-opacity": 0.7,
              "line-dasharray": [2, 2],
            },
          },
          before
        );
      }
      if (!map.getLayer("ov-gtc-gate")) {
        map.addLayer(
          {
            id: "ov-gtc-gate",
            type: "line",
            source: "ov-gtc-gate",
            layout: { "line-cap": "round" },
            paint: {
              "line-color": sf.gtc,
              "line-width": 2.2,
              "line-opacity": 0.9,
            },
          },
          before
        );
      }
      // Larger hit area for thin GTC gates.
      if (!map.getLayer("ov-gtc-hit")) {
        map.addLayer(
          {
            id: "ov-gtc-hit",
            type: "circle",
            source: "ov-gtc-hit",
            paint: {
              "circle-color": sf.gtc,
              "circle-radius": 8,
              "circle-opacity": 0.01,
            },
          },
          before
        );
      }
      if (!map.getLayer("ov-corridor")) {
        map.addLayer(
          {
            id: "ov-corridor",
            type: "line",
            source: "ov-corridor",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": sf.transmission,
              "line-width": 1.35,
              "line-opacity": sf.lineOpacity,
            },
          },
          before
        );
      }
      // Larger hit area for transmission corridors.
      if (!map.getLayer("ov-corridor-hit")) {
        map.addLayer(
          {
            id: "ov-corridor-hit",
            type: "line",
            source: "ov-corridor",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": sf.transmission,
              "line-width": 12,
              "line-opacity": 0.01,
            },
          },
          before
        );
      }
      if (!map.getLayer("ov-radial")) {
        const radialPaint: maplibregl.CircleLayerSpecification["paint"] = {
          "circle-color": "transparent",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 4, 8, 6, 12, 9],
        };
        map.addLayer({
          id: "ov-radial-halo",
          type: "circle",
          source: "ov-radial",
          paint: {
            ...radialPaint,
            "circle-stroke-color": sf.radialHalo,
            "circle-stroke-width": 3,
          },
        }, "load-zone-casing");
        map.addLayer({
          id: "ov-radial",
          type: "circle",
          source: "ov-radial",
          paint: {
            ...radialPaint,
            "circle-stroke-color": sf.radial,
            "circle-stroke-width": 2,
          },
        }, "load-zone-casing");
      }

      map.setPaintProperty("ov-gtc-axis", "line-color", sf.gtc);
      map.setPaintProperty("ov-gtc-gate", "line-color", sf.gtc);
      map.setPaintProperty("ov-gtc-hit", "circle-color", sf.gtc);
      map.setPaintProperty("ov-corridor", "line-color", sf.transmission);
      map.setPaintProperty("ov-corridor-hit", "line-color", sf.transmission);
      map.setPaintProperty("ov-corridor", "line-opacity", sf.lineOpacity);
      map.setPaintProperty("ov-radial", "circle-stroke-color", sf.radial);
      map.setPaintProperty("ov-radial-halo", "circle-stroke-color", sf.radialHalo);
      const filt = (
        isolatedConstraint
          ? ["==", ["get", "constraint_key"], isolatedConstraint]
          : ["all"]
      ) as maplibregl.FilterSpecification;
      for (const id of ["ov-gtc-axis", "ov-gtc-gate", "ov-gtc-hit", "ov-radial", "ov-radial-halo"])
        map.setFilter(id, filt);
      map.setFilter("ov-corridor", filt);
      map.setFilter("ov-corridor-hit", filt);
    };

    apply();
  }, [
    overview,
    showConstraints,
    isolatedConstraint,
    sourcesReady,
    theme,
    selectedSpId,
    reach,
    focusReach,
  ]);

  // Preview constraints on hover; touch screens select on tap.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !sourcesReady || !map.getLayer("ov-gtc-hit")) return;

    const hitLayers = ["ov-gtc-hit", "ov-corridor-hit"];
    const overSettlementPoint = (e: maplibregl.MapLayerMouseEvent) =>
      map.queryRenderedFeatures(e.point, { layers: ["sps", "load-zone-diamonds"] }).length > 0;
    const keyAt = (e: maplibregl.MapLayerMouseEvent) =>
      e.features?.[0]?.properties?.constraint_key as string | undefined;
    const kindAt = (e: maplibregl.MapLayerMouseEvent) =>
      e.features?.[0]?.properties?.ctype === "transmission" ? "transmission" : "gtc";
    const onEnter = (e: maplibregl.MapLayerMouseEvent) => {
      if (overStickyNodeCard() || overSettlementPoint(e)) return;
      const key = keyAt(e);
      if (!key) return;
      map.getCanvas().style.cursor = "pointer";
      setPopover({ name: key, kind: kindAt(e), x: e.point.x, y: e.point.y });
      callbacksRef.current.onIsolateConstraint?.(key);
      callbacksRef.current.onConstraintPreview?.(key);
    };
    const onMove = (e: maplibregl.MapLayerMouseEvent) => {
      if (overStickyNodeCard() || overSettlementPoint(e)) return;
      const key = keyAt(e);
      if (key) setPopover({ name: key, kind: kindAt(e), x: e.point.x, y: e.point.y });
    };
    const onLeave = () => {
      if (overStickyNodeCard()) return;
      map.getCanvas().style.cursor = "";
      setPopover(null);
      callbacksRef.current.onIsolateConstraint?.(null);
      callbacksRef.current.onConstraintPreview?.(null);
    };
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      if (overSettlementPoint(e)) return;
      const key = keyAt(e);
      if (!key) return;
      e.preventDefault();
      callbacksRef.current.onConstraintSelect?.(key);
      setPopover(null);
    };
    if (!tapOnly) {
      map.on("mouseenter", hitLayers, onEnter);
      map.on("mousemove", hitLayers, onMove);
      map.on("mouseleave", hitLayers, onLeave);
    }
    map.on("click", hitLayers, onClick);
    return () => {
      if (!tapOnly) {
        map.off("mouseenter", hitLayers, onEnter);
        map.off("mousemove", hitLayers, onMove);
        map.off("mouseleave", hitLayers, onLeave);
      }
      map.off("click", hitLayers, onClick);
    };
  }, [sourcesReady, tapOnly]);

  const visiblePopover = showConstraints && !tapOnly ? popover : null;

  return (
    <>
      <div
        ref={containerRef}
        style={{ width: "100%", height: "100%", position: "relative" }}
      >
        {visiblePopover && (
          <OverviewPopover
            name={visiblePopover.name}
            kind={visiblePopover.kind}
            members={visiblePopover.members}
            meta={visiblePopover.meta}
            x={visiblePopover.x}
            y={visiblePopover.y}
            containerWidth={containerWidth}
            onRowHover={(key) => {
              onIsolateConstraint?.(key);
              onConstraintPreview?.(key);
            }}
            onRowClick={(key) => {
              onConstraintSelect?.(key);
              setPopover(null);
            }}
            onLeave={() => {
              onIsolateConstraint?.(null);
              onConstraintPreview?.(null);
              setPopover(null);
            }}
          />
        )}
      </div>
      <style>{`
        .maplibregl-ctrl-group {
          background: var(--bg-panel) !important;
          border: 1px solid var(--border) !important;
        }
        .maplibregl-ctrl-group button {
          background: transparent !important;
          border: none !important;
          padding: 0 !important;
        }
        /* maplibre ships black control glyphs, so the dark theme inverts them.
           Light must NOT invert, or the icons go white-on-white. */
        .maplibregl-ctrl-zoom-in .maplibregl-ctrl-icon,
        .maplibregl-ctrl-zoom-out .maplibregl-ctrl-icon {
          filter: invert(1) opacity(0.6);
        }
        :root[data-theme='light'] .maplibregl-ctrl-zoom-in .maplibregl-ctrl-icon,
        :root[data-theme='light'] .maplibregl-ctrl-zoom-out .maplibregl-ctrl-icon {
          filter: opacity(0.65);
        }
        .map-alarm-halo {
          width: 32px;
          height: 32px;
          pointer-events: none;
        }
        .map-alarm-halo::after {
          content: "";
          position: absolute;
          inset: 0;
          box-sizing: border-box;
          border: 2px solid var(--alarm-halo);
          border-radius: 50%;
          box-shadow: 0 0 8px var(--alarm-halo);
          animation: map-alarm-halo-pulse 1.8s ease-out infinite;
        }
        @keyframes map-alarm-halo-pulse {
          0% { opacity: 0.95; transform: scale(0.45); }
          72% { opacity: 0; transform: scale(1.45); }
          100% { opacity: 0; transform: scale(1.45); }
        }
        @media (prefers-reduced-motion: reduce) {
          .map-alarm-halo::after {
            animation: none;
            opacity: 0.9;
            transform: scale(0.8);
          }
        }
      `}</style>
    </>
  );
}
