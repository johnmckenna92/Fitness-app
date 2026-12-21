import type { WorkoutSessionType } from "../types/training";

export interface ConditioningPreset {
  id: string;
  title: string;
  sessionType: Extract<WorkoutSessionType, "class_conditioning" | "cardio">;
  defaultMinutes: number;
}

// Strictly generic UK class & conditioning presets — zero trademarked class names.
export const CONDITIONING_PRESETS: ConditioningPreset[] = [
  { id: "indoor_cycling", title: "Indoor Cycling / Spin Class", sessionType: "cardio", defaultMinutes: 45 },
  { id: "barbell_studio", title: "Barbell Studio Class", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "combat_kickboxing", title: "Combat / Kickboxing Class", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "hiit_bootcamp", title: "HIIT / Bootcamp", sessionType: "class_conditioning", defaultMinutes: 40 },
  { id: "circuit_training", title: "Circuit Training", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "kettlebell_class", title: "Kettlebell Class", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "pilates", title: "Pilates", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "yoga_mobility", title: "Yoga / Mobility", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "boxing_boxercise", title: "Boxing / Boxercise", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "functional_turf", title: "Functional Conditioning / Turf", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "swimming", title: "Swimming", sessionType: "cardio", defaultMinutes: 35 },
];
