import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useScrollToTop } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect, useRouter } from "expo-router";
import { FONT_FAMILY } from "../../../constants/Typography";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { getSecureAvatarUrl } from "../../../lib/storage";

interface SettingsMenuItem {
  id: string;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: string;
}

const MENU_ITEMS: SettingsMenuItem[] = [
  {
    id: "personal-details",
    title: "Personal Details",
    subtitle: "Name, age, sex, height, weight & activity",
    icon: "person-outline",
    route: "/(tabs)/profile/personal-details",
  },
  {
    id: "nutritional-targets",
    title: "Nutritional Targets",
    subtitle: "Daily calories, macros, goals & PT plan",
    icon: "nutrition-outline",
    route: "/(tabs)/profile/nutritional-targets",
  },
  {
    id: "taste-profile",
    title: "Taste Profile Calibration",
    subtitle: "Calibrate or refresh your meal preferences",
    icon: "flame-outline",
    route: "/(onboarding)/taste-profile",
  },
  {
    id: "app-settings",
    title: "App Settings & Permissions",
    subtitle: "Theme, notifications, alerts & health sync",
    icon: "options-outline",
    route: "/(tabs)/profile/app-settings",
  },
  {
    id: "account-security",
    title: "Account & Security",
    subtitle: "Trainer linkage, biometrics, security & sign out",
    icon: "shield-checkmark-outline",
    route: "/(tabs)/profile/account-security",
  },
  {
    id: "help-support",
    title: "Help & Support",
    subtitle: "FAQs and quick MacroStack usage guidance",
    icon: "help-circle-outline",
    route: "/(tabs)/profile/help-support",
  },
];

export default function ProfileMenuScreen() {
  const router = useRouter();
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  try {
    useScrollToTop(scrollRef);
  } catch {
    // Graceful fallback if navigation container is not yet mounted
  }
  useFocusEffect(
    useCallback(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }, [])
  );
  const { profile, session, isPro } = useAuth();
  const { colors, isDark } = useTheme();
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  const rawTier = (
    profile?.subscription_tier ||
    profile?.subscription_status ||
    ""
  ).toLowerCase();
  const userTier =
    rawTier === "athlete"
      ? "ATHLETE"
      : rawTier === "pro" || isPro || profile?.is_pro
        ? "PRO"
        : "CORE";
  const isPaidTier = userTier === "ATHLETE" || userTier === "PRO";

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (profile?.avatar_url) {
      getSecureAvatarUrl(profile.avatar_url).then((url) => {
        setAvatarUrl(url || profile.avatar_url || null);
      });
    } else {
      setAvatarUrl(null);
    }
  }, [profile?.avatar_url]);

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top"]}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.heroCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.avatarContainer}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} contentFit="cover" />
            ) : (
              <View
                style={[
                  styles.avatarPlaceholder,
                  { backgroundColor: isDark ? "#262626" : "#f1f5f9", borderColor: colors.borderSubtle },
                ]}
              >
                <Ionicons name="person" size={40} color={colors.textSecondary} />
              </View>
            )}
            {isPaidTier && (
              <View style={[styles.proBadge, { backgroundColor: colors.primary }]}>
                <Ionicons name="flash" size={10} color="#0a0a0a" />
                <Text style={styles.proBadgeText}>{userTier}</Text>
              </View>
            )}
          </View>

          <View style={styles.heroDetails}>
            <Text style={[styles.userName, { color: colors.text }]}>
              {profile?.full_name?.trim() || "Member"}
            </Text>
            <Text style={[styles.userEmail, { color: colors.textSecondary }]} numberOfLines={1}>
              {session?.user?.email || "Personalized Fitness"}
            </Text>
            {profile?.trainer_id ? (
              <View
                style={[
                  styles.coachTag,
                  {
                    backgroundColor: isDark ? "rgba(74, 222, 128, 0.12)" : "rgba(74, 222, 128, 0.1)",
                    borderColor: isDark ? "rgba(74, 222, 128, 0.3)" : "rgba(74, 222, 128, 0.25)",
                  },
                ]}
              >
                <View style={[styles.coachTagDot, { backgroundColor: colors.success || "#10b981" }]} />
                <Text style={[styles.coachTagText, { color: colors.primary }]}>Trainer Linked</Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text style={[styles.sectionHeader, { color: colors.textMuted }]}>SETTINGS & PREFERENCES</Text>

        <View style={[styles.menuListCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          {MENU_ITEMS.map((item, index) => {
            const isLast = index === MENU_ITEMS.length - 1;
            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.menuItem,
                  !isLast && { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
                ]}
                onPress={() => router.push(item.route as any)}
                activeOpacity={0.7}
              >
                <View
                  style={[
                    styles.iconCircle,
                    { backgroundColor: isDark ? "rgba(74, 222, 128, 0.12)" : "rgba(74, 222, 128, 0.1)" },
                  ]}
                >
                  <Ionicons name={item.icon} size={20} color={colors.primary} />
                </View>
                <View style={styles.itemTextContainer}>
                  <Text style={[styles.itemTitle, { color: colors.text }]}>{item.title}</Text>
                  <Text style={[styles.itemSubtitle, { color: colors.textSecondary }]}>{item.subtitle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            );
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}


const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 44, gap: 18 },
  heroCard: { borderRadius: 24, borderWidth: 1, padding: 24, flexDirection: "row", alignItems: "center", gap: 18 },
  avatarContainer: { position: "relative" },
  avatar: { width: 80, height: 80, borderRadius: 40 },
  avatarPlaceholder: { width: 80, height: 80, borderRadius: 40, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  proBadge: { position: "absolute", bottom: -2, right: -4, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8 },
  proBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 9, color: "#0a0a0a", letterSpacing: 0.5 },
  heroDetails: { flex: 1, gap: 4 },
  userName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, letterSpacing: -0.4 },
  userEmail: { fontFamily: FONT_FAMILY.regular, fontSize: 13 },
  coachTag: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, borderWidth: 1, marginTop: 4 },
  coachTagDot: { width: 6, height: 6, borderRadius: 3 },
  coachTagText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  sectionHeader: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, letterSpacing: 0.9, marginTop: 6, marginLeft: 4 },
  menuListCard: { borderRadius: 24, borderWidth: 1, overflow: "hidden" },
  menuItem: { flexDirection: "row", alignItems: "center", minHeight: 72, paddingVertical: 18, paddingHorizontal: 20, gap: 16 },
  iconCircle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  itemTextContainer: { flex: 1, gap: 3 },
  itemTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 16 },
  itemSubtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
});
