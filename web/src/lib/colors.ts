// Data palettes for map values and annotations.

import { currentTheme, type Theme } from "./theme";

const rgb = (c: readonly number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
function rgbMix(from: readonly number[], to: readonly number[], m: number): string {
  const k = Math.max(0, Math.min(1, m));
  return rgb([
    Math.round(from[0] + (to[0] - from[0]) * k),
    Math.round(from[1] + (to[1] - from[1]) * k),
    Math.round(from[2] + (to[2] - from[2]) * k),
  ]);
}

// Light-map neutral that remains visible on a white background.
const NEUTRAL_LIGHT = [216, 222, 230];

// LMP colors: blue for low prices and orange for high prices.
export const EXTREME_PRICE_THRESHOLD = 500;
type ScaleControl = readonly [value: number, position: number];
const MINI_MAP_LMP_SCALE_CONTROLS: readonly ScaleControl[] = [
  [-50, 0], [-20, .14], [0, .3], [10, .4], [20, .46], [25, .5], [30, .54], [40, .6], [50, .65], [60, .69], [75, .74], [100, .8], [125, .84], [150, .87], [175, .895], [200, .915], [225, .93], [250, .945], [300, .965], [350, .978], [400, .987], [450, .994], [500, 1],
];
const LMP_SCALE_CONTROLS: readonly ScaleControl[] = [
  [-100, 0], [-25, .12], [0, .26], [10, .39], [25, .50], [40, .56],
  [60, .61], [100, .65], [250, .69], [500, .73], [750, .78], [1000, .83],
  [1500, .89], [2000, .95], [2500, 1],
];
export const LMP_BUCKET_EDGES: readonly number[] = [
  -100, -50, -25, -10, -5, -2, 0, 10, 15, 20, 25, 30,
  40, 60, 100, 250, 500, 750, 1000, 1500, 2000, 2500,
];
export const FORECAST_ERROR_SCALE_CONTROLS: readonly ScaleControl[] = [
  [10, 0], [25, .2], [50, .42], [75, .58], [100, .7], [125, .78], [150, .84], [175, .88], [200, .91], [225, .93], [250, .945], [300, .965], [350, .978], [400, .987], [450, .994], [500, 1],
];
const CONGESTION_NEUTRAL_LIMIT = .25;
const CONGESTION_SCALE_CONTROLS: readonly ScaleControl[] = [
  [CONGESTION_NEUTRAL_LIMIT, 0], [1, .05], [3, .10], [5, .15], [10, .21],
  [25, .31], [50, .41], [100, .52], [150, .60], [200, .67], [350, .80],
  [500, .89], [650, .95], [1000, 1],
];
const CONGESTION_POSITIVE_EDGES = [
  CONGESTION_NEUTRAL_LIMIT, 2, 3, 4, 5, 10, 25, 100, 200, 350, 650,
];
export const CONGESTION_BUCKET_EDGES: readonly number[] = [
  ...CONGESTION_POSITIVE_EDGES.map((value) => -value).reverse(),
  ...CONGESTION_POSITIVE_EDGES,
];
function scalePosition(value: number, controls: readonly ScaleControl[]): number {
  if (value <= controls[0][0]) return controls[0][1];
  const last = controls[controls.length - 1];
  if (value >= last[0]) return last[1];
  for (let i = 1; i < controls.length; i += 1) {
    const [rightValue, rightPosition] = controls[i];
    if (value <= rightValue) {
      const [leftValue, leftPosition] = controls[i - 1];
      return leftPosition + (value - leftValue) / (rightValue - leftValue) * (rightPosition - leftPosition);
    }
  }
  return last[1];
}
export function normalizeLmp(value: number | null): number {
  return value == null || !isFinite(value) ? .5 : scalePosition(value, LMP_SCALE_CONTROLS);
}

export interface LmpStats {
  min: number;
  max: number;
  n: number;
  hasLocalExtreme: boolean;
}


export function computeLmpStats(
  values: Array<number | null | undefined>
): LmpStats {
  let min = Infinity;
  let max = -Infinity;
  let n = 0;
  for (const v of values) {
    if (v == null || !isFinite(v)) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    n += 1;
  }
  return n ? { min, max, n, hasLocalExtreme: false } : { min: 0, max: 0, n: 0, hasLocalExtreme: false };
}

export function normalizeMiniMapLmp(value: number | null): number {
  return value == null || !isFinite(value) ? .5 : scalePosition(value, MINI_MAP_LMP_SCALE_CONTROLS);
}

export function localExtremeThreshold(
  values: Array<number | null | undefined>,
  positiveOnly = false
): number | null {
  const valid = values.filter(
    (value): value is number => value != null && isFinite(value) && (!positiveOnly || value > 0)
  );
  return topExtremeThreshold(valid);
}

function topExtremeThreshold(values: number[]): number | null {
  if (!values.length) return null;
  const rank = Math.ceil(values.length * 0.01);
  const eligible = values.filter((value) => value >= EXTREME_PRICE_THRESHOLD);
  if (eligible.length < rank) return null;
  eligible.sort((a, b) => b - a);
  return eligible[rank - 1];
}

export interface CongestionExtremeThresholds {
  negative: number | null;
  positive: number | null;
}

export function localCongestionExtremeThresholds(
  values: Array<number | null | undefined>
): CongestionExtremeThresholds {
  const negatives: number[] = [];
  const positives: number[] = [];
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    if (value < 0) negatives.push(-value);
    if (value > 0) positives.push(value);
  }
  const negativeMagnitude = topExtremeThreshold(negatives);
  return {
    negative: negativeMagnitude == null ? null : -negativeMagnitude,
    positive: topExtremeThreshold(positives),
  };
}

export function isLocalExtreme(value: number | null, threshold: number | null): boolean {
  return value != null && isFinite(value) && threshold != null && value >= threshold;
}

const LMP_BLUE = [59, 130, 246];
const LMP_CREAM = [226, 232, 200];
const LMP_ORANGE = [249, 115, 22];
const LMP_BLUE_LIGHT = [47, 111, 214];
const LMP_ORANGE_LIGHT = [217, 102, 15];

function lmpPaletteColor(norm: number, theme: Theme, mid: readonly number[]): string {
  const light = theme === "light";
  const cold = light ? LMP_BLUE_LIGHT : LMP_BLUE;
  const warm = light ? LMP_ORANGE_LIGHT : LMP_ORANGE;
  const t = Math.max(0, Math.min(1, norm));
  return t < .5 ? rgbMix(cold, mid, t * 2) : rgbMix(mid, warm, (t - .5) * 2);
}

export function lmpColor(norm: number, theme: Theme = currentTheme()): string {
  return lmpPaletteColor(norm, theme, theme === "light" ? NEUTRAL_LIGHT : LMP_CREAM);
}

export interface CongestionStats {
  min: number;
  max: number;
  n: number;
  hasLocalExtreme: boolean;
}

export function computeCongestionStats(
  values: Array<number | null | undefined>
): CongestionStats {
  let min = 0;
  let max = 0;
  let n = 0;
  for (const v of values) {
    if (v == null || !isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    n += 1;
  }
  return { min, max, n, hasLocalExtreme: false };
}

export function normalizeCongestion(value: number | null): number {
  if (value == null || !isFinite(value)) return 0;
  return Math.sign(value) * scalePosition(Math.abs(value), CONGESTION_SCALE_CONTROLS);
}

export function congestionBucketIndex(value: number): number {
  if (Math.abs(value) <= CONGESTION_NEUTRAL_LIMIT) return CONGESTION_POSITIVE_EDGES.length;
  return priceBucketIndex(value, CONGESTION_BUCKET_EDGES);
}

export function lmpBucketIndex(value: number): number {
  return priceBucketIndex(value, LMP_BUCKET_EDGES);
}

function priceBucketIndex(value: number, edges: readonly number[]): number {
  const index = edges.findIndex((edge) => value < edge);
  return index === -1 ? edges.length : index;
}

export function normalizeForecastError(value: number | null): number {
  if (value == null || !isFinite(value)) return 0;
  return Math.sign(value) * scalePosition(Math.abs(value), FORECAST_ERROR_SCALE_CONTROLS);
}

// Congestion: blue for export-side and red for import-side values.
const MC_BLUE = [59, 130, 246];
const MC_CREAM = [232, 226, 215];
const MC_RED = [239, 68, 68];
const MC_BLUE_LIGHT = [47, 111, 214];
const MC_RED_LIGHT = [214, 59, 59];
export function congestionAlarmColor(theme: Theme = currentTheme()): string {
  return congestionColor(1, theme);
}

function congestionPaletteColor(norm: number, theme: Theme, mid: readonly number[]): string {
  const light = theme === "light";
  const neg = light ? MC_BLUE_LIGHT : MC_BLUE;
  const pos = light ? MC_RED_LIGHT : MC_RED;
  const t = Math.max(-1, Math.min(1, norm));
  return rgbMix(mid, t > 0 ? pos : neg, Math.abs(t));
}

export function congestionColor(norm: number, theme: Theme = currentTheme()): string {
  return congestionPaletteColor(norm, theme, theme === "light" ? NEUTRAL_LIGHT : MC_CREAM);
}

type MapColorStop = readonly [price: number, light: readonly number[], dark: readonly number[]];
const MAP_BLUE_LOW: MapColorStop = [-10, [147, 197, 253], [74, 99, 139]];
// The cool ramp ends at zero; zero itself uses the warm stop.
const MAP_ZERO_COOL: MapColorStop = [0, [226, 232, 240], [51, 65, 85]];
const MAP_ZERO_WARM: MapColorStop = [0, [254, 243, 199], [253, 230, 138]];
const CONGESTION_MAP_COLORS: readonly MapColorStop[] = [
  [-650, [30, 58, 138], [59, 130, 246]],
  [-100, [59, 130, 246], [78, 125, 201]],
  MAP_BLUE_LOW,
  MAP_ZERO_COOL,
  MAP_ZERO_WARM,
  [10, [247, 237, 237], [137, 87, 98]],
  [100, [239, 68, 68], [214, 91, 104]],
  [650, [153, 27, 27], [239, 68, 68]],
];
const LMP_MAP_COLORS: readonly MapColorStop[] = [
  [-100, [30, 58, 138], [59, 130, 246]],
  [-25, [96, 165, 250], [78, 125, 201]],
  MAP_BLUE_LOW,
  MAP_ZERO_COOL,
  MAP_ZERO_WARM,
  [10, [254, 237, 186], [252, 214, 108]],
  [25, [253, 230, 138], [251, 191, 88]],
  [100, [217, 119, 50], [221, 134, 62]],
  [2500, [154, 52, 18], [249, 115, 22]],
];

// Convert once per stop so MapLibre can receive interpolated colors as sRGB.
function srgbToOklab([red, green, blue]: readonly number[]) {
  const linear = (byte: number) => {
    const value = byte / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const r = linear(red);
  const g = linear(green);
  const b = linear(blue);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    lightness: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  };
}

function oklabToRgb(lightness: number, a: number, b: number): string {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  const byte = (linear: number) => {
    const value = Math.max(0, Math.min(1, linear));
    return Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
  };
  return rgb([
    byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    byte(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ]);
}

function prepareMapStops(colors: readonly MapColorStop[], positionForPrice: (price: number) => number) {
  return colors.map(([price, light, dark]) => ({
    position: positionForPrice(price),
    light: { rgb: rgb(light), lab: srgbToOklab(light) },
    dark: { rgb: rgb(dark), lab: srgbToOklab(dark) },
  }));
}

const CONGESTION_MAP_STOPS = prepareMapStops(CONGESTION_MAP_COLORS, (price) => (normalizeCongestion(price) + 1) / 2);
const LMP_MAP_STOPS = prepareMapStops(LMP_MAP_COLORS, normalizeLmp);

function mapColor(stops: ReturnType<typeof prepareMapStops>, position: number, theme: Theme, fromBelow = false): string {
  const right = stops.findIndex((stop) => position < stop.position || (fromBelow && position === stop.position));
  if (right === -1) return stops[stops.length - 1][theme].rgb;
  const end = stops[right];
  if (right === 0 || position === end.position) return end[theme].rgb;
  const start = stops[right - 1];
  if (position === start.position) return start[theme].rgb;
  const weight = (position - start.position) / (end.position - start.position);
  const from = start[theme].lab;
  const to = end[theme].lab;
  return oklabToRgb(
    from.lightness + (to.lightness - from.lightness) * weight,
    from.a + (to.a - from.a) * weight,
    from.b + (to.b - from.b) * weight,
  );
}

export function congestionMapColor(norm: number, theme: Theme = currentTheme()): string {
  // Small negative congestion values normalize to -0 in the central bucket.
  const fromBelow = norm < 0 || Object.is(norm, -0);
  return mapColor(CONGESTION_MAP_STOPS, (norm + 1) / 2, theme, fromBelow);
}

export function lmpMapColor(position: number, theme: Theme = currentTheme()): string {
  return mapColor(LMP_MAP_STOPS, position, theme);
}

export function congestionMapHaloColor(sign: -1 | 1, theme: Theme = currentTheme()): string {
  return theme === "dark" ? congestionMapColor(sign, theme) : congestionColor(sign, theme);
}

function mapGradientCss(stops: ReturnType<typeof prepareMapStops>, theme: Theme): string {
  const colors = stops.map((stop) => `${stop[theme].rgb} ${stop.position * 100}%`);
  return `linear-gradient(to right in oklab, ${colors.join(", ")})`;
}

export function congestionMapGradientCss(theme: Theme = currentTheme()): string {
  return mapGradientCss(CONGESTION_MAP_STOPS, theme);
}

export function lmpGradientCss(theme: Theme = currentTheme()): string {
  return mapGradientCss(LMP_MAP_STOPS, theme);
}

// Shift-factor signs use a separate negative/positive palette.
export const SF_NEGATIVE_COLOR = "#d382ae";
export const SF_POSITIVE_COLOR = "#4aa892";

export function shiftFactorColor(sf: number): string {
  return sf < 0 ? SF_NEGATIVE_COLOR : SF_POSITIVE_COLOR;
}

// Forecast error is forecast minus realized congestion.
const ERROR_EMERALD = [52, 211, 153]; // under-forecast
const ERROR_CREAM = MC_CREAM; // on target
const ERROR_MAGENTA = [244, 114, 182]; // over-forecast
const ERROR_EMERALD_LIGHT = [16, 185, 129];
const ERROR_MAGENTA_LIGHT = [236, 72, 153];

const ERROR_USE_CONGESTION: boolean = true;

function errorAnchors(theme: Theme) {
  const light = theme === "light";
  if (ERROR_USE_CONGESTION) {
    return {
      neg: light ? MC_BLUE_LIGHT : MC_BLUE,
      mid: light ? NEUTRAL_LIGHT : MC_CREAM,
      pos: light ? MC_RED_LIGHT : MC_RED,
    };
  }
  return {
    neg: light ? ERROR_EMERALD_LIGHT : ERROR_EMERALD,
    mid: light ? NEUTRAL_LIGHT : ERROR_CREAM,
    pos: light ? ERROR_MAGENTA_LIGHT : ERROR_MAGENTA,
  };
}

export function forecastErrorColor(
  norm: number,
  theme: Theme = currentTheme()
): string {
  const { neg, mid, pos } = errorAnchors(theme);
  const t = Math.max(-1, Math.min(1, norm));
  return rgbMix(mid, t > 0 ? pos : neg, Math.abs(t));
}

export function forecastErrorGradientCss(theme: Theme = currentTheme()): string {
  const { neg, mid, pos } = errorAnchors(theme);
  return `linear-gradient(to right, ${rgb(neg)}, ${rgb(mid)}, ${rgb(pos)})`;
}

export const CLUSTER_GRAY = "#3a4451";

const CLUSTER_PALETTE = [
  "#38bdf8", // sky
  "#f97316", // orange
  "#a78bfa", // violet
  "#34d399", // emerald
  "#f472b6", // pink
  "#facc15", // yellow
  "#22d3ee", // cyan
];

export function clusterColor(
  clusterId: number | null | undefined,
  tightSet: Set<number>
): string {
  if (clusterId == null || !tightSet.has(clusterId)) return CLUSTER_GRAY;
  const ordered = Array.from(tightSet).sort((a, b) => a - b);
  const idx = ordered.indexOf(clusterId);
  return CLUSTER_PALETTE[
    (idx < 0 ? 0 : idx) % CLUSTER_PALETTE.length
  ];
}
