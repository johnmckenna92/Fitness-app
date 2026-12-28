import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import {
  purgeSecureStoreAuthSession,
  readRawSecureStoreSession,
  supabase,
  syncSupabaseAutoRefresh,
} from '../lib/supabase';
import { Session } from '@supabase/supabase-js';
import { getIsIntentionalBackground } from '../utils/intentionalBackground';
import { getEffectiveTier } from '../utils/entitlements';
import { useAppStore } from '../store/useAppStore';
import { resetRecipeServiceMemory } from '../services/recipeService';
import { cancelPendingShoppingListSync } from '../services/shoppingListService';
import { clearLocalHealthStore } from '../services/localHealthStore';
import { clearCachedCoachDocuments } from '../services/coachHubService';
import {
  clearOfflineAuthGrace,
  evaluateOfflineGrace,
  OfflineGraceReason,
  recordOnlineAuthVerification,
} from '../services/offlineAuthGrace';
import { deriveIsOffline, getIsDeviceOffline } from '../hooks/useNetworkStatus';
import {
  clearOfflineStoreForUser,
  getOfflineReadCache,
  setOfflineReadCache,
} from '../services/offlineStore';
import {
  isAuthRevocationError,
  isNetworkOrTimeoutError,
} from '../services/offlineSyncEngine';
import {
  clearAllLocalNotificationsOnSignOut,
  releaseDevicePushToken,
} from '../services/pushNotificationService';
import { Image } from 'expo-image';
import { buildAvatarCacheKey, getSecureAvatarUrl } from '../lib/storage';

const PRESERVED_DEVICE_KEYS = new Set([
  '@app_theme_mode',
  '@app_text_scale',
  '@app_haptics_enabled',
  '@app_prefs_biometrics_enabled',
  '@app_prefs_biometrics_prompted',
  '@user_units_system',
]);

const PRESERVED_DEVICE_PREFIXES = ['@app_notif_prefs_'];

const USER_SCOPED_KEY_PREFIXES = [
  '@shopping_list_',
  '@shopping_list_cleared_sig_',
  '@shopping_list_week_start_',
  '@protocol_weekly_ingredients',
  '@user_recipe_preferences_v1',
  '@taste_engine_calibrated',
  '@taste_calibration_state_',
  '@weekly_recipes_added_',
  '@ai_coach_sessions_v2',
  '@coach_response_mode_v1_',
  '@macrostack_rolling_activity_v1',
  '@daily_swipes_',
  '@local_device_steps_',
  '@recipe_cache_',
  '@unfiltered_catalog_vocab_v1_',
  '@bookmarked_recipes_',
  '@weigh_in_schedule_',
  '@meal_plan_cache_',
  '@saved_meal_plan_templates_v1_',
  '@daily_meal_instance_',
  '@active_shop_staples_',
  '@active_shop_added_recipes_v1_',
  '@create_recipe_draft_v1_',
  '@pending_coach_invite_',
  '@measurement_unit_',
  '@body_map_figure_',
  '@coach_activity_share_prompted_',
];

export interface TrainerProfile {
  id?: string;
  full_name: string | null;
  avatar_url: string | null;
  trainer_bio?: string | null;
  credentials?: string[] | null;
  certification_links?: Array<{ label?: string; url?: string }> | null;
  protocol_notes?: string | null;
  coach_check_in_days?: number[] | null;
  coach_working_hours?: string | null;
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
  deleted_at?: string | null;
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
  weigh_in_day?: number | null;
  weigh_in_time?: string | null;
  mute_scheduled_weigh_in_when_daily?: boolean | null;
  trainer_data_sharing_consented_at?: string | null;
  coach_memory_summary?: string | null;
  self_managed_macros?: boolean | null;
  flex_reserve_enabled?: boolean | null;
  flex_reserve_daily_kcal?: number | null;
  flex_reserve_day?: 'sat' | 'sun' | string | null;
  allow_flex_reserve?: boolean | null;
  is_banned?: boolean | null;
  banned_reason?: string | null;
  trial_tier?: 'pro' | 'athlete' | string | null;
  trial_ends_at?: string | null;
  is_super_admin?: boolean | null;
  marketing_email_opt_in?: boolean | null;
  marketing_email_updated_at?: string | null;
  marketing_push_opt_in?: boolean | null;
  marketing_push_updated_at?: string | null;
  marketing_consent_source?: 'mobile_signup' | 'web_signup' | 'mobile_settings' | 'web_settings' | string | null;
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
  isOfflineMode: boolean;
  offlineGraceExpired: boolean;
  offlineGraceReason: OfflineGraceReason | null;
  reverifyOnlineSession: () => Promise<boolean>;
  isTrainingDay: boolean;
  setIsTrainingDay: React.Dispatch<React.SetStateAction<boolean>>;
  unlock: () => Promise<void>;
  suppressLockForPicker: () => void;
  isPickerSuppressed: boolean;
  refreshProfile: () => Promise<void>;
  checkProStatus: (userId?: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  resolvedAvatarUrl: string | null;
  resolvedTrainerAvatarUrl: string | null;
  setResolvedAvatarUrl: React.Dispatch<React.SetStateAction<string | null>>;
}

const AuthContext = createContext<AuthContextProps | undefined>(undefined);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [resolvedAvatarUrl, setResolvedAvatarUrl] = useState<string | null>(null);
  const [resolvedTrainerAvatarUrl, setResolvedTrainerAvatarUrl] = useState<string | null>(null);
  const [isPro, setIsPro] = useState<boolean>(false);
  const [isProLoading, setIsProLoading] = useState<boolean>(true);
  const [isLocked, setIsLocked] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [offlineGraceExpired, setOfflineGraceExpired] = useState(false);
  const [offlineGraceReason, setOfflineGraceReason] = useState<OfflineGraceReason | null>(null);
  const [isPickerSuppressed, setIsPickerSuppressed] = useState(false);
  const [isTrainingDay, setIsTrainingDay] = useState<boolean>(true);
  const appState = useRef(AppState.currentState);
  const backgroundedAtRef = useRef<number | null>(null);
  const hydrationIdRef = useRef(0);
  const sessionUserIdRef = useRef<string | null>(null);
  const isOnlineRef = useRef<boolean>(true);
  useEffect(() => {
    sessionUserIdRef.current = session?.user?.id ?? null;
  }, [session?.user?.id]);

  const withTimeout = <T,>(promise: PromiseLike<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      Promise.resolve(promise),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
      ),
    ]);

  const computeProStatus = (data: any): boolean => {
    return getEffectiveTier(data).isPro;
  };

  const fetchProfileWithFallback = async (userId: string) => {
    const trainerSelect =
      'id, full_name, avatar_url, trainer_bio, coaching_title, cimspa_directory_url, credentials, certification_links, protocol_notes, coach_check_in_days, coach_working_hours, role';
    const { data, error } = await withTimeout(
      supabase
        .from('profiles')
        .select(`*, trainer:profiles!trainer_id(${trainerSelect})`)
        .eq('id', userId)
        .single(),
      10000,
      'fetchProfile'
    );

    if (!error && data) {
      let unwrappedTrainer = Array.isArray((data as any)?.trainer)
        ? (data as any).trainer[0]
        : (data as any)?.trainer;

      if (
        !unwrappedTrainer &&
        (data as any)?.trainer_id &&
        (data as any)?.client_state !== 'deactivated'
      ) {
        try {
          const { data: fallbackTrainer } = await withTimeout(
            supabase
              .from('profiles')
              .select(trainerSelect)
              .eq('id', (data as any).trainer_id)
              .maybeSingle(),
            6000,
            'fetchTrainerFallback'
          );
          if (fallbackTrainer) {
            unwrappedTrainer = fallbackTrainer;
          }
        } catch {
          // Non-blocking fallback
        }
      }

      const rawUserAvatar = (data as any)?.avatar_url as string | null | undefined;
      const rawTrainerAvatar = (unwrappedTrainer as any)?.avatar_url as string | null | undefined;

      const [nextUserAvatar, nextTrainerAvatar] = await Promise.all([
        rawUserAvatar ? getSecureAvatarUrl(rawUserAvatar).catch(() => rawUserAvatar) : Promise.resolve(null),
        rawTrainerAvatar ? getSecureAvatarUrl(rawTrainerAvatar).catch(() => rawTrainerAvatar) : Promise.resolve(null),
      ]);

      setResolvedAvatarUrl(nextUserAvatar || rawUserAvatar || null);
      setResolvedTrainerAvatarUrl(nextTrainerAvatar || rawTrainerAvatar || null);

      if (nextUserAvatar) {
        void Image.prefetch(
          { uri: nextUserAvatar, cacheKey: buildAvatarCacheKey(userId, rawUserAvatar) } as any,
          'memory-disk'
        ).catch(() => {});
      }
      if (nextTrainerAvatar && unwrappedTrainer?.id) {
        void Image.prefetch(
          { uri: nextTrainerAvatar, cacheKey: buildAvatarCacheKey(unwrappedTrainer.id, rawTrainerAvatar) } as any,
          'memory-disk'
        ).catch(() => {});
      }

      const hydrated = { ...data, trainer: unwrappedTrainer } as unknown as Profile;
      void setOfflineReadCache(userId, 'profile_snapshot', hydrated);
      return hydrated;
    }

    if (error) {
      if (isAuthRevocationError(error) || isNetworkOrTimeoutError(error)) {
        throw error;
      }
      console.warn('[AuthContext] Profile join query failed, falling back to plain select:', error.message);
      const { data: fallbackData, error: fallbackError } = await withTimeout(
        supabase.from('profiles').select('*').eq('id', userId).single(),
        10000,
        'fetchProfileFallback'
      );

      if (!fallbackError && fallbackData) {
        const hydrated = fallbackData as unknown as Profile;
        void setOfflineReadCache(userId, 'profile_snapshot', hydrated);
        return hydrated;
      }
      if (fallbackError) {
        throw fallbackError;
      }
    }

    return null;
  };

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

      const proStatus = getEffectiveTier(data).isPro;
      setIsPro(proStatus);
      return proStatus;
    } catch (err) {
      console.error('Unexpected error checking pro status:', err);
      return false;
    } finally {
      setIsProLoading(false);
    }
  };

  const refreshProfile = useCallback(async () => {
    const uid = sessionUserIdRef.current;
    if (!uid) return;
    try {
      const hydrated = await fetchProfileWithFallback(uid);
      if (hydrated) {
        setProfile(hydrated);
        setIsPro(computeProStatus(hydrated));
      }
    } catch (err) {
      console.error('Error refreshing profile:', err);
    }
  }, []);

  const unlock = async () => {
    setIsLocked(false);
  };

  const suppressLockForPicker = () => {
    setIsPickerSuppressed(true);
    setTimeout(() => setIsPickerSuppressed(false), 15000); // 15s grace period
  };

  const signOut = useCallback(async () => {
    const prevUserId = sessionUserIdRef.current;
    const isOffline = await getIsDeviceOffline().catch(() => false);

    // 1. Release device push token (if online) and cancel/dismiss all local notifications
    await Promise.allSettled([
      isOffline ? Promise.resolve() : releaseDevicePushToken(),
      clearAllLocalNotificationsOnSignOut(),
    ]);

    // 2. Cancel any pending debounced recipe/swipe & shopping list syncs in memory
    resetRecipeServiceMemory();
    cancelPendingShoppingListSync();

    // 3. Local Supabase sign-out (bounded timeout so offline/expired JWT never blocks)
    try {
      await Promise.race([
        supabase.auth.signOut({ scope: 'local' }),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    } catch (err) {
      console.warn('[AuthContext] Local signOut warning:', err);
    } finally {
      // 4. Deterministically purge SecureStore auth chunks, offline grace keys, AsyncStorage, SQLite, & Zustand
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

      await Promise.allSettled([
        purgeSecureStoreAuthSession(),
        clearOfflineAuthGrace(prevUserId),
        clearLocalHealthStore(prevUserId ?? undefined),
        clearOfflineStoreForUser(prevUserId ?? undefined),
        clearCachedCoachDocuments(),
      ]);
      useAppStore.getState().resetStore();

      setSession(null);
      setProfile(null);
      setResolvedAvatarUrl(null);
      setResolvedTrainerAvatarUrl(null);
      setIsPro(false);
      setIsProLoading(false);
      setIsLocked(false);
      setIsOfflineMode(false);
      setOfflineGraceExpired(false);
      setOfflineGraceReason(null);
      setIsTrainingDay(true);
    }
  }, []);

  const tryOfflineHydrationFromCache = useCallback(async (fallbackSession: Session): Promise<boolean> => {
    const uid = fallbackSession.user?.id;
    if (!uid) return false;
    const cachedProfile = await getOfflineReadCache<Profile>(uid, 'profile_snapshot');
    if (
      !cachedProfile ||
      cachedProfile.id !== uid ||
      cachedProfile.is_banned === true ||
      (cachedProfile.account_status && cachedProfile.account_status !== 'active')
    ) {
      return false;
    }

    const grace = await evaluateOfflineGrace(uid);
    setSession(fallbackSession);
    setProfile(cachedProfile);
    setIsPro(computeProStatus(cachedProfile));
    setIsOfflineMode(true);
    if (!grace.allowed) {
      setOfflineGraceExpired(true);
      setOfflineGraceReason(grace.reason);
    } else {
      setOfflineGraceExpired(false);
      setOfflineGraceReason(null);
    }
    return true;
  }, []);

  const reverifyOnlineSession = useCallback(async (): Promise<boolean> => {
    if (await getIsDeviceOffline()) {
      syncSupabaseAutoRefresh(false);
      return false;
    }
    syncSupabaseAutoRefresh(true);

    try {
      // Step 1: Refresh/recover token BEFORE getUser()
      const { data: refreshData, error: refreshErr } = await withTimeout(
        supabase.auth.refreshSession(),
        8000,
        'refreshSession'
      );
      if (refreshErr) {
        if (isAuthRevocationError(refreshErr)) {
          await signOut();
          return false;
        }
        if (isNetworkOrTimeoutError(refreshErr)) {
          return false;
        }
      }
      const activeSession = refreshData?.session ?? session;
      if (activeSession) {
        setSession(activeSession);
      }

      // Step 2: Live getUser() check
      const { data: userData, error: userErr } = await withTimeout(
        supabase.auth.getUser(),
        8000,
        'getUser'
      );
      if (userErr) {
        if (isAuthRevocationError(userErr)) {
          await signOut();
          return false;
        }
        return false;
      }
      if (!userData?.user) {
        await signOut();
        return false;
      }

      // Step 3: Live profile + ban/status check
      const hydrated = await fetchProfileWithFallback(userData.user.id);
      if (!hydrated) {
        return false;
      }

      if (hydrated.is_banned === true || (hydrated.account_status && hydrated.account_status !== 'active')) {
        setProfile(hydrated);
        setIsPro(computeProStatus(hydrated));
        setIsOfflineMode(false);
        setOfflineGraceExpired(false);
        setOfflineGraceReason(null);
        return false;
      }

      await recordOnlineAuthVerification(userData.user.id);
      setProfile(hydrated);
      setIsPro(computeProStatus(hydrated));
      setIsOfflineMode(false);
      setOfflineGraceExpired(false);
      setOfflineGraceReason(null);
      return true;
    } catch (err) {
      if (isAuthRevocationError(err)) {
        await signOut();
        return false;
      }
      return false;
    }
  }, [session, signOut]);

  useEffect(() => {
    let NetInfoMod: any = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('@react-native-community/netinfo');
      NetInfoMod = mod?.default ?? mod ?? null;
    } catch {
      NetInfoMod = null;
    }

    if (NetInfoMod && typeof NetInfoMod.fetch === 'function') {
      void Promise.resolve(NetInfoMod.fetch())
        .then((state: any) => {
          const online = !deriveIsOffline(state);
          isOnlineRef.current = online;
          syncSupabaseAutoRefresh(online);
        })
        .catch(() => {});
    }

    const netUnsub =
      NetInfoMod && typeof NetInfoMod.addEventListener === 'function'
        ? NetInfoMod.addEventListener((state: any) => {
            const online = !deriveIsOffline(state);
            isOnlineRef.current = online;
            syncSupabaseAutoRefresh(online);
          })
        : undefined;

    const subscription = AppState.addEventListener('change', async (nextAppState: AppStateStatus) => {
      if (nextAppState.match(/inactive|background/)) {
        syncSupabaseAutoRefresh(false);
        if (backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
      } else if (
        appState.current?.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        syncSupabaseAutoRefresh(isOnlineRef.current);
        const elapsedMs =
          backgroundedAtRef.current !== null ? Date.now() - backgroundedAtRef.current : 0;
        backgroundedAtRef.current = null;

        if (session && isOnlineRef.current) {
          void reverifyOnlineSession();
        }

        if (session && elapsedMs >= 15_000 && !isPickerSuppressed && !getIsIntentionalBackground()) {
          try {
            const biometricsPref = await AsyncStorage.getItem('@app_prefs_biometrics_enabled');
            if (biometricsPref !== 'true') {
              setIsLocked(false);
            } else {
              const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
              setIsLocked(enrolledLevel !== LocalAuthentication.SecurityLevel.NONE);
            }
          } catch {
            setIsLocked(false);
          }
        }
      }
      appState.current = nextAppState;
    });

    return () => {
      if (typeof netUnsub === 'function') netUnsub();
      subscription.remove();
    };
  }, [session, isPickerSuppressed, reverifyOnlineSession]);

  useEffect(() => {
    let isMounted = true;
    const bootstrapTimeout = setTimeout(() => {
      if (isMounted) {
        setIsLoading(false);
        setIsProLoading(false);
      }
    }, 11000);

    const handleSessionChange = async (newSession: Session | null) => {
      const currentHydrationId = ++hydrationIdRef.current;
      setSession(newSession);

      if (newSession?.user) {
        setIsProLoading(true);
        try {
          const hydratedProfile = await fetchProfileWithFallback(newSession.user.id);

          if (!isMounted || currentHydrationId !== hydrationIdRef.current) return;

          if (hydratedProfile) {
            let finalProfile = hydratedProfile;
            if (finalProfile.account_status === 'pending_deletion') {
              try {
                const { data: wasCancelled } = await (supabase as any).rpc('cancel_account_deletion');
                if (wasCancelled) {
                  void supabase.functions
                    .invoke('stripe-portal', {
                      body: { action: 'resume_subscriptions_on_reactivation' },
                    })
                    .catch(() => {});
                  const refreshed = await fetchProfileWithFallback(newSession.user.id);
                  if (refreshed) finalProfile = refreshed;
                }
              } catch (cancelErr) {
                console.warn('[AuthContext] Failed to auto-cancel pending deletion:', cancelErr);
              }
            }
            if (!finalProfile.trainer_id && newSession.user.email) {
              const cleanEmail = newSession.user.email.trim().toLowerCase();
              const pendingKey = `@pending_coach_invite_${cleanEmail}`;
              try {
                const rawPending = await AsyncStorage.getItem(pendingKey);
                if (rawPending) {
                  const parsed = JSON.parse(rawPending) as { code?: string; consentedAt?: string };
                  if (parsed?.code && parsed?.consentedAt) {
                    const { error: inviteErr } = await supabase.rpc('consume_trainer_invite', {
                      p_invite_code: parsed.code,
                      p_user_id: newSession.user.id,
                      p_consented_at: parsed.consentedAt,
                    } as any);
                    if (!inviteErr) {
                      const refreshed = await fetchProfileWithFallback(newSession.user.id);
                      if (refreshed) finalProfile = refreshed;
                    } else {
                      console.warn('[AuthContext] Pending invite consumption warning:', inviteErr.message);
                    }
                  }
                  await AsyncStorage.removeItem(pendingKey);
                }
              } catch (pendingErr) {
                console.warn('[AuthContext] Pending invite check skipped:', pendingErr);
              }
            }
            if (!isMounted || currentHydrationId !== hydrationIdRef.current) return;
            await recordOnlineAuthVerification(newSession.user.id);
            setIsOfflineMode(false);
            setOfflineGraceExpired(false);
            setOfflineGraceReason(null);
            setProfile(finalProfile);
            setIsPro(computeProStatus(finalProfile));
          } else {
            setIsOfflineMode(false);
            setOfflineGraceExpired(false);
            setOfflineGraceReason(null);
            setProfile(null);
            setResolvedAvatarUrl(null);
            setResolvedTrainerAvatarUrl(null);
            setIsPro(false);
          }
        } catch (e) {
          if (!isMounted || currentHydrationId !== hydrationIdRef.current) return;
          if (!isAuthRevocationError(e) && isNetworkOrTimeoutError(e)) {
            const hydratedOffline = await tryOfflineHydrationFromCache(newSession);
            if (hydratedOffline) {
              return;
            }
          } else if (isAuthRevocationError(e)) {
            await clearOfflineStoreForUser(newSession.user.id);
            await clearOfflineAuthGrace(newSession.user.id);
            await purgeSecureStoreAuthSession();
          }
          setIsOfflineMode(false);
          setOfflineGraceExpired(false);
          setOfflineGraceReason(null);
          setProfile(null);
          setResolvedAvatarUrl(null);
          setResolvedTrainerAvatarUrl(null);
          setIsPro(false);
        } finally {
          if (isMounted && currentHydrationId === hydrationIdRef.current) {
            setIsProLoading(false);
          }
        }
      } else {
        if (isMounted && currentHydrationId === hydrationIdRef.current) {
          setProfile(null);
          setResolvedAvatarUrl(null);
          setResolvedTrainerAvatarUrl(null);
          setIsPro(false);
          setIsProLoading(false);
          setIsLocked(false);
          setOfflineGraceExpired(false);
          setOfflineGraceReason(null);
        }
      }
    };

    const applyBiometricBootLock = async (hasSession: boolean) => {
      if (!isMounted) return;
      if (!hasSession) {
        setIsLocked(false);
        return;
      }
      try {
        const biometricsPref = await AsyncStorage.getItem('@app_prefs_biometrics_enabled');
        if (biometricsPref === 'true') {
          const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync();
          setIsLocked(enrolledLevel !== LocalAuthentication.SecurityLevel.NONE);
        } else {
          setIsLocked(false);
        }
      } catch {
        setIsLocked(false);
      }
    };

    // Initial session hydration: check connectivity first so aeroplane mode never triggers destructive refresh
    (async () => {
      try {
        const offline = await getIsDeviceOffline();
        isOnlineRef.current = !offline;
        syncSupabaseAutoRefresh(!offline);

        if (offline) {
          const rawSession = await readRawSecureStoreSession();
          if (!isMounted) return;
          if (rawSession) {
            const ok = await tryOfflineHydrationFromCache(rawSession);
            if (ok) {
              setIsProLoading(false);
              await applyBiometricBootLock(true);
              return;
            }
          }
          await handleSessionChange(null);
          await applyBiometricBootLock(false);
          return;
        }

        const { data: { session: initialSession }, error: sessErr } = await withTimeout(
          supabase.auth.getSession(),
          10000,
          'getSession'
        );
        if (!isMounted) return;

        if (sessErr && !initialSession && isNetworkOrTimeoutError(sessErr)) {
          const rawSession = await readRawSecureStoreSession();
          if (rawSession && (await tryOfflineHydrationFromCache(rawSession))) {
            setIsProLoading(false);
            await applyBiometricBootLock(true);
            return;
          }
        }

        await handleSessionChange(initialSession);
        await applyBiometricBootLock(Boolean(initialSession));
      } catch (err) {
        console.warn('[AuthContext] Initial getSession failed:', err);
        if (!isMounted) return;
        if (!isAuthRevocationError(err) && isNetworkOrTimeoutError(err)) {
          const rawSession = await readRawSecureStoreSession();
          if (rawSession && (await tryOfflineHydrationFromCache(rawSession))) {
            setIsProLoading(false);
            await applyBiometricBootLock(true);
            return;
          }
        }
        setSession(null);
        setProfile(null);
        setIsPro(false);
        setIsProLoading(false);
        setIsLocked(false);
      } finally {
        clearTimeout(bootstrapTimeout);
        if (isMounted) {
          setIsLoading(false);
        }
      }
    })();

    // Auth state changes: keep callback synchronous to avoid Supabase v2 GoTrue lock deadlock
    const { data: authListener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted || event === 'INITIAL_SESSION') return;
      setTimeout(() => {
        if (!isMounted) return;
        if (event === 'SIGNED_OUT' && !nextSession) {
          void (async () => {
            const offline = await getIsDeviceOffline();
            if (offline) {
              const rawSession = await readRawSecureStoreSession();
              if (rawSession) {
                // Ignore spurious offline SIGNED_OUT when SecureStore still holds a valid session
                return;
              }
            }
            if (!isMounted) return;
            void handleSessionChange(null);
          })();
          return;
        }
        void handleSessionChange(nextSession).then(() => {
          if (event === 'SIGNED_IN' && nextSession && isMounted) {
            setIsLocked(false); // Prevent lock loop on interactive sign-in
          }
        });
      }, 0);
    });

    return () => {
      isMounted = false;
      clearTimeout(bootstrapTimeout);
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
        isOfflineMode,
        offlineGraceExpired,
        offlineGraceReason,
        reverifyOnlineSession,
        isTrainingDay,
        setIsTrainingDay,
        unlock,
        suppressLockForPicker,
        isPickerSuppressed,
        refreshProfile,
        checkProStatus,
        signOut,
        resolvedAvatarUrl,
        resolvedTrainerAvatarUrl,
        setResolvedAvatarUrl,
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

