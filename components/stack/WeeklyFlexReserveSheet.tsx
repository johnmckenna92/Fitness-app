import { X } from "lucide-react-native";
import React, { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { supabase } from "../../lib/supabase";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";
import { triggerSaveTick } from "../ui/SaveTickOverlay";

interface WeeklyFlexReserveSheetProps {
  visible: boolean;
  onClose: () => void;
  onUpgradePress?: () => void;
}

const DAILY_RESERVE_OPTIONS = [50, 100, 150] as const;

export function WeeklyFlexReserveSheet({
  visible,
  onClose,
  onUpgradePress,
}: WeeklyFlexReserveSheetProps) {
  const { colors } = useTheme();
  const { profile, refreshProfile } = useAuth();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();

  const hasFlexAccess = hasFeature("flex_stack_builder");
  const isCoachLocked = Boolean(
    isActiveTrainerLinked && !profile?.self_managed_macros
  );
  const canEditByGovernance = !isCoachLocked || Boolean(profile?.allow_flex_reserve);

  const [enabled, setEnabled] = useState<boolean>(
    Boolean(profile?.flex_reserve_enabled)
  );
  const [dailyKcal, setDailyKcal] = useState<number>(
    profile?.flex_reserve_daily_kcal && [50, 100, 150].includes(profile.flex_reserve_daily_kcal)
      ? profile.flex_reserve_daily_kcal
      : 100
  );
  const [flexDay, setFlexDay] = useState<"sat" | "sun">(
    profile?.flex_reserve_day === "sun" ? "sun" : "sat"
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const weekendTotal = enabled ? dailyKcal * 5 : 0;

  const handleSave = async () => {
    if (!profile?.id || saving || !hasFlexAccess || !canEditByGovernance) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          flex_reserve_enabled: enabled,
          flex_reserve_daily_kcal: enabled ? dailyKcal : 0,
          flex_reserve_day: flexDay,
          updated_at: new Date().toISOString(),
        })
        .eq("id", profile.id);

      if (error) throw error;
      await refreshProfile();
      triggerSaveTick();
      onClose();
    } catch {
      setErrorMsg("Could not save Weekly Flex Reserve right now. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
              WEEKLY FLEX RESERVE
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              Bank Weekday Calories
            </AppText>
          </View>
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.75}
            accessibilityLabel="Close Weekly Flex Reserve"
            style={[
              styles.closeBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <X size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        <AppText style={[styles.desc, { color: colors.textSecondary }]}>
          Bank 50, 100, or 150 kcal per day from Monday to Friday (taken from carbs
          and fats only — your daily protein floor stays protected) to unlock a
          larger weekend Stack budget.
        </AppText>

        {!hasFlexAccess ? (
          <View
            style={[
              styles.noticeCard,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <AppText style={[styles.noticeTitle, { color: colors.text }]}>
              {isActiveTrainerLinked
                ? "Managed by Your Coach"
                : "Unlock Weekly Flex Reserve with Pro"}
            </AppText>
            <AppText style={[styles.noticeBody, { color: colors.textSecondary }]}>
              {isActiveTrainerLinked
                ? "Weekly Flex Reserve is part of the Smart Kitchen coaching suite. Contact your coach in Coach Hub if you would like this enabled."
                : "Upgrade to Pro to bank Monday–Friday calories for weekend Stacks while keeping your 7-day average exact."}
            </AppText>
            {!isActiveTrainerLinked && onUpgradePress ? (
              <TouchableOpacity
                onPress={onUpgradePress}
                activeOpacity={0.85}
                style={[styles.primaryBtn, { backgroundColor: colors.primary, marginTop: 6 }]}
              >
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  View Pro Plans
                </AppText>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : !canEditByGovernance ? (
          <View
            style={[
              styles.noticeCard,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <AppText style={[styles.noticeTitle, { color: colors.text }]}>
              Coach-Managed Targets
            </AppText>
            <AppText style={[styles.noticeBody, { color: colors.textSecondary }]}>
              Your coach currently manages your daily macro targets. Ask your coach to
              enable Weekly Flex Reserve in your coaching portal if you want to bank
              weekday calories.
            </AppText>
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            <View
              style={[
                styles.toggleRow,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <View style={{ flex: 1 }}>
                <AppText style={[styles.toggleTitle, { color: colors.text }]}>
                  Enable Weekly Flex Reserve
                </AppText>
                <AppText style={[styles.toggleSub, { color: colors.textSecondary }]}>
                  {enabled
                    ? `+${weekendTotal} kcal reserved for ${flexDay === "sat" ? "Saturday" : "Sunday"}`
                    : "Standard daily targets Mon–Sun"}
                </AppText>
              </View>
              <Switch
                value={enabled}
                onValueChange={setEnabled}
                trackColor={{ false: colors.borderSubtle, true: colors.primary }}
                thumbColor={colors.onPrimary}
              />
            </View>

            {enabled ? (
              <>
                <View style={styles.section}>
                  <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                    MON–FRI DAILY BANK
                  </AppText>
                  <View style={styles.pillRow}>
                    {DAILY_RESERVE_OPTIONS.map((kcal) => {
                      const active = dailyKcal === kcal;
                      return (
                        <TouchableOpacity
                          key={kcal}
                          onPress={() => setDailyKcal(kcal)}
                          activeOpacity={0.8}
                          style={[
                            styles.optionPill,
                            {
                              backgroundColor: active
                                ? colors.primary
                                : colors.surfaceSubtle,
                              borderColor: active
                                ? colors.primary
                                : colors.borderSubtle,
                            },
                          ]}
                        >
                          <AppText
                            style={[
                              styles.optionText,
                              { color: active ? colors.onPrimary : colors.text },
                            ]}
                          >
                            {kcal} kcal/day
                          </AppText>
                          <AppText
                            style={[
                              styles.optionSub,
                              {
                                color: active
                                  ? colors.onPrimary
                                  : colors.textSecondary,
                              },
                            ]}
                          >
                            +{kcal * 5} kcal
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>

                <View style={styles.section}>
                  <AppText style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                    WEEKEND STACK DAY
                  </AppText>
                  <View style={styles.pillRow}>
                    {(
                      [
                        { id: "sat", label: "Saturday" },
                        { id: "sun", label: "Sunday" },
                      ] as const
                    ).map((d) => {
                      const active = flexDay === d.id;
                      return (
                        <TouchableOpacity
                          key={d.id}
                          onPress={() => setFlexDay(d.id)}
                          activeOpacity={0.8}
                          style={[
                            styles.optionPill,
                            {
                              backgroundColor: active
                                ? colors.primary
                                : colors.surfaceSubtle,
                              borderColor: active
                                ? colors.primary
                                : colors.borderSubtle,
                            },
                          ]}
                        >
                          <AppText
                            style={[
                              styles.optionText,
                              { color: active ? colors.onPrimary : colors.text },
                            ]}
                          >
                            {d.label}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              </>
            ) : null}

            {errorMsg ? (
              <AppText style={[styles.errorText, { color: colors.destructive }]}>
                {errorMsg}
              </AppText>
            ) : null}

            <TouchableOpacity
              onPress={handleSave}
              disabled={saving}
              activeOpacity={0.85}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                  Save Flex Reserve
                </AppText>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  desc: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 13,
    lineHeight: 19,
  },
  noticeCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  noticeTitle: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  noticeBody: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  toggleTitle: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  toggleSub: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 11,
    letterSpacing: 0.6,
  },
  pillRow: {
    flexDirection: "row",
    gap: 8,
  },
  optionPill: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
    gap: 2,
  },
  optionText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
  optionSub: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  errorText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12,
  },
  primaryBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
  },
});
