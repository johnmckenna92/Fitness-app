import { MeasurementCadence, MeasurementSite } from "../types/database";

export type MeasurementUnit = "cm" | "in";
export type BodyMapFigure = "male" | "female";
export const BODY_MAP_FIGURE_PREFIX = "@body_map_figure_";
export const MEASUREMENT_UNIT_PREFIX = "@measurement_unit_";

export interface MeasurementPinPoint {
  xPct: number;
  yPct: number;
}

export interface MeasurementBandSpan {
  x1Pct: number;
  x2Pct: number;
  yPct: number;
  sagPct: number;
}

export interface MeasurementSiteMeta {
  site: MeasurementSite;
  label: string;
  shortLabel: string;
  group: "upper" | "core" | "lower";
  // Normalised percentage coordinates (0..100) on the 3:4 front studio renders
  anchorMale: MeasurementPinPoint;
  anchorFemale: MeasurementPinPoint;
  bandMale: MeasurementBandSpan;
  bandFemale: MeasurementBandSpan;
  cameraScale: number;
  cue: string;
  exampleCm: string;
  exampleIn: string;
}

export const GUIDED_WALKTHROUGH_ORDER: MeasurementSite[] = [
  "neck",
  "shoulders",
  "chest",
  "left_arm",
  "right_arm",
  "waist",
  "hips",
  "left_thigh",
  "right_thigh",
  "left_calf",
  "right_calf",
];

export const MEASUREMENT_SITES: MeasurementSiteMeta[] = [
  {
    site: "neck",
    label: "Neck",
    shortLabel: "Neck",
    group: "upper",
    anchorMale: { xPct: 50, yPct: 18.5 },
    anchorFemale: { xPct: 50, yPct: 18.5 },
    bandMale: { x1Pct: 44.5, x2Pct: 55.5, yPct: 18.5, sagPct: 0.8 },
    bandFemale: { x1Pct: 44.5, x2Pct: 55.5, yPct: 18.5, sagPct: 0.8 },
    cameraScale: 1.62,
    cue: "Neck: measure just below the Adam's apple, looking straight ahead.",
    exampleCm: "38.0",
    exampleIn: "15.0",
  },
  {
    site: "shoulders",
    label: "Shoulders",
    shortLabel: "Shoulders",
    group: "upper",
    anchorMale: { xPct: 50, yPct: 24.0 },
    anchorFemale: { xPct: 50, yPct: 24.5 },
    bandMale: { x1Pct: 33.5, x2Pct: 66.5, yPct: 24.0, sagPct: 1.4 },
    bandFemale: { x1Pct: 34.5, x2Pct: 65.5, yPct: 24.5, sagPct: 1.4 },
    cameraScale: 1.46,
    cue: "Shoulders: widest point across both deltoids with arms relaxed at your sides.",
    exampleCm: "116.0",
    exampleIn: "45.5",
  },
  {
    site: "chest",
    label: "Chest",
    shortLabel: "Chest",
    group: "upper",
    anchorMale: { xPct: 50, yPct: 30.5 },
    anchorFemale: { xPct: 50, yPct: 31.0 },
    bandMale: { x1Pct: 38.5, x2Pct: 61.5, yPct: 30.5, sagPct: 1.3 },
    bandFemale: { x1Pct: 39.0, x2Pct: 61.0, yPct: 31.0, sagPct: 1.3 },
    cameraScale: 1.5,
    cue: "Chest: level around the nipple line after a calm, relaxed exhale.",
    exampleCm: "102.0",
    exampleIn: "40.0",
  },
  {
    site: "waist",
    label: "Waist",
    shortLabel: "Waist",
    group: "core",
    anchorMale: { xPct: 50, yPct: 40.5 },
    anchorFemale: { xPct: 50, yPct: 39.5 },
    bandMale: { x1Pct: 39.5, x2Pct: 60.5, yPct: 40.5, sagPct: 1.3 },
    bandFemale: { x1Pct: 40.0, x2Pct: 60.0, yPct: 39.5, sagPct: 1.3 },
    cameraScale: 1.52,
    cue: "Waist: narrowest point above your navel, relaxed exhale without drawing in.",
    exampleCm: "82.5",
    exampleIn: "32.5",
  },
  {
    site: "hips",
    label: "Hips",
    shortLabel: "Hips",
    group: "core",
    anchorMale: { xPct: 50, yPct: 48.0 },
    anchorFemale: { xPct: 50, yPct: 48.5 },
    bandMale: { x1Pct: 38.0, x2Pct: 62.0, yPct: 48.0, sagPct: 1.4 },
    bandFemale: { x1Pct: 37.5, x2Pct: 62.5, yPct: 48.5, sagPct: 1.4 },
    cameraScale: 1.5,
    cue: "Hips: widest point around the glutes with feet together and tape level.",
    exampleCm: "98.0",
    exampleIn: "38.5",
  },
  {
    site: "left_arm",
    label: "Left Arm",
    shortLabel: "L Arm",
    group: "upper",
    anchorMale: { xPct: 64.5, yPct: 33.5 },
    anchorFemale: { xPct: 64.0, yPct: 34.0 },
    bandMale: { x1Pct: 61.0, x2Pct: 68.0, yPct: 33.5, sagPct: 0.7 },
    bandFemale: { x1Pct: 61.0, x2Pct: 67.5, yPct: 34.0, sagPct: 0.7 },
    cameraScale: 1.62,
    cue: "Left Arm: mid-bicep halfway between shoulder and elbow, arm relaxed.",
    exampleCm: "34.0",
    exampleIn: "13.5",
  },
  {
    site: "right_arm",
    label: "Right Arm",
    shortLabel: "R Arm",
    group: "upper",
    anchorMale: { xPct: 35.5, yPct: 33.5 },
    anchorFemale: { xPct: 35.8, yPct: 34.0 },
    bandMale: { x1Pct: 32.0, x2Pct: 39.0, yPct: 33.5, sagPct: 0.7 },
    bandFemale: { x1Pct: 32.5, x2Pct: 39.0, yPct: 34.0, sagPct: 0.7 },
    cameraScale: 1.62,
    cue: "Right Arm: mid-bicep halfway between shoulder and elbow, arm relaxed.",
    exampleCm: "34.0",
    exampleIn: "13.5",
  },
  {
    site: "left_thigh",
    label: "Left Thigh",
    shortLabel: "L Thigh",
    group: "lower",
    anchorMale: { xPct: 56.9, yPct: 61.0 },
    anchorFemale: { xPct: 56.5, yPct: 61.0 },
    bandMale: { x1Pct: 51.4, x2Pct: 62.3, yPct: 61.0, sagPct: 0.9 },
    bandFemale: { x1Pct: 51.4, x2Pct: 62.3, yPct: 61.0, sagPct: 0.9 },
    cameraScale: 1.6,
    cue: "Left Thigh: mid-thigh halfway between hip crease and kneecap, weight even.",
    exampleCm: "56.0",
    exampleIn: "22.0",
  },
  {
    site: "right_thigh",
    label: "Right Thigh",
    shortLabel: "R Thigh",
    group: "lower",
    anchorMale: { xPct: 43.1, yPct: 61.0 },
    anchorFemale: { xPct: 43.5, yPct: 61.0 },
    bandMale: { x1Pct: 37.7, x2Pct: 48.6, yPct: 61.0, sagPct: 0.9 },
    bandFemale: { x1Pct: 37.7, x2Pct: 48.6, yPct: 61.0, sagPct: 0.9 },
    cameraScale: 1.6,
    cue: "Right Thigh: mid-thigh halfway between hip crease and kneecap, weight even.",
    exampleCm: "56.0",
    exampleIn: "22.0",
  },
  {
    site: "left_calf",
    label: "Left Calf",
    shortLabel: "L Calf",
    group: "lower",
    anchorMale: { xPct: 57.9, yPct: 79.0 },
    anchorFemale: { xPct: 57.5, yPct: 79.0 },
    bandMale: { x1Pct: 53.8, x2Pct: 61.9, yPct: 79.0, sagPct: 0.8 },
    bandFemale: { x1Pct: 53.8, x2Pct: 61.9, yPct: 79.0, sagPct: 0.8 },
    cameraScale: 1.62,
    cue: "Left Calf: widest point of the calf muscle while standing flat-footed.",
    exampleCm: "37.5",
    exampleIn: "14.8",
  },
  {
    site: "right_calf",
    label: "Right Calf",
    shortLabel: "R Calf",
    group: "lower",
    anchorMale: { xPct: 42.1, yPct: 79.0 },
    anchorFemale: { xPct: 42.5, yPct: 79.0 },
    bandMale: { x1Pct: 38.1, x2Pct: 46.2, yPct: 79.0, sagPct: 0.8 },
    bandFemale: { x1Pct: 38.1, x2Pct: 46.2, yPct: 79.0, sagPct: 0.8 },
    cameraScale: 1.62,
    cue: "Right Calf: widest point of the calf muscle while standing flat-footed.",
    exampleCm: "37.5",
    exampleIn: "14.8",
  },
];

export const MEASUREMENT_SITE_MAP: Record<MeasurementSite, MeasurementSiteMeta> =
  MEASUREMENT_SITES.reduce((acc, item) => {
    acc[item.site] = item;
    return acc;
  }, {} as Record<MeasurementSite, MeasurementSiteMeta>);

export const CADENCE_LABELS: Record<MeasurementCadence, string> = {
  one_off: "One-off",
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  monthly: "Monthly",
};

const CM_PER_INCH = 2.54;

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH;
}

export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH;
}

export function formatMeasurementValue(
  valueCm: number | null | undefined,
  unit: MeasurementUnit
): string {
  if (valueCm === null || valueCm === undefined || !Number.isFinite(Number(valueCm))) {
    return "—";
  }
  const cm = Number(valueCm);
  if (unit === "in") {
    return `${cmToInches(cm).toFixed(1)} in`;
  }
  return `${cm.toFixed(1)} cm`;
}

export function formatMeasurementDelta(
  deltaCm: number | null | undefined,
  unit: MeasurementUnit
): string {
  if (deltaCm === null || deltaCm === undefined || !Number.isFinite(Number(deltaCm))) {
    return "—";
  }
  const num = Number(deltaCm);
  const converted = unit === "in" ? cmToInches(num) : num;
  if (Math.abs(converted) < 0.05) {
    return unit === "in" ? "0.0 in" : "0.0 cm";
  }
  const sign = converted > 0 ? "+" : "";
  return `${sign}${converted.toFixed(1)} ${unit}`;
}
