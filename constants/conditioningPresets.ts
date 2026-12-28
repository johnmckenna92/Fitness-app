import type { WorkoutSessionType } from "../types/training";

export type ConditioningPresetGroup = "cardio" | "classes";

export interface ConditioningPreset {
  id: string;
  title: string;
  group: ConditioningPresetGroup;
  sessionType: Extract<WorkoutSessionType, "class_conditioning" | "cardio">;
  defaultMinutes: number;
}

// Strictly generic UK cardio & class presets — zero trademarked names.
export const CONDITIONING_PRESETS: ConditioningPreset[] = [
  // Cardio
  { id: "outdoor_run", title: "Outdoor Run", group: "cardio", sessionType: "cardio", defaultMinutes: 30 },
  { id: "treadmill_run", title: "Treadmill Run", group: "cardio", sessionType: "cardio", defaultMinutes: 30 },
  { id: "cycling", title: "Cycling", group: "cardio", sessionType: "cardio", defaultMinutes: 45 },
  { id: "rowing", title: "Rowing", group: "cardio", sessionType: "cardio", defaultMinutes: 30 },
  { id: "swimming", title: "Swimming", group: "cardio", sessionType: "cardio", defaultMinutes: 35 },
  { id: "incline_walk", title: "Incline Walk", group: "cardio", sessionType: "cardio", defaultMinutes: 30 },
  { id: "cross_trainer", title: "Cross Trainer", group: "cardio", sessionType: "cardio", defaultMinutes: 30 },

  // Classes & Conditioning
  { id: "indoor_cycling", title: "Indoor Cycling", group: "classes", sessionType: "cardio", defaultMinutes: 45 },
  { id: "barbell_studio", title: "Barbell Studio Class", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "hiit_bootcamp", title: "HIIT / Bootcamp", group: "classes", sessionType: "class_conditioning", defaultMinutes: 40 },
  { id: "circuit_training", title: "Circuit Training", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "kettlebell_class", title: "Kettlebell Class", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "pilates", title: "Pilates", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "yoga_mobility", title: "Yoga / Mobility", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "boxing_padwork", title: "Boxing / Padwork", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "combat_kickboxing", title: "Combat / Kickboxing", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
  { id: "functional_conditioning", title: "Functional Conditioning", group: "classes", sessionType: "class_conditioning", defaultMinutes: 45 },
];
