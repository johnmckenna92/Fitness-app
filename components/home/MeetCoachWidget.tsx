import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { buildAvatarCacheKey, getSecureAvatarUrl } from "../../lib/storage";
import { fetchCoachHubUnreadSummary } from "../../services/coachHubService";
import { AppText } from "../ui/AppText";

export default function MeetCoachWidget() {
  const router = useRouter();
  const { profile, resolvedTrainerAvatarUrl } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();

  const rawTrainer = profile?.trainer;
  const trainer = Array.isArray(rawTrainer) ? rawTrainer[0] : rawTrainer;
  const trainerId = trainer?.id || profile?.trainer_id || null;
  const userId = profile?.id || null;

  const [fetchedAvatarUri, setFetchedAvatarUri] = useState<string | null>(
    trainer?.avatar_url || null
  );
  const avatarUri = resolvedTrainerAvatarUrl || fetchedAvatarUri;
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (resolvedTrainerAvatarUrl) {
      return;
    }
    let isMounted = true;
    async function resolveAvatar() {
      if (trainer?.avatar_url) {
        try {
          const secure = await getSecureAvatarUrl(trainer.avatar_url);
          if (isMounted) setFetchedAvatarUri(secure || trainer.avatar_url);
        } catch {
          if (isMounted) setFetchedAvatarUri(trainer.avatar_url);
        }
      } else if (isMounted) {
        setFetchedAvatarUri(null);
      }
    }
    void resolveAvatar();
    return () => {
      isMounted = false;
    };
  }, [trainer?.avatar_url, resolvedTrainerAvatarUrl]);

  const loadUnread = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId || !trainerId) {
      setUnreadCount(0);
      return;
    }
    try {
      const summary = await fetchCoachHubUnreadSummary(userId, trainerId);
      setUnreadCount(summary.totalUnread);
    } catch {
      // Keep last known count on transient network failure
    }
  }, [isActiveTrainerLinked, userId, trainerId]);

  useFocusEffect(
    useCallback(() => {
      void loadUnread();
    }, [loadUnread])
  );

  if (!isActiveTrainerLinked) {
    return null;
  }

  const coachName = trainer?.full_name?.trim() || "Your Coach";
  const subtitle =
    unreadCount > 0
      ? `${unreadCount} unread ${unreadCount === 1 ? "update" : "updates"} in your Coach Hub`
      : trainer?.coach_working_hours?.trim() ||
        "Profile, contact details & documents";

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push("/coach-hub" as any)}
      accessibilityRole="button"
      accessibilityLabel={`${coachName} · Your PT`}
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: unreadCount > 0 ? colors.primary : colors.cardBorder,
        },
      ]}
    >
      <View style={styles.row}>
        <View style={styles.avatarWrap}>
          {avatarUri ? (
            <Image
              source={{
                uri: avatarUri,
                cacheKey: buildAvatarCacheKey(trainerId, trainer?.avatar_url),
              }}
              style={styles.avatar}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          ) : (
            <View
              style={[
                styles.avatarFallback,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primaryBorder,
                },
              ]}
            >
              <Ionicons name="person" size={22} color={colors.primaryText} />
            </View>
          )}
          <View
            style={[
              styles.activeDot,
              { backgroundColor: colors.success, borderColor: colors.card },
            ]}
          />
        </View>

        <View style={styles.textWrap}>
          <View style={styles.eyebrowRow}>
            <AppText
              style={[styles.eyebrow, { color: colors.primaryText }]}
              numberOfLines={1}
            >
              COACH HUB
            </AppText>
            {unreadCount > 0 && (
              <View
                style={[styles.unreadPill, { backgroundColor: colors.primary }]}
              >
                <AppText
                  style={[styles.unreadPillText, { color: colors.onPrimary }]}
                >
                  {unreadCount > 9 ? "9+" : unreadCount} NEW
                </AppText>
              </View>
            )}
          </View>
          <AppText
            style={[styles.title, { color: colors.text }]}
            numberOfLines={1}
          >
            {coachName} · Your PT
          </AppText>
          <AppText
            style={[
              styles.subtitle,
              { color: unreadCount > 0 ? colors.text : colors.textSecondary },
            ]}
            numberOfLines={1}
          >
            {subtitle}
          </AppText>
        </View>

        <Ionicons
          name="chevron-forward"
          size={18}
          color={unreadCount > 0 ? colors.primaryText : colors.textMuted}
        />
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatarWrap: {
    position: "relative",
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  activeDot: {
    position: "absolute",
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  textWrap: {
    flex: 1,
    gap: 2,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.9,
  },
  unreadPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  unreadPillText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    fontVariant: ["tabular-nums"],
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
  },
  subtitle: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
  },
});
