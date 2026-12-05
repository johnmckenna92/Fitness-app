import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { supabase } from '../lib/supabase';
import { Session } from '@supabase/supabase-js';
import { getIsIntentionalBackground } from '../utils/intentionalBackground';
import { useAppStore } from '../store/useAppStore';
import { resetRecipeServiceMemory } from '../services/recipeService';

const PRESERVED_DEVICE_KEYS = new Set([
  '@app_theme_mode',
  '@app_prefs_biometrics_enabled',
  '@app_prefs_biometrics_prompted',
  '@user_units_system',
]);

const PRESERVED_DEVICE_PREFIXES = ['@app_notif_prefs_'];

const USER_SCOPED_KEY_PREFIXES = [
  '@shopping_list_',
  '@protocol_weekly_ingredients',
  '@user_recipe_preferences_v1',
  '@taste_engine_calibrated',
  '@weekly_recipes_added_',
  '@ai_coach_sessions_v2',
  '@macrostack_rolling_activity_v1',
  '@daily_swipes_',
  '@local_device_steps_',
  '@recipe_cache_',
  '@bookmarked_recipes_',
  '@weigh_in_schedule_',
  '@meal_plan_cache_',
  '@active_shop_staples_',
];

export interface TrainerProfile {
  id?: string;
  full_name: string | null;
  avatar_url: string | null;
  trainer_bio?: string | null;
  role?: string | null;
}

export interface Profile {
  id: string;
  full_name: string | null;
  target_calories: number | null;
  target_protein: number | null;
  target_carbs: number | null;
  target_fats: number | null;
  meals_per_day: number | null;
  subscription_status: 'free' | 'pro' | 'athlete' | string | null;
  subscription_tier?: string | null;
  stripe_customer_id?: string | null;
  role?: 'client' | 'trainer' | null;
  is_pro?: boolean | null;
  pt_notes: string | null;
  protocol_notes?: string | null;
  avatar_url?: string | null;
  trainer_id?: string | null;
  trainer?: TrainerProfile | null;
  trainer_bio?: string | null;
  account_status?: 'active' | 'locked_trainer_revoked' | 'inactive' | string | null;
  client_state?: 'active' | 'frozen' | 'deactivated' | string | null;

  goals?: string[] | null;
  height?: number | null; // Standardized in cm
  weight?: number | null; // Standardized in kg
  macro_variance?: number | null;
  age?: number | null;
  sex?: string | null;
  activity_level?: string | null;
  swipes_today?: number | null;
  last_swipe_date?: string | null;
  hard_exclusions?: string[] | null;
  dietary_preferences?: string | string[] | null;
  daily_url_extractions_used?: number | null;
  daily_image_extractions_used?: number | null;
  last_extraction_date?: string | null;
  training_days?: number[] | null;
  training_day_mode?: 'manual' | 'adaptive' | string | null;
  dynamic_activity_enabled?: boolean | null;
  step_goal?: number | null;
  trainer_weigh_in_schedule?: number[] | null;
  weigh_in_schedule?: number[] | null;
  trainer_data_sharing_consented_at?: string | null;
  coach_memory_summary?: string | null;
  is_banned?: boolean | null;
  banned_reason?: string | null;
  trial_tier?: 'pro' | 'athlete' | string | null;
  trial_ends_at?: string | null;
  is_super_admin?: boolean | null;
}

export function isActiveTrainerLinkedProfile(
  profile: Pick<Profile, 'trainer_id' | 'client_state'> | null | undefined
): boolean {
  return Boolean(profile?.trainer_id && profile?.client_state !== 'deactivated');
}

export interface DailyTargets {
  calories: number;
  protein: number;
  carbs: number;
  fats: number;
  target_calories: number;
  target_protein: number;
  target_carbs: number;
  target_fats: number;
}

export function getDailyTargets(
  profile: Profile | null | undefined,
  isTrainingDay: boolean,
): DailyTargets {
  const baseCalories = profile?.target_calories || 2200;
  const baseCarbs = profile?.target_carbs || 200;
  const baseProtein = profile?.target_protein || 140;
  const baseFats = profile?.target_fats || 65;

  let carbs: number;
  let calories: number;

  if (!isTrainingDay) {
    carbs = Math.round(baseCarbs * 0.8);
    calories = Math.round(baseCalories - (baseCarbs * 0.2 * 4));
  } else {
    carbs = Math.round(baseCarbs * 1.15);
    calories = Math.round(baseCalories + (baseCarbs * 0.15 * 4));
  }

  return {
    calories,
    carbs,
    protein: baseProtein,
    fats: baseFats,
    target_calories: calories,
    target_carbs: carbs,
    target_protein: baseProtein,
    target_fats: baseFats,
  };
}

export interface AuthContextProps {
  session: Session | null;
  profile: Profile | null;
  role: 'client' | 'trainer' | null;
  macro_variance: number;
  isPro: boolean;
  isProLoading: boolean;
  isLocked: boolean;
  isLoading: boolean;
  isTrainingDay: boolean;
  setIsTrainingDay: React.Dispatch<React.SetStateAction<boolean>>;
  unlock: () => Promise<void>;
  suppressLockForPicker: () => void;
  isPickerSuppressed: boolean;
  refreshProfile: () => Promise<void>;
  checkProStatus: (userId?: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextProps | undefined>(undefined);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [isPro, setIsPro] = useState<boolean>(false);
  const [isProLoading, setIsProLoading] = useState<boolean>(true);
  const [isLocked, setIsLocked] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isPickerSuppressed, setIsPickerSuppressed] = useState(false);
  const [isTrainingDay, setIsTrainingDay] = useState<boolean>(true);
  const appState = useRef(AppState.currentState);
  const backgroundedAtRef = useRef<number | null>(null);

  const checkProStatus = async (userId?: string): Promise<boolean> => {
    const targetId = userId || session?.user?.id;
    if (!targetId) {
      setIsPro(false);
      setIsProLoading(false);
      return false;
    }

    setIsProLoading(true);
    try {
      const { data: rawData, error } = await (supabase as any)
        .from('profiles')
        .select('is_pro, trainer_id, client_state, subscription_tier, subscription_status, trial_tier, trial_ends_at')
        .eq('id', targetId)
        .single();
      const data = rawData as any;

      if (error) {
        console.error('Error fetching is_pro status:', error);
        return false;
      }

      const trialEnds = (data as any)?.trial_ends_at;
      const hasActiveTrial = Boolean(
        (data as any)?.trial_tier &&
        trialEnds &&
        new Date(trialEnds).getTime() > Date.now()
      );

      const proStatus = Boolean(
        data?.is_pro ||
        (data as any)?.subscription_tier === 'pro' ||
        (data as any)?.subscription_tier === 'athlete' ||
        (data as any)?.subscription_status === 'pro' ||
        (data as any)?.subscription_status === 'athlete' ||
        hasActiveTrial ||
        isActiveTrainerLinkedProfile(data as any)
      );
      setIsPro(proStatus);
      return proStatus;
    } catch (err) {
      console.error('Unexpected error checking pro status:', err);
      return false;
    } finally {
      setIsProLoading(false);
    }
  };

  const refreshProfile = async () => {
    if (!session?.user) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*, trainer:trainer_id(id, full_name, avatar_url, trainer_bio)')
        .eq('id', session.user.id)
        .single();

      if (!error && data) {
        const unwrappedTrainer = Array.isArray((data as any)?.trainer) ? (data as any).trainer[0] : (data as any)?.trainer;
        setProfile({ ...data, trainer: unwrappedTrainer } as unknown as Profile);
        const trialEnds = (data as any).trial_ends_at;
        const hasActiveTrial = Boolean(
          (data as any).trial_tier &&
          trialEnds &&
          new Date(trialEnds).getTime() > Date.now()
        );
        const proStatus = Boolean(
          data.is_pro ||
          (data as any).subscription_tier === 'pro' ||
          (data as any).subscription_tier === 'athlete' ||
          data.subscription_status === 'pro' ||
          data.subscription_status === 'athlete' ||
          hasActiveTrial ||
          isActiveTrainerLinkedProfile(data as any)
        );
        setIsPro(proStatus);
      }
    } catch (err) {
      console.error('Error refreshing profile:', err);
    }
  };

  const unlock = async () => {
    setIsLocked(false);
  };

  const suppressLockForPicker = () => {
    setIsPickerSuppressed(true);
    setTimeout(() => setIsPickerSuppressed(false), 15000); // 15s grace period
  };

  const signOut = async () => {
    const prevUserId = session?.user?.id;

    // 1. Cancel any pending debounced recipe/swipe syncs in memory
    resetRecipeServiceMemory();

    // 2. Purge all user-scoped AsyncStorage keys while preserving global device preferences
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const keysToPurge = allKeys.filter((key) => {
        if (PRESERVED_DEVICE_KEYS.has(key)) return false;
        if (PRESERVED_DEVICE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          return false;
        }
        if (prevUserId && key.includes(prevUserId)) return true;
        return USER_SCOPED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
      });
      if (keysToPurge.length > 0) {
        await AsyncStorage.multiRemove(keysToPurge);
      }
    } catch (err) {
      console.warn('[AuthContext] Failed to purge user AsyncStorage keys on signOut:', err);
    }

    // 3. Reset Zustand store (dailyLogsByDate, selectedDate, trainerAddOns, homeLayout, stepsRAG)
    useAppStore.getState().resetStore();

    // 4. Sign out of Supabase and reset AuthContext state
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setIsPro(false);
    setIsProLoading(false);
    setIsLocked(false);
    setIsTrainingDay(true);
  };

  useEffect(() => {
    const subscription = AppState.addEventListener('change', async (nextAppState: AppStateStatus) => {
      if (nextAppState.match(/inactive|background/)) {
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
      } else if (
        appState.current?.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        const elapsedMs =
          backgroundedAtRef.current !== null ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = null;

        if (session && elapsedMs >= 15_000 && !isPickerSuppressed && !getIsIntentionalBackground()) {
          try {
            const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
            if (enrolledLevel === LocalAuthentication.SecurityLevel.NONE) {
              setIsLocked(false);
            } else {
              setIsLocked(true);
            }
          } catch {
            setIsLocked(false);
          }
        }
      }
      appState.current = nextAppState;
    });

    return () => {
      subscription.remove();
    };
  }, [session, isPickerSuppressed]);

  useEffect(() => {
    let isMounted = true;

    const handleSessionChange = async (newSession: Session | null) => {
      setSession(newSession);

      if (newSession?.user) {
        setIsProLoading(true);
        try {
          // Immediately execute supabase.from('profiles').select('is_pro, trainer_id, subscription_tier').eq('id', newSession.user.id).single()
          const { data, error } = await supabase
            .from('profiles')
            .select('is_pro, trainer_id, client_state, subscription_tier')
            .eq('id', newSession.user.id)
            .single();

          if (isMounted) {
            if (!error && data) {
              setIsPro(Boolean(
                data.is_pro ||
                (data as any).subscription_tier === 'pro' ||
                (data as any).subscription_tier === 'athlete' ||
                (data as any).subscription_status === 'pro' ||
                (data as any).subscription_status === 'athlete' ||
                isActiveTrainerLinkedProfile(data as any)
              ));
            } else {
              setIsPro(false);
            }
          }

          // Hydrate full profile
          const { data: profileData } = await supabase
            .from('profiles')
            .select('*, trainer:trainer_id(id, full_name, avatar_url, trainer_bio)')
            .eq('id', newSession.user.id)
            .single();

          if (isMounted && profileData) {
            const unwrappedTrainer = Array.isArray((profileData as any)?.trainer) ? (profileData as any).trainer[0] : (profileData as any)?.trainer;
            setProfile({ ...profileData, trainer: unwrappedTrainer } as unknown as Profile);
            setIsPro(Boolean(
              profileData.is_pro ||
              (profileData as any).subscription_tier === 'pro' ||
              (profileData as any).subscription_tier === 'athlete' ||
              (profileData as any).subscription_status === 'pro' ||
              (profileData as any).subscription_status === 'athlete' ||
              isActiveTrainerLinkedProfile(profileData as any)
            ));
          }
        } catch (e) {
          console.error('Error fetching pro status on session change:', e);
          if (isMounted) setIsPro(false);
        } finally {
          if (isMounted) {
            setIsProLoading(false);
          }
        }
      } else {
        if (isMounted) {
          setProfile(null);
          setIsPro(false);
          setIsProLoading(false);
          setIsLocked(false);
        }
      }
    };

    // Initial session hydration: ensure is_pro is fetched before completing initial load
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      await handleSessionChange(session);
      if (!session && isMounted) {
        setIsLocked(false);
      }
      if (isMounted) {
        setIsLoading(false);
      }
    });

    // Auth state changes
    const { data: authListener } = supabase.auth.onAuthStateChange(async (_event, session) => {
      await handleSessionChange(session);
      if (session && isMounted) {
        setIsLocked(false); // Crucial: Prevent loop on sign in
      }
    });

    return () => {
      isMounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        role: profile?.role ?? null,
        macro_variance: profile?.macro_variance ?? 20,
        isPro,
        isProLoading,
        isLocked,
        isLoading,
        isTrainingDay,
        setIsTrainingDay,
        unlock,
        suppressLockForPicker,
        isPickerSuppressed,
        refreshProfile,
        checkProStatus,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};

