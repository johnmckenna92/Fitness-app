import React, { useMemo, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { showAppAlert } from "../../components/CustomAlert";
import { countPendingOfflineMutations } from "../../services/offlineStore";
import { AppText } from "../../components/ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { buildAvatarCacheKey } from "../../lib/storage";

interface SettingsMenuItem {
  id: string;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: string;
}

interface SettingsSection {
  title: string;
  items: SettingsMenuItem[];
}

export default function ProfileMenuScreen() {
  const router = useRouter();
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const { profile, session, signOut, resolvedAvatarUrl } = useAuth();
  const { hasProAccess: isPaidTier, isTrial, isActiveTrainerLinked } = useEntitlements();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [techExpanded, setTechExpanded] = useState(false);

  const sections: SettingsSection[] = useMemo(() => {
    const coachingItem: SettingsMenuItem = isActiveTrainerLinked
      ? {
          id: "my-coach",
          title: "My Coach",
          subtitle: "Bio, credentials, coach notes & unlink",
          icon: "ribbon-outline",
          route: "/profile/my-coach",
        }
      : {
          id: "link-coach",
          title: "Link a Coach",
          subtitle: "Connect using your trainer's MS- invite code",
          icon: "link-outline",
          route: "/profile/link-coach",
        };

    return [
      {
        title: "NUTRITION & ROUTINE",
        items: [
          {
            id: "personal-details",
            title: "Personal Details",
            subtitle: "Name, avatar, metrics, activity & dynamic scaling",
            icon: "person-outline",
            route: "/profile/personal-details",
          },
          {
            id: "macros-targets",
            title: "Macros & Goals",
            subtitle: "Daily calories, P/C/F, step goal & flexibility",
            icon: "nutrition-outline",
            route: "/profile/macros-targets",
          },
          {
            id: "meal-slots",
            title: "Meal Slots & Training Schedule",
            subtitle: "Custom meal slots, calorie shares & training days",
            icon: "restaurant-outline",
            route: "/profile/meal-slots",
          },
          {
            id: "dietary-allergens",
            title: "Dietary & Allergens",
            subtitle: "Dietary preferences & hard ingredient exclusions",
            icon: "leaf-outline",
            route: "/dietary-allergens",
          },
        ],
      },
      {
        title: "COACHING",
        items: [coachingItem],
      },
      {
        title: "APP & PREFERENCES",
        items: [
          {
            id: "health-sync",
            title: "Health Sync & Privacy",
            subtitle: "Health Connect permissions, Enhanced Context & coach sharing",
            icon: "shield-checkmark-outline",
            route: "/health-sync",
          },
          {
            id: "display-accessibility",
            title: "Display & Accessibility",
            subtitle: "Light, Obsidian Dark, High Contrast & text size",
            icon: "contrast-outline",
            route: "/profile/display-accessibility",
          },
          {
            id: "notifications-reminders",
            title: "Notifications & Reminders",
            subtitle: "Push notifications, meal reminders & coach alerts",
            icon: "notifications-outline",
            route: "/profile/notifications-reminders",
          },
        ],
      },
      {
        title: "ACCOUNT & SUPPORT",
        items: [
          ...(!isActiveTrainerLinked
            ? [
                {
                  id: "membership-plan",
                  title: "Membership & Plan",
                  subtitle: "View your plan and Pro features",
                  icon: "card-outline" as const,
                  route: "/subscription",
                },
              ]
            : []),
          {
            id: "account-security",
            title: "Account & Security",
            subtitle: "Biometrics, password & account deletion",
            icon: "shield-checkmark-outline",
            route: "/profile/account-security",
          },
          {
            id: "help-support",
            title: "Help & Support",
            subtitle: "FAQs, Quick Start reset & legal links",
            icon: "help-circle-outline",
            route: "/profile/help-support",
          },
          {
            id: "credits",
            title: "Credits & Licences",
            subtitle: "RepDB visuals, UK CoFID OGL v3.0 & Open Food Facts",
            icon: "document-text-outline",
            route: "/profile/credits",
          },
        ],
      },
    ];
  }, [isActiveTrainerLinked]);

  const handleSignOut = async () => {
    const pendingCount = profile?.id
      ? await countPendingOfflineMutations(profile.id).catch(() => 0)
      : 0;
    if (pendingCount > 0) {
      showAppAlert(
        "Unsynced Changes on Device",
        `You have ${pendingCount} offline ${pendingCount === 1 ? "change" : "changes"} waiting to sync. Signing out now will discard them from this device.`,
        [
          { text: "Sync When Online", style: "cancel" },
          { text: "Sign Out & Discard", style: "destructive", onPress: () => void signOut() },
        ]
      );
      return;
    }
    showAppAlert("Sign Out", "Are you sure you want to sign out of MacroStack?", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign Out", style: "destructive", onPress: () => void signOut() },
    ]);
  };

  const userTier = isTrial ? "PRO TRIAL" : isPaidTier ? "PRO" : "CORE";
  const appVersion = Constants.expoConfig?.version || "1.0.0";
  const avatarUri = resolvedAvatarUrl || profile?.avatar_url || null;

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "bottom"]}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: colors.borderSubtle,
        }}
      >
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)" as any))}
          accessibilityLabel="Back"
          accessibilityRole="button"
          activeOpacity={0.75}
          style={{
            width: 38,
            height: 38,
            borderRadius: 19,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
            backgroundColor: colors.surfaceSubtle,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <AppText style={{ fontFamily: FONT_FAMILY.extrabold, fontSize: 16, color: colors.text }}>
          Profile
        </AppText>
        <View style={{ width: 38, height: 38 }} />
      </View>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 56 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.heroCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.avatarContainer}>
            {avatarUri ? (
              <Image
                source={{
                  uri: avatarUri,
                  cacheKey: buildAvatarCacheKey(profile?.id, profile?.avatar_url),
                }}
                style={styles.avatar}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={0}
              />
            ) : (
              <View
                style={[
                  styles.avatarPlaceholder,
                  { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                ]}
              >
                <Ionicons name="person" size={40} color={colors.textSecondary} />
              </View>
            )}
            {isPaidTier && !isActiveTrainerLinked && (
              <View style={[styles.proBadge, { backgroundColor: colors.primary }]}>
                <Ionicons name="flash" size={10} color={colors.onPrimary} />
                <AppText style={[styles.proBadgeText, { color: colors.onPrimary }]}>{userTier}</AppText>
              </View>
            )}
          </View>

          <View style={styles.heroDetails}>
            <AppText style={[styles.userName, { color: colors.text }]} numberOfLines={1}>
              {profile?.full_name?.trim() || "Member"}
            </AppText>
            <AppText style={[styles.userEmail, { color: colors.textSecondary }]} numberOfLines={1}>
              {session?.user?.email || "Personalised Fitness"}
            </AppText>
            {isActiveTrainerLinked ? (
              <View
                style={[
                  styles.coachTag,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primaryBorder,
                  },
                ]}
              >
                <View style={[styles.coachTagDot, { backgroundColor: colors.success }]} />
                <AppText style={[styles.coachTagText, { color: colors.primaryText }]}>Trainer Linked</AppText>
              </View>
            ) : null}
          </View>
        </View>

        {sections.map((section) => (
          <View key={section.title} style={{ gap: 8 }}>
            <AppText style={[styles.sectionHeader, { color: colors.textMuted }]}>
              {section.title}
            </AppText>
            <View style={[styles.menuListCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              {section.items.map((item, index) => {
                const isLast = index === section.items.length - 1;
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
                        { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                      ]}
                    >
                      <Ionicons name={item.icon} size={20} color={colors.primaryText} />
                    </View>
                    <View style={styles.itemTextContainer}>
                      <AppText style={[styles.itemTitle, { color: colors.text }]}>{item.title}</AppText>
                      <AppText style={[styles.itemSubtitle, { color: colors.textSecondary }]}>{item.subtitle}</AppText>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ))}

        {/* Subtle Expandable Version & Technical Details Footer */}
        <View style={[styles.versionCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <TouchableOpacity
            onPress={() => setTechExpanded((prev) => !prev)}
            activeOpacity={0.75}
            style={styles.versionRow}
          >
            <AppText style={[styles.versionText, { color: colors.textMuted }]}>
              MacroStack v{appVersion}
            </AppText>
            <Ionicons
              name={techExpanded ? "chevron-up" : "chevron-down"}
              size={16}
              color={colors.textMuted}
            />
          </TouchableOpacity>
          {techExpanded && (
            <View style={[styles.techDetailsBox, { borderTopColor: colors.borderSubtle }]}>
              <AppText style={[styles.techLine, { color: colors.textSecondary }]}>
                Account ID: {(profile as any)?.account_number || "Pending Assignment"}
              </AppText>
              <AppText style={[styles.techLine, { color: colors.textSecondary }]}>
                Account Status:{" "}
                {profile?.account_status === "pending_deletion"
                  ? "Pending Deletion"
                  : profile?.client_state === "frozen"
                  ? "Paused"
                  : "Active"}
              </AppText>
            </View>
          )}
        </View>

        <TouchableOpacity
          onPress={handleSignOut}
          activeOpacity={0.8}
          style={[
            styles.signOutBtn,
            { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
          ]}
        >
          <Ionicons name="log-out-outline" size={18} color={colors.destructive} />
          <AppText style={[styles.signOutText, { color: colors.destructive }]}>Sign Out</AppText>
        </TouchableOpacity>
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
  proBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 9, letterSpacing: 0.5 },
  heroDetails: { flex: 1, gap: 4 },
  userName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22, letterSpacing: -0.4 },
  userEmail: { fontFamily: FONT_FAMILY.regular, fontSize: 13 },
  coachTag: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8, borderWidth: 1, marginTop: 4 },
  coachTagDot: { width: 6, height: 6, borderRadius: 3 },
  coachTagText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  sectionHeader: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.9, marginLeft: 4 },
  menuListCard: { borderRadius: 22, borderWidth: 1, overflow: "hidden" },
  menuItem: { flexDirection: "row", alignItems: "center", minHeight: 68, paddingVertical: 15, paddingHorizontal: 18, gap: 14 },
  iconCircle: { width: 42, height: 42, borderRadius: 21, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  itemTextContainer: { flex: 1, gap: 2 },
  itemTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15.5 },
  itemSubtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 17 },
  versionCard: { borderRadius: 16, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12 },
  versionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  versionText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  techDetailsBox: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, gap: 4 },
  techLine: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  signOutBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 50,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 6,
  },
  signOutText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});
