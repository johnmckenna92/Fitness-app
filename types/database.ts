/**
 * ==============================================================================
 * 🏛️ B2B2C ARCHITECTURAL TRUTHS & STRICT PLATFORM RULES
 * ==============================================================================
 * 1. TRAINER LINKAGE & INVITES:
 *    Platform strictly uses Unique Invite Codes (e.g. MS-XXXXXX) stored in `public.trainer_invites`.
 *    Email-based auth invites are deprecated. Registration MUST query the code, extract the trainer's
 *    UUID, inject it into `profiles.trainer_id`, and mark the code as `used`.
 * 
 * 2. STANDALONE VS. TRAINER-LINKED CLIENTS:
 *    - Standalone clients (`trainer_id === null`): Manage own macros, eligible for Pro upsells.
 *    - Trainer-Linked clients (`trainer_id !== null`): Macros locked to read-only "Coach Managed" state.
 *      MUST NOT receive Pro upsell prompts.
 * 
 * 3. ROSTER DEACTIVATION:
 *    A client's `trainer_id` is a permanent historical link and MUST NEVER be set to `null` to remove
 *    them from a roster. Instead, roster removal updates `profiles.client_state` to 'frozen' or 'deactivated'
 *    (which frees the trainer's license seat).
 * 
 * 4. ACCOUNT DELETION:
 *    Immediate hard-deletes or soft-deletes are forbidden. Account deletion MUST trigger a 30-day
 *    scheduled soft-delete (`account_status: "pending_deletion"` with a `deleted_at` timestamp).
 * ==============================================================================
 */

export * from "./recipe";
export * from "./database.types";

export type TrainingDayMode = "manual" | "adaptive";

export type MealType = "Breakfast" | "Lunch" | "Dinner" | "Snack";

export type BaseMealCategory = "breakfast" | "lunch" | "dinner" | "snack";

export interface UserMealSlot {
  id: string;
  user_id: string;
  name: string;
  base_category: BaseMealCategory;
  calorie_share_pct: number;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DailyLog {
  id: string;
  user_id: string;
  meal_type: MealType;
  slot_id?: string | null;
  slot_label?: string | null;
  food_name: string;
  barcode: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  serving_size: number;
  serving_unit?: "g" | "ml" | "serving" | string | null;
  image_url?: string | null;
  logged_at: string;
  client_mutation_id?: string | null;
}

export interface WeeklyProtocolItem {
  recipeId: string;
  title: string;
  ingredients: string[];
  addedAt: string;
}

export interface LookAlikeDictionary {
  preferredTags: string[];
  preferredIngredients: string[];
  dislikedTags: string[];
  dislikedIngredients: string[];
  avgCalories: number;
  avgProtein: number;
  totalSwiped: number;
}

export interface UserPreferences {
  user_id?: string;
  liked_recipe_ids: (number | string)[];
  disliked_recipe_ids: (number | string)[];
  liked_tags: string[];
  disliked_tags: string[];
  liked_ingredients: string[];
  disliked_ingredients: string[];
  dietary_restrictions?: string[];
  favorite_ingredients?: string[];
  preferred_tags?: Record<string, number>;
  last_swipe_timestamp?: string | null;
  look_alike_dictionary: LookAlikeDictionary;
  updated_at?: string;
}

export interface ChecklistItem {
  id: string;
  itemKey?: string;
  text: string;
  checked: boolean;
}

export interface ChecklistSection {
  aisle: string;
  data: ChecklistItem[];
}

export interface ShoppingListRecord {
  id: string;
  user_id: string;
  raw_ingredients: string[];
  sections: ChecklistSection[];
  total_items: number;
  checked_items: number;
  adherence_rate: number;
  created_at?: string;
  updated_at?: string;
}

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string;
  action_payload: Record<string, any> | null;
  deep_link?: string | null;
  is_read: boolean;
  created_at: string;
}

export type CoachDocumentCategory =
  | "training_plan"
  | "nutrition_guide"
  | "check_in"
  | "protocol"
  | "general";

export interface CoachDocument {
  id: string;
  trainer_id: string;
  client_id: string;
  title: string;
  category: CoachDocumentCategory;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  viewed_by_client_at: string | null;
  created_at: string;
}

export interface CoachQaMessage {
  id: string;
  client_id: string;
  trainer_id: string;
  sender_id: string;
  sender_role: "client" | "trainer";
  body: string;
  read_at: string | null;
  created_at: string;
}

export interface PlannedMealItem {
  id: string;
  recipeId: string;
  title: string;
  dayIndex: number; // 0 = Mon .. 6 = Sun
  mealType: MealType;
  slotId?: string | null;
  slotLabel?: string | null;
  servings: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  ingredients: string[];
  image_url?: string | null;
  addedAt: string;
}

export interface WeeklyMealPlan {
  id?: string;
  user_id: string;
  week_start_date: string; // YYYY-MM-DD (Monday)
  title: string;
  meals: PlannedMealItem[];
  updated_at?: string;
}

export type DynamicSlotMode = "rebalance_remaining" | "extra_allowance";

export interface TemplateSlotConfig {
  slot_id: string;
  meal_type: MealType;
  label: string;
  target_pct: number; // e.g. 25, 35, 30, 10
  recipe_id?: string | number | null;
  title?: string;
  calories?: number;
  protein?: number;
  carbs?: number;
  fats?: number;
  servings?: number;
  ingredients?: string[];
  image_url?: string | null;
  locked?: boolean;
  allow_swaps?: boolean;
}

export interface CoachMealTemplate {
  id: string;
  trainer_id: string;
  title: string;
  description?: string | null;
  target_calories?: number | null;
  target_protein?: number | null;
  target_carbs?: number | null;
  target_fats?: number | null;
  training_day_slots: TemplateSlotConfig[];
  rest_day_slots: TemplateSlotConfig[];
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface DailyMealSlot {
  slot_id: string;
  meal_type: MealType;
  label: string;
  recipe_id?: string | number | null;
  title: string;
  servings: number;
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  ingredients: string[];
  image_url?: string | null;
  target_calories: number;
  target_protein: number;
  target_carbs: number;
  target_fats: number;
  locked: boolean;
  allow_swaps: boolean;
  original_recipe_id?: string | number | null;
  swapped_at?: string | null;
  option_group?: "A" | "B" | null;
  logged?: boolean;
}

export interface ClientDailyMealInstance {
  id: string;
  user_id: string;
  trainer_id?: string | null;
  template_id?: string | null;
  instance_date: string; // YYYY-MM-DD
  is_training_day: boolean;
  target_calories: number;
  target_protein: number;
  target_carbs: number;
  target_fats: number;
  slots: DailyMealSlot[];
  created_at?: string;
  updated_at?: string;
}

export type ProgressPhotoAngle = "front" | "side" | "back";

export interface ProgressPhotoRequest {
  id: string;
  trainer_id: string;
  client_id: string;
  due_date: string | null;
  note: string | null;
  status: "pending" | "completed" | "dismissed";
  completed_at: string | null;
  created_at: string;
}

export interface ProgressPhoto {
  id: string;
  user_id: string;
  check_in_date: string;
  angle: ProgressPhotoAngle;
  storage_path: string;
  weight_kg: number | null;
  shared_with_trainer: boolean;
  testimonial_consent: boolean;
  shared_updated_at: string | null;
  request_id: string | null;
  created_at: string;
}

export interface MonthlyReviewTopMeal {
  name: string;
  count: number;
  avg_calories: number;
  avg_protein: number;
}

export interface MonthlyReviewSkippedItem {
  label: string;
  kind: "slot" | "passed_recipe";
  count: number;
}

export interface MonthlyReviewFocus {
  key: string;
  title: string;
  detail: string;
  metric_label: string;
}

export interface MonthlyReviewSinceDayOne {
  first_month: string;
  months_active: number;
  total_days_logged: number;
  starting_weight_kg: number | null;
  latest_weight_kg: number | null;
  total_weight_delta_kg: number | null;
}

export type MeasurementSite =
  | "neck"
  | "shoulders"
  | "chest"
  | "waist"
  | "hips"
  | "left_arm"
  | "right_arm"
  | "left_thigh"
  | "right_thigh"
  | "left_calf"
  | "right_calf";

export type MeasurementCadence = "one_off" | "weekly" | "fortnightly" | "monthly";
export type MeasurementRequestStatus = "active" | "completed" | "dismissed" | "cancelled";

export interface BodyMeasurement {
  id: string;
  user_id: string;
  site: MeasurementSite;
  value_cm: number;
  measured_date: string;
  note: string | null;
  request_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CoachMeasurementRequest {
  id: string;
  trainer_id: string;
  client_id: string;
  sites: MeasurementSite[];
  cadence: MeasurementCadence;
  due_date: string | null;
  note: string | null;
  status: MeasurementRequestStatus;
  last_completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MonthlyMeasurementSiteDelta {
  site: MeasurementSite;
  start_cm: number;
  end_cm: number;
  delta_cm: number | null;
  readings_count: number;
}

export interface MonthlyMeasurementSummary {
  waist_start_cm: number | null;
  waist_end_cm: number | null;
  waist_delta_cm: number | null;
  sites: MonthlyMeasurementSiteDelta[];
}

export interface MonthlyTrainingSummary {
  total_sessions: number;
  resistance_sessions: number;
  class_conditioning_sessions: number;
  cardio_sessions: number;
  total_minutes: number;
  total_sets: number;
  pb_count: number;
}

export interface MonthlyWeekdayStatItem {
  label: string;
  on_track_pct: number;
  avg_calories: number;
  avg_protein: number;
  sample_count: number;
}

export interface MonthlyWeekdayStats {
  uniformly_consistent: boolean;
  strongest: MonthlyWeekdayStatItem | null;
  trickiest: MonthlyWeekdayStatItem | null;
  days: MonthlyWeekdayStatItem[];
}

export interface MonthlyTargetDeltas {
  target_calories: number;
  avg_calories_delta: number;
  target_protein: number;
  avg_protein_delta: number;
  macro_variance: number;
}

export interface MonthlyTakeaway {
  went_well: string;
  slipped: string;
  next_focus: string;
}

export interface MonthlyReview {
  id: string;
  user_id: string;
  month_start_date: string;
  days_logged: number;
  on_track_days: number;
  consistency_pct: number;
  protein_hit_days: number;
  longest_streak_days: number;
  avg_calories: number;
  avg_protein: number;
  strongest_day_label: string | null;
  trickiest_day_label: string | null;
  weight_start_kg: number | null;
  weight_end_kg: number | null;
  weight_delta_kg: number | null;
  top_meals: MonthlyReviewTopMeal[];
  skipped_meals: MonthlyReviewSkippedItem[];
  next_month_focus: MonthlyReviewFocus;
  since_day_one: MonthlyReviewSinceDayOne | null;
  measurement_summary?: MonthlyMeasurementSummary | null;
  training_summary?: MonthlyTrainingSummary | null;
  weekday_stats?: MonthlyWeekdayStats | null;
  target_deltas?: MonthlyTargetDeltas | null;
  month_takeaway?: MonthlyTakeaway | null;
  headline: string | null;
  headline_generated_at: string | null;
  created_at: string;
  updated_at: string;
}

export type MonthlyReviewStatus =
  | "in_progress_qualifying"
  | "in_progress_qualified"
  | "locked_insufficient_days"
  | "unlocked";

export interface ComputeMonthlyReviewResult {
  unlocked: boolean;
  status?: MonthlyReviewStatus;
  days_logged: number;
  required_days: number;
  month_start_date: string;
  release_date?: string;
  days_until_release?: number;
  review: MonthlyReview | null;
}







