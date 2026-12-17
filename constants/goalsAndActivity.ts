export type PrimaryNutritionGoal =
  | "Fat Loss"
  | "Lean Muscle Gain"
  | "Body Recomposition"
  | "Maintain & Perform";

export type FocusAreaOption =
  | "Injury Recovery"
  | "Strength & Power"
  | "Endurance"
  | "Athletic Performance"
  | "Energy & Focus"
  | "Gut Health";

export interface PrimaryGoalDef {
  id: PrimaryNutritionGoal;
  title: string;
  subtitle: string;
  kcalDelta: number;
  proteinPerKg: number;
}

export const PRIMARY_NUTRITION_GOALS: PrimaryGoalDef[] = [
  {
    id: "Fat Loss",
    title: "Fat Loss",
    subtitle: "Steady calorie deficit to drop body fat while preserving lean tissue.",
    kcalDelta: -400,
    proteinPerKg: 2.0,
  },
  {
    id: "Lean Muscle Gain",
    title: "Lean Muscle Gain",
    subtitle: "Controlled surplus to support hypertrophy and training recovery.",
    kcalDelta: 250,
    proteinPerKg: 2.0,
  },
  {
    id: "Body Recomposition",
    title: "Body Recomposition",
    subtitle: "Slight deficit with high protein to build strength and lean out.",
    kcalDelta: -100,
    proteinPerKg: 2.2,
  },
  {
    id: "Maintain & Perform",
    title: "Maintain & Perform",
    subtitle: "Energy balance to fuel training, recovery, and daily performance.",
    kcalDelta: 0,
    proteinPerKg: 1.8,
  },
];

export const FOCUS_AREA_OPTIONS: FocusAreaOption[] = [
  "Injury Recovery",
  "Strength & Power",
  "Endurance",
  "Athletic Performance",
  "Energy & Focus",
  "Gut Health",
];

const PRIMARY_GOAL_SET = new Set<string>(PRIMARY_NUTRITION_GOALS.map((g) => g.id));
const FOCUS_AREA_SET = new Set<string>(FOCUS_AREA_OPTIONS);

const LEGACY_PRIMARY_MAP: Record<string, PrimaryNutritionGoal> = {
  "fat loss": "Fat Loss",
  "lose fat": "Fat Loss",
  "lean muscle gain": "Lean Muscle Gain",
  "build muscle": "Lean Muscle Gain",
  "body recomposition": "Body Recomposition",
  recomp: "Body Recomposition",
  recomposition: "Body Recomposition",
  "maintain & perform": "Maintain & Perform",
  maintenance: "Maintain & Perform",
  "general health": "Maintain & Perform",
  "event prep": "Maintain & Perform",
  "postpartum recovery": "Maintain & Perform",
};

const LEGACY_FOCUS_MAP: Record<string, FocusAreaOption> = {
  "injury recovery": "Injury Recovery",
  "strength & power": "Strength & Power",
  "increase strength": "Strength & Power",
  endurance: "Endurance",
  "improve endurance": "Endurance",
  "athletic performance": "Athletic Performance",
  "energy & focus": "Energy & Focus",
  "gut health": "Gut Health",
};

export function parseProfileGoals(rawGoals?: string[] | null): {
  primaryGoal: PrimaryNutritionGoal;
  focusAreas: FocusAreaOption[];
} {
  const list = Array.isArray(rawGoals) ? rawGoals : [];
  let primaryGoal: PrimaryNutritionGoal | null = null;
  const focusSet = new Set<FocusAreaOption>();

  for (const item of list) {
    const trimmed = String(item || "").trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();

    if (PRIMARY_GOAL_SET.has(trimmed)) {
      if (!primaryGoal) primaryGoal = trimmed as PrimaryNutritionGoal;
      continue;
    }
    if (LEGACY_PRIMARY_MAP[lower]) {
      if (!primaryGoal) primaryGoal = LEGACY_PRIMARY_MAP[lower];
      continue;
    }
    if (FOCUS_AREA_SET.has(trimmed)) {
      focusSet.add(trimmed as FocusAreaOption);
      continue;
    }
    if (LEGACY_FOCUS_MAP[lower]) {
      focusSet.add(LEGACY_FOCUS_MAP[lower]);
    }
  }

  return {
    primaryGoal: primaryGoal ?? "Maintain & Perform",
    focusAreas: Array.from(focusSet),
  };
}

export function serializeProfileGoals(
  primaryGoal: PrimaryNutritionGoal,
  focusAreas: FocusAreaOption[]
): string[] {
  const dedupedFocus = Array.from(
    new Set(focusAreas.filter((f) => FOCUS_AREA_SET.has(f)))
  );
  return [primaryGoal, ...dedupedFocus];
}

export type ActivityLevelId =
  | "sedentary"
  | "light"
  | "active"
  | "athlete"
  | "extra_active";

export interface ActivityLevelDef {
  id: ActivityLevelId;
  title: string;
  subtitle: string;
  multiplier: number;
  iconName:
    | "bed-outline"
    | "walk-outline"
    | "barbell-outline"
    | "flame-outline"
    | "flash-outline";
}

export const UK_ACTIVITY_LEVELS: ActivityLevelDef[] = [
  {
    id: "sedentary",
    title: "Sedentary",
    subtitle: "Desk-based day with little structured exercise.",
    multiplier: 1.2,
    iconName: "bed-outline",
  },
  {
    id: "light",
    title: "Lightly Active",
    subtitle: "Light exercise, walking, or sport 1–3 days a week.",
    multiplier: 1.375,
    iconName: "walk-outline",
  },
  {
    id: "active",
    title: "Moderately Active",
    subtitle: "Structured training or gym sessions 3–5 days a week.",
    multiplier: 1.55,
    iconName: "barbell-outline",
  },
  {
    id: "athlete",
    title: "Very Active",
    subtitle: "Heavy daily training, manual work, or competitive sport.",
    multiplier: 1.725,
    iconName: "flame-outline",
  },
  {
    id: "extra_active",
    title: "Extra Active",
    subtitle: "Twice-daily training or demanding full-time manual work.",
    multiplier: 1.9,
    iconName: "flash-outline",
  },
];

export const ONBOARDING_ACTIVITY_LEVELS = UK_ACTIVITY_LEVELS.slice(0, 4);

export function resolveActivityMultiplier(activityLevel?: string | null): number {
  const norm = (activityLevel || "").toLowerCase().trim();
  if (norm === "sedentary") return 1.2;
  if (norm === "light" || norm === "lightly active") return 1.375;
  if (norm === "active" || norm === "moderately active") return 1.55;
  if (norm === "athlete" || norm === "very active") return 1.725;
  if (norm === "extra_active" || norm === "extra active") return 1.9;
  return 1.55;
}

export interface MifflinTargetInput {
  weightKg?: number | null;
  heightCm?: number | null;
  age?: number | null;
  sex?: string | null;
  activityLevel?: string | null;
  activityMultiplier?: number | null;
  primaryGoal?: PrimaryNutritionGoal | null;
}

export interface MifflinTargetResult {
  bmr: number;
  tdee: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
}

export function calculateMifflinTargets(input: MifflinTargetInput): MifflinTargetResult {
  const safeWeight =
    typeof input.weightKg === "number" && Number.isFinite(input.weightKg) && input.weightKg > 0
      ? input.weightKg
      : 75;
  const safeHeight =
    typeof input.heightCm === "number" && Number.isFinite(input.heightCm) && input.heightCm > 0
      ? input.heightCm
      : 175;
  const safeAge =
    typeof input.age === "number" && Number.isFinite(input.age) && input.age > 0
      ? input.age
      : 30;
  const sexNorm = (input.sex || "").toLowerCase().trim();

  let bmrRaw: number;
  if (sexNorm === "male") {
    bmrRaw = 10 * safeWeight + 6.25 * safeHeight - 5 * safeAge + 5;
  } else if (sexNorm === "female") {
    bmrRaw = 10 * safeWeight + 6.25 * safeHeight - 5 * safeAge - 161;
  } else {
    bmrRaw = 10 * safeWeight + 6.25 * safeHeight - 5 * safeAge - 78;
  }

  const bmr = Math.max(900, Math.round(bmrRaw));
  const multiplier =
    typeof input.activityMultiplier === "number" &&
    Number.isFinite(input.activityMultiplier) &&
    input.activityMultiplier > 0
      ? input.activityMultiplier
      : resolveActivityMultiplier(input.activityLevel);

  const tdee = Math.round(bmr * multiplier);
  const goalDef =
    PRIMARY_NUTRITION_GOALS.find((g) => g.id === input.primaryGoal) ??
    PRIMARY_NUTRITION_GOALS[3];

  const calories = Math.max(1200, Math.round(tdee + goalDef.kcalDelta));

  const minCarbKcal = 50 * 4;
  let fats = Math.max(45, Math.round((calories * 0.25) / 9));
  if (fats * 9 > calories - minCarbKcal - 80 * 4) {
    fats = Math.max(35, Math.floor((calories * 0.22) / 9));
  }
  const fatsKcal = fats * 9;

  const desiredProtein = Math.round(
    Math.max(90, Math.min(250, safeWeight * goalDef.proteinPerKg))
  );
  const maxProteinForCarbFloor = Math.max(
    60,
    Math.floor((calories - fatsKcal - minCarbKcal) / 4)
  );
  const protein = Math.min(desiredProtein, maxProteinForCarbFloor);
  const proteinKcal = protein * 4;

  const carbs = Math.max(50, Math.round((calories - proteinKcal - fatsKcal) / 4));
  const reconciledCalories = protein * 4 + carbs * 4 + fats * 9;

  return {
    bmr,
    tdee,
    calories: reconciledCalories,
    protein,
    carbs,
    fats,
  };
}
