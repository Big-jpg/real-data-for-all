export type HeatmapMetric = "volume" | "velocity";

export const fixedHeatmapThresholds = {
  volume: [5, 20, 60, 180],
  velocity: [1, 3, 8, 15],
} as const satisfies Record<HeatmapMetric, readonly number[]>;

export function heatmapBin(value: number, thresholds: readonly number[]) {
  const index = thresholds.findIndex(threshold => value <= threshold);
  return index === -1 ? thresholds.length + 1 : index + 1;
}
