export type MovementPattern =
  | 'push_horizontal'
  | 'push_vertical'
  | 'pull_horizontal'
  | 'pull_vertical'
  | 'hinge'
  | 'squat'
  | 'lunge'
  | 'core'
  | 'carry'
  | 'isolation'
  | 'conditioning';

export type EquipmentType =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'kettlebell'
  | 'band'
  | 'cardio'
  | 'other';

export interface Exercise {
  id: string;
  is_system: boolean;
  owner_id: string | null;
  slug: string | null;
  name: string;
  movement_pattern: MovementPattern | string;
  primary_muscle: string;
  secondary_muscles: string[];
  equipment: EquipmentType | string;
  coach_cue: string | null;
  external_form_url: string | null;
  image_url: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkoutProgramme {
  id: string;
  is_template: boolean;
  trainer_id: string | null;
  client_id: string | null;
  source_template_id: string | null;
  title: string;
  description: string | null;
  days_per_week: number;
  is_active: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkoutProgrammeDay {
  id: string;
  programme_id: string;
  day_index: number;
  title: string;
  target_weekday: number | null;
  sort_order: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkoutProgrammeExercise {
  id: string;
  programme_day_id: string;
  exercise_id: string;
  sort_order: number;
  superset_group: string | null;
  target_sets: number;
  rep_range_min: number;
  rep_range_max: number;
  target_rir: number | null;
  target_rpe: number | null;
  rest_seconds: number;
  coach_cue_override: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface HydratedProgrammeExercise extends WorkoutProgrammeExercise {
  exercise: Exercise | null;
}

export interface HydratedProgrammeDay extends WorkoutProgrammeDay {
  exercises: HydratedProgrammeExercise[];
}

export interface HydratedWorkoutProgramme extends WorkoutProgramme {
  days: HydratedProgrammeDay[];
}

export type WorkoutSessionType = 'resistance' | 'class_conditioning' | 'cardio';
export type WorkoutSetType = 'warmup' | 'working' | 'drop' | 'failure';

export interface WorkoutSessionSummary {
  id: string;
  user_id: string;
  programme_id: string | null;
  programme_day_id: string | null;
  trainer_id: string | null;
  title: string;
  session_type?: WorkoutSessionType | string;
  status: 'in_progress' | 'completed' | 'abandoned' | string;
  started_at: string;
  completed_at: string | null;
  session_date: string;
  duration_seconds: number | null;
  estimated_kcal?: number | null;
  rpe?: number | null;
  notes: string | null;
  client_offline_id?: string | null;
  sets_count?: number;
  working_sets_count?: number;
  total_volume_kg?: number;
  pb_count?: number;
  exercises_count?: number;
  is_pending_sync?: boolean;
}

export interface WorkoutSessionSetInput {
  exercise_id: string;
  planned_exercise_id?: string | null;
  set_number: number;
  set_type: WorkoutSetType;
  weight_kg: number | null;
  reps: number | null;
  rir?: number | null;
  rpe?: number | null;
  is_completed: boolean;
  is_pb: boolean;
  exercise_note?: string | null;
  completed_at?: string;
}

export interface ExerciseGhostSet {
  set_number: number;
  weight_kg: number | null;
  reps: number | null;
  set_type: WorkoutSetType;
}
