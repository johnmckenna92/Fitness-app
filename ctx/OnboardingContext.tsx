import React, { createContext, useContext, useState } from "react";
import { FocusAreaOption, PrimaryNutritionGoal } from "../constants/goalsAndActivity";
import { HeightInputState, WeightInputState } from "../utils/conversions";

export type ActivityLevel = "sedentary" | "light" | "active" | "athlete" | "";
export type SexOption = "male" | "female" | "other" | "";

export interface OnboardingData {
  // Step 1: Basics & Goals
  firstName: string;
  age: string;
  sex: SexOption;
  primaryGoal: PrimaryNutritionGoal;
  focusAreas: FocusAreaOption[];

  // Step 2: Body Metrics, Activity & Training Days
  heightState: HeightInputState;
  weightState: WeightInputState;
  hasEditedMetrics: boolean;
  activityLevel: ActivityLevel;
  trainingDays: number[];

  // Step 3: Dietary & Allergens
  dietaryPreferences: string[];
  hardExclusions: string[];

  // Step 4: Targets
  targetCalories: string;
  targetProtein: string;
  targetCarbs: string;
  targetFats: string;
  mealsPerDay: string;
}

interface OnboardingContextValue {
  data: OnboardingData;
  updateData: (fields: Partial<OnboardingData>) => void;
  resetData: () => void;
  hideStepBar: boolean;
  setHideStepBar: (hide: boolean) => void;
}

const initialData: OnboardingData = {
  firstName: "",
  age: "",
  sex: "",
  primaryGoal: "Maintain & Perform",
  focusAreas: [],
  heightState: {
    unit: "ft",
    cm: "",
    feet: "5",
    inches: "10",
  },
  weightState: {
    unit: "st",
    value: "",
    stone: "11",
    pounds: "4",
  },
  hasEditedMetrics: false,
  activityLevel: "active",
  trainingDays: [1, 3, 5],
  dietaryPreferences: [],
  hardExclusions: [],
  targetCalories: "",
  targetProtein: "",
  targetCarbs: "",
  targetFats: "",
  mealsPerDay: "4",
};

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<OnboardingData>(initialData);
  const [hideStepBar, setHideStepBar] = useState(false);

  const updateData = (fields: Partial<OnboardingData>) => {
    setData((prev) => ({ ...prev, ...fields }));
  };

  const resetData = () => {
    setData(initialData);
    setHideStepBar(false);
  };

  return (
    <OnboardingContext.Provider value={{ data, updateData, resetData, hideStepBar, setHideStepBar }}>
      {children}
    </OnboardingContext.Provider>
  );
}

export function useOnboarding() {
  const context = useContext(OnboardingContext);
  if (!context) {
    throw new Error('useOnboarding must be used within an OnboardingProvider');
  }
  return context;
}
