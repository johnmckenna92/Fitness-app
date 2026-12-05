import React, { useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";

interface CustomToggleProps {
  value: boolean;
  onValueChange: (val: boolean) => void;
  accessibilityLabel?: string;
}

export function CustomToggle({ value, onValueChange, accessibilityLabel }: CustomToggleProps) {
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => onValueChange(!value)}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={accessibilityLabel}
      style={[styles.customToggleTrack, { backgroundColor: value ? "#10b981" : "#71717a40" }]}
      className={value ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-700"}
    >
      <View style={[styles.customToggleThumb, { alignSelf: value ? "flex-end" : "flex-start" }]} />
    </TouchableOpacity>
  );
}

interface PermissionsAndAlertsCardProps {
  pushEnabled: boolean;
  mealRemindersEnabled: boolean;
  coachAlertsEnabled: boolean;
  isTrainerLinked?: boolean;
  onTogglePush: (val: boolean) => void;
  onToggleMeals: (val: boolean) => void;
  onToggleCoach: (val: boolean) => void;
  isSyncingHealth?: boolean;
  stepsRAG?: string | null;
  healthSyncError?: string | null;
  healthSyncStatus?: string | null;
  onSyncHealth?: () => void;
  onOpenSettings?: () => void;
}

export function PermissionsAndAlertsCard({
  pushEnabled,
  mealRemindersEnabled,
  coachAlertsEnabled,
  isTrainerLinked = false,
  onTogglePush,
  onToggleMeals,
  onToggleCoach,
  isSyncingHealth = false,
  stepsRAG,
  healthSyncError,
  healthSyncStatus,
  onSyncHealth,
  onOpenSettings,
}: PermissionsAndAlertsCardProps) {
  const { colors, isDark } = useTheme();
  const [techExpanded, setTechExpanded] = useState(false);
  const isWearableConnected =
    Boolean(stepsRAG) && !healthSyncError && healthSyncStatus !== "permission_required";
  const wearablePlatformName = Platform.OS === "ios" ? "Apple Health" : "Health Connect";

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(16, 185, 129, 0.15)" : "rgba(16, 185, 129, 0.12)" }]}>
            <Ionicons name="shield-checkmark-outline" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Permissions & Alerts</Text>
        </View>
      </View>

      <Text style={[styles.label, { color: colors.textSecondary }]}>WEARABLE HEALTH SYNC</Text>
      <View style={[styles.wearableBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
        <View style={styles.wearableTopRow}>
          <View style={styles.wearableInfo}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name={Platform.OS === "ios" ? "heart-outline" : "fitness-outline"} size={17} color={colors.primary} />
              <Text style={[styles.wearableTitle, { color: colors.text }]}>{wearablePlatformName}</Text>
            </View>
            <Text style={[styles.wearableSub, { color: colors.textMuted }]}>Daily step count & adherence tracking</Text>
          </View>

          <View style={[styles.statusBadge, {
            backgroundColor: isWearableConnected
              ? (isDark ? "rgba(16, 185, 129, 0.15)" : "rgba(16, 185, 129, 0.12)")
              : (isDark ? "rgba(245, 158, 11, 0.15)" : "rgba(245, 158, 11, 0.12)"),
            borderColor: isWearableConnected ? "rgba(16, 185, 129, 0.3)" : "rgba(245, 158, 11, 0.3)",
          }]}>
            <View style={[styles.statusDot, { backgroundColor: isWearableConnected ? colors.success : colors.warning }]} />
            <Text style={[styles.statusBadgeText, { color: isWearableConnected ? colors.success : colors.warning }]}>
              {isWearableConnected ? "Connected" : "Action Needed"}
            </Text>
          </View>
        </View>

        <View style={styles.wearableActionRow}>
          <TouchableOpacity
            style={[styles.syncBtn, { backgroundColor: colors.primary, opacity: isSyncingHealth ? 0.7 : 1 }]}
            onPress={onSyncHealth}
            disabled={isSyncingHealth}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Sync Health Now"
          >
            {isSyncingHealth ? (
              <ActivityIndicator size="small" color="#0a0a0a" />
            ) : (
              <Ionicons name="sync" size={15} color="#0a0a0a" />
            )}
            <Text style={styles.syncBtnText}>
              {isSyncingHealth
                ? "Syncing..."
                : isWearableConnected
                ? "Sync Now"
                : `Connect ${wearablePlatformName}`}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.divider} />
      <Text style={[styles.label, { color: colors.textSecondary }]}>NOTIFICATIONS & ALERTS</Text>

      <View style={styles.toggleRow}>
        <View style={styles.toggleInfo}>
          <Text style={[styles.toggleTitle, { color: colors.text }]}>Push Notifications</Text>
          <Text style={[styles.toggleSub, { color: colors.textMuted }]}>Daily reminders & schedule updates</Text>
        </View>
        <CustomToggle value={pushEnabled} onValueChange={onTogglePush} accessibilityLabel="Toggle Push Notifications" />
      </View>

      <View style={[styles.toggleRow, !isTrainerLinked && { marginBottom: 0 }]}>
        <View style={styles.toggleInfo}>
          <Text style={[styles.toggleTitle, { color: colors.text }]}>Meal Log Reminders</Text>
          <Text style={[styles.toggleSub, { color: colors.textMuted }]}>Breakfast, lunch, and dinner prompts</Text>
        </View>
        <CustomToggle value={mealRemindersEnabled} onValueChange={onToggleMeals} accessibilityLabel="Toggle Meal Log Reminders" />
      </View>

      {isTrainerLinked && (
        <View style={[styles.toggleRow, { marginBottom: 0 }]}>
          <View style={styles.toggleInfo}>
            <Text style={[styles.toggleTitle, { color: colors.text }]}>Coach Updates</Text>
            <Text style={[styles.toggleSub, { color: colors.textMuted }]}>Direct feedback and target adjustments from trainer</Text>
          </View>
          <CustomToggle value={coachAlertsEnabled} onValueChange={onToggleCoach} accessibilityLabel="Toggle Coach Updates" />
        </View>
      )}

      <View style={styles.divider} />

      <TouchableOpacity
        onPress={() => setTechExpanded((prev) => !prev)}
        activeOpacity={0.75}
        style={styles.techHeader}
      >
        <Text style={[styles.techHeaderText, { color: colors.textSecondary }]}>
          Technical Details
        </Text>
        <Ionicons
          name={techExpanded ? "chevron-up" : "chevron-down"}
          size={16}
          color={colors.textMuted}
        />
      </TouchableOpacity>

      {techExpanded && (
        <View style={[styles.techBody, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <Text style={[styles.techLine, { color: colors.textSecondary }]}>
            Privacy Mode: On-device step evaluation (raw health metrics never leave your device).
          </Text>
          <Text style={[styles.techLine, { color: colors.textMuted }]}>
            Sync State: {healthSyncStatus || "idle"} {stepsRAG ? `· RAG: ${stepsRAG.toUpperCase()}` : ""}
          </Text>
          {healthSyncError ? (
            <Text style={[styles.techLine, { color: colors.warning }]}>
              Notice: {healthSyncError}
            </Text>
          ) : null}
          {onOpenSettings && (
            <TouchableOpacity
              onPress={onOpenSettings}
              activeOpacity={0.8}
              style={[styles.osSettingsBtn, { backgroundColor: colors.card, borderColor: colors.borderSubtle }]}
            >
              <Ionicons name="settings-outline" size={15} color={colors.text} />
              <Text style={[styles.osSettingsText, { color: colors.text }]}>
                Open {wearablePlatformName} OS Settings
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 22, elevation: 3 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 12 },
  iconCircle: { width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, letterSpacing: -0.2 },
  label: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7, marginBottom: 10 },
  wearableBox: { borderRadius: 16, borderWidth: 1, padding: 16, marginBottom: 6 },
  wearableTopRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 14 },
  wearableInfo: { flex: 1, marginRight: 10 },
  wearableTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  wearableSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  statusBadge: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12, borderWidth: 1 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.2 },
  wearableActionRow: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center" },
  syncBtn: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 14 },
  syncBtnText: { color: "#0a0a0a", fontFamily: FONT_FAMILY.extrabold, fontSize: 13, letterSpacing: 0.2 },
  divider: { height: 1, backgroundColor: "rgba(148, 163, 184, 0.15)", marginVertical: 16 },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, marginBottom: 12 },
  toggleInfo: { flex: 1, marginRight: 16 },
  toggleTitle: { fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  techHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6 },
  techHeaderText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  techBody: { marginTop: 10, borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  techLine: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17 },
  osSettingsBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 42, borderRadius: 12, borderWidth: 1, marginTop: 4 },
  osSettingsText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  customToggleTrack: {
    width: 46,
    height: 26,
    borderRadius: 13,
    padding: 3,
    justifyContent: "center",
  },
  customToggleThumb: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.5,
    elevation: 2,
  },
});

