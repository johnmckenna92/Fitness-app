export type AdherenceRAGStatus = "red" | "amber" | "green";

export interface NutritionRAGResult {
  status: AdherenceRAGStatus;
  color: string;
  label: string;
  percent: number;
}

export function calculateNutritionRAG(
  consumedCalories: number,
  targetCalories: number,
  macroVariancePct: number,
  hasLogs: boolean,
  themeColors: { success: string; warning: string; error: string }
): NutritionRAGResult {
  const safeTarget = targetCalories > 0 ? targetCalories : 2000;
  const safeVariance = (macroVariancePct > 0 ? macroVariancePct : 20) / 100;

  if (!hasLogs || consumedCalories <= 0) {
    return {
      status: "red",
      color: themeColors.error,
      label: "No Logs",
      percent: 0,
    };
  }

  const diffRatio = Math.abs(consumedCalories - safeTarget) / safeTarget;
  const percent = Math.round((consumedCalories / safeTarget) * 100);

  if (diffRatio <= safeVariance) {
    return {
      status: "green",
      color: themeColors.success,
      label: "On Target",
      percent,
    };
  }

  return {
    status: "amber",
    color: themeColors.warning,
    label: diffRatio > 0.4 ? "Off Track" : "In Progress",
    percent,
  };
}

export function calculateMealRAG(
  mealCalories: number,
  perMealTargetCalories: number,
  macroVariancePct: number,
  logCount: number,
  themeColors: { success: string; warning: string; error: string; textMuted: string }
): { status: AdherenceRAGStatus | "empty"; color: string; label: string } {
  if (logCount === 0 || mealCalories <= 0) {
    return {
      status: "empty",
      color: themeColors.textMuted,
      label: "Empty",
    };
  }

  const safeTarget = perMealTargetCalories > 0 ? perMealTargetCalories : 550;
  const safeVariance = (macroVariancePct > 0 ? macroVariancePct : 20) / 100;
  const diffRatio = Math.abs(mealCalories - safeTarget) / safeTarget;

  if (diffRatio <= safeVariance) {
    return {
      status: "green",
      color: themeColors.success,
      label: "On Target",
    };
  }

  if (mealCalories > safeTarget * (1 + safeVariance + 0.15)) {
    return {
      status: "red",
      color: themeColors.error,
      label: "Over",
    };
  }

  return {
    status: "amber",
    color: themeColors.warning,
    label: "Moderate",
  };
}
