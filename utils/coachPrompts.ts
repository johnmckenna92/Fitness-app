export interface CoachQuickPrompt {
  id: string;
  label: string;
  prompt: string;
}

export interface CoachPromptContext {
  remainingKcal: number;
  remainingProtein: number;
  targetCalories: number;
  targetProtein: number;
  isTrainingDay: boolean;
  logsCount: number;
  localSteps: number;
  stepGoal: number;
  healthConnected: boolean;
  enhancedEnabled: boolean;
  hour?: number;
}

export function buildCoachQuickPrompts(ctx: CoachPromptContext): CoachQuickPrompt[] {
  const prompts: CoachQuickPrompt[] = [];
  const hour = typeof ctx.hour === "number" ? ctx.hour : new Date().getHours();
  const safeTargetKcal = Math.max(1200, Math.round(ctx.targetCalories));
  const safeTargetPro = Math.max(50, Math.round(ctx.targetProtein));

  if (ctx.logsCount === 0) {
    prompts.push({
      id: "plan_day",
      label: "Plan today's meals",
      prompt: `I haven't logged any food yet today. Give me a simple UK meal structure to hit ${safeTargetKcal} kcal and ${safeTargetPro}g protein.`,
    });
  }

  if (ctx.remainingKcal < 0) {
    const overKcal = Math.abs(Math.round(ctx.remainingKcal));
    prompts.push({
      id: "rebalance_today",
      label: "Rebalance today",
      prompt: `I am ${overKcal} kcal over my calorie target today. What practical macro and meal adjustments should I make for the rest of today and tomorrow?`,
    });
  } else if (ctx.remainingProtein >= 25 && ctx.remainingKcal >= 150) {
    prompts.push({
      id: "protein_gap",
      label: "Close protein gap",
      prompt: `I have ${Math.round(ctx.remainingProtein)}g protein and ${Math.round(ctx.remainingKcal)} kcal left today. What quick UK meal or supermarket option fits best?`,
    });
  }

  if (ctx.remainingKcal >= 200) {
    if (hour >= 16) {
      prompts.push({
        id: "dinner_ideas",
        label: "Dinner ideas",
        prompt: `Suggest a balanced dinner under ${Math.round(ctx.remainingKcal)} kcal with around ${Math.max(25, Math.min(55, Math.round(ctx.remainingProtein)))}g protein using UK ingredients.`,
      });
    } else if (ctx.remainingKcal <= 450) {
      prompts.push({
        id: "high_protein_snack",
        label: "High-protein snack",
        prompt: `What is a quick high-protein UK snack under ${Math.round(ctx.remainingKcal)} kcal?`,
      });
    }
  }

  if (ctx.isTrainingDay) {
    prompts.push({
      id: "training_fuel",
      label: "Workout fuelling",
      prompt: `Today is a training day and I have ${Math.round(ctx.remainingKcal)} kcal left. How should I time my carbs and protein around training?`,
    });
  } else {
    prompts.push({
      id: "rest_day",
      label: "Rest day dinner",
      prompt: `Today is a rest day. Give me a filling, high-protein UK dinner idea that fits my remaining ${Math.max(0, Math.round(ctx.remainingKcal))} kcal.`,
    });
  }

  if (ctx.healthConnected && ctx.localSteps < ctx.stepGoal * 0.6 && hour >= 13) {
    prompts.push({
      id: "step_pacing",
      label: "Step pacing check",
      prompt: `I am on ${ctx.localSteps.toLocaleString("en-GB")} of ${ctx.stepGoal.toLocaleString("en-GB")} steps today. Does that change how I should approach tonight's macros?`,
    });
  }

  if (ctx.enhancedEnabled) {
    prompts.push({
      id: "recovery_check",
      label: "Recovery check-in",
      prompt: "Based on my recent sleep, steps, and training load, how should I pace nutrition and hydration today?",
    });
  }

  // Deduplicate and cap at 4 pills
  const unique: CoachQuickPrompt[] = [];
  const seen = new Set<string>();
  for (const item of prompts) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      unique.push(item);
    }
    if (unique.length >= 4) break;
  }

  return unique;
}
