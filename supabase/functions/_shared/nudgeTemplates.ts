export type NudgeTemplateId =
  | "check_in"
  | "consistency_kudos"
  | "steps_nudge"
  | "hydration_reminder"
  | "logging_reminder"
  | "protein_nudge"
  | "overdue_checkin"
  | "praise_streak"
  | "praise_pb";

export interface NudgeTemplateSpec {
  id: NudgeTemplateId;
  title: string;
  body: string;
  route: string;
  category: "reminder" | "praise" | "activity";
}

export const NUDGE_TEMPLATES: Record<NudgeTemplateId, NudgeTemplateSpec> = {
  check_in: {
    id: "check_in",
    title: "Quick check-in",
    body: "Quick reminder from {coach}: take a moment to log today's meals.",
    route: "/(tabs)/log-food",
    category: "reminder",
  },
  logging_reminder: {
    id: "logging_reminder",
    title: "Meal logging reminder",
    body: "{coach} noticed a couple of quiet days. Log today's meals when you get a moment.",
    route: "/(tabs)/log-food",
    category: "reminder",
  },
  protein_nudge: {
    id: "protein_nudge",
    title: "Protein target reminder",
    body: "{coach} sent a reminder to keep an eye on your protein target today.",
    route: "/(tabs)/log-food",
    category: "reminder",
  },
  overdue_checkin: {
    id: "overdue_checkin",
    title: "Check-in due",
    body: "Your check-in with {coach} is due. Open Coach Hub when you are ready to submit your update.",
    route: "/coach-hub",
    category: "reminder",
  },
  consistency_kudos: {
    id: "consistency_kudos",
    title: "Great consistency",
    body: "Strong week on your targets. {coach} noticed your consistency.",
    route: "/(tabs)/index",
    category: "praise",
  },
  praise_streak: {
    id: "praise_streak",
    title: "On-track streak",
    body: "Brilliant run of on-track days this week. Keep it going.",
    route: "/(tabs)/index",
    category: "praise",
  },
  praise_pb: {
    id: "praise_pb",
    title: "New personal best",
    body: "{coach} saw your new personal best this week. Well done.",
    route: "/(tabs)/training",
    category: "praise",
  },
  steps_nudge: {
    id: "steps_nudge",
    title: "Daily step goal",
    body: "You are close to your step goal today. A short 15-minute walk will get you over the line.",
    route: "/movement-activity",
    category: "activity",
  },
  hydration_reminder: {
    id: "hydration_reminder",
    title: "Hydration reminder",
    body: "Remember to stay on top of your fluids ahead of today's session.",
    route: "/(tabs)/log-food",
    category: "reminder",
  },
};

export function formatNudgeBody(template: NudgeTemplateSpec, coachName?: string | null): string {
  const cleanCoach = typeof coachName === "string" && coachName.trim() ? coachName.trim() : "your coach";
  const formatted = template.body.replace(/\{coach\}/g, cleanCoach);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function isNudgeTemplateId(value: string): value is NudgeTemplateId {
  return Object.prototype.hasOwnProperty.call(NUDGE_TEMPLATES, value);
}
