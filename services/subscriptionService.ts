import AsyncStorage from "@react-native-async-storage/async-storage";
import { SubscriptionTier, getTierLimits } from "../constants/subscriptions";
import { isActiveTrainerLinkedProfile } from "../ctx/AuthContext";
import { supabase } from "../lib/supabase";

export interface SwipeLimitStatus {
  allowed: boolean;
  swipesToday: number;
  limit: number;
  remaining: number;
  tier: SubscriptionTier;
  isDailyCalibrationComplete: boolean;
}

export function getTodayDateString(): string {
  return new Date().toISOString().split("T")[0];
}

export async function getDailySwipeStatus(
  userId: string | null | undefined,
  currentTier?: SubscriptionTier | string | null,
  trainerId?: string | null
): Promise<SwipeLimitStatus> {
  let isTrainerLinked = false;
  let resolvedTier = (currentTier || "free").toLowerCase() as SubscriptionTier;

  let swipesToday = 0;
  let lastSwipeDate: string | null = null;
  const today = getTodayDateString();

  if (userId) {
    try {
      const [profileRes, prefsRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("trainer_id, client_state, subscription_tier, subscription_status, swipes_today, last_swipe_date")
          .eq("id", userId)
          .single(),
        supabase
          .from("user_preferences")
          .select("last_swipe_timestamp")
          .eq("user_id", userId)
          .maybeSingle(),
      ]);

      if (profileRes.error) {
        const fallbackProfile = await supabase
          .from("profiles")
          .select("trainer_id, client_state, subscription_tier, subscription_status")
          .eq("id", userId)
          .single();

        if (fallbackProfile.data) {
          isTrainerLinked = isActiveTrainerLinkedProfile(fallbackProfile.data as any);
          const dbTier =
            (fallbackProfile.data as any)?.subscription_tier ||
            (fallbackProfile.data as any)?.subscription_status;
          if (!currentTier && dbTier) {
            resolvedTier = dbTier.toLowerCase() as SubscriptionTier;
          }
        }
      } else if (profileRes.data) {
        const pData = profileRes.data as any;
        isTrainerLinked = isActiveTrainerLinkedProfile(pData);
        const dbTier = pData.subscription_tier || pData.subscription_status;
        if (!currentTier && dbTier) {
          resolvedTier = dbTier.toLowerCase() as SubscriptionTier;
        }
        if (typeof pData.swipes_today === "number" && pData.last_swipe_date === today) {
          swipesToday = pData.swipes_today;
          lastSwipeDate = today;
        } else if (pData.last_swipe_date && pData.last_swipe_date !== today) {
          swipesToday = 0;
          lastSwipeDate = pData.last_swipe_date;
        }
      }

      if (!prefsRes.error && prefsRes.data && !lastSwipeDate) {
        const lastSwipeTimestamp = prefsRes.data.last_swipe_timestamp || null;
        lastSwipeDate = lastSwipeTimestamp ? lastSwipeTimestamp.split("T")[0] : null;
      }

      const localKey = `@daily_swipes_${userId}_${today}`;
      const rawLocal = await AsyncStorage.getItem(localKey);
      const localCount = rawLocal ? parseInt(rawLocal, 10) || 0 : 0;

      if (lastSwipeDate === today || !lastSwipeDate) {
        swipesToday = Math.max(swipesToday, localCount);
      } else {
        swipesToday = localCount;
      }
    } catch (error) {
      console.error("[Profile Fetch Error]:", error);
      const localKey = `@daily_swipes_${userId}_${today}`;
      const raw = await AsyncStorage.getItem(localKey);
      swipesToday = raw ? parseInt(raw, 10) || 0 : 0;
    }
  } else if (trainerId) {
    isTrainerLinked = true;
  }

  // Active trainer-linked clients inherit at least Pro tier limit
  const tier: SubscriptionTier = isTrainerLinked && resolvedTier !== "athlete" ? "pro" : resolvedTier;
  const tierConfig = getTierLimits(tier);
  const limit = tierConfig.maxCatalogSwipesDaily;

  // Free tier has 0 catalog swipes allowed (only 10 onboarding swipes)
  if (limit === 0) {
    return {
      allowed: false,
      swipesToday: 0,
      limit: 0,
      remaining: 0,
      tier,
      isDailyCalibrationComplete: false,
    };
  }

  const remaining = Math.max(0, limit - swipesToday);
  const allowed = swipesToday < limit;

  return {
    allowed,
    swipesToday,
    limit,
    remaining,
    tier,
    isDailyCalibrationComplete: swipesToday >= 5,
  };
}

export async function recordDailySwipe(
  userId: string | null | undefined,
  currentTier?: SubscriptionTier | string | null,
  trainerId?: string | null
): Promise<SwipeLimitStatus> {
  const currentStatus = await getDailySwipeStatus(userId, currentTier, trainerId);
  if (!currentStatus.allowed) {
    return currentStatus;
  }

  const today = getTodayDateString();
  const newSwipesToday = currentStatus.swipesToday + 1;
  const remaining = Math.max(0, currentStatus.limit - newSwipesToday);
  const allowed = newSwipesToday < currentStatus.limit;

  if (userId) {
    const localKey = `@daily_swipes_${userId}_${today}`;
    await AsyncStorage.setItem(localKey, String(newSwipesToday));

    try {
      const nowIso = new Date().toISOString();
      await Promise.all([
        supabase
          .from("user_preferences")
          .upsert(
            {
              user_id: userId,
              last_swipe_timestamp: nowIso,
              updated_at: nowIso,
            },
            { onConflict: "user_id" }
          ),
        supabase
          .from("profiles")
          .update({
            swipes_today: newSwipesToday,
            last_swipe_date: today,
          } as any)
          .eq("id", userId),
      ]);
    } catch (err) {
      console.warn("[subscriptionService] Error updating daily swipe counters:", err);
    }
  }

  return {
    allowed,
    swipesToday: newSwipesToday,
    limit: currentStatus.limit,
    remaining,
    tier: currentStatus.tier,
    isDailyCalibrationComplete: newSwipesToday >= 5,
  };
}

export async function upgradeSubscriptionTier(
  userId: string,
  tier: "pro" | "athlete"
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from("profiles")
      .update({
        subscription_tier: tier,
        subscription_status: tier,
        is_pro: true,
      })
      .eq("id", userId);

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to upgrade subscription" };
  }
}
