import { Share2, X } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import { Share, StyleSheet, Switch, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { MonthlyReview } from "../../types/database";
import { kgToLbs, WeightUnit } from "../../utils/conversions";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";

interface MonthlyShareCardModalProps {
  visible: boolean;
  onClose: () => void;
  review: MonthlyReview;
  monthLabel: string;
  weightUnit: WeightUnit;
}

function formatWeightDeltaForShare(
  deltaKg: number | null | undefined,
  unit: WeightUnit
): string | null {
  if (deltaKg === null || deltaKg === undefined || !Number.isFinite(Number(deltaKg))) {
    return null;
  }
  const num = Number(deltaKg);
  if (unit === "lbs" || unit === "st") {
    const lbs = kgToLbs(Math.abs(num));
    const sign = num > 0 ? "+" : num < 0 ? "-" : "";
    return `${sign}${lbs.toFixed(1)} lbs`;
  }
  const sign = num > 0 ? "+" : "";
  return `${sign}${num.toFixed(1)} kg`;
}

export function MonthlyShareCardModal({
  visible,
  onClose,
  review,
  monthLabel,
  weightUnit,
}: MonthlyShareCardModalProps) {
  const { colors } = useTheme();
  const [includeWeightChange, setIncludeWeightChange] = useState(false);

  const weightDeltaText = useMemo(
    () => formatWeightDeltaForShare(review.weight_delta_kg, weightUnit),
    [review.weight_delta_kg, weightUnit]
  );

  const handleShare = async () => {
    const lines = [
      `MacroStack Monthly Statement — ${monthLabel}`,
      `On-Track Days: ${review.on_track_days} / ${review.days_logged} (${review.consistency_pct}% Consistency)`,
      `Protein Days Hit: ${review.protein_hit_days}`,
      `Longest Streak: ${review.longest_streak_days} days`,
    ];
    if (includeWeightChange && weightDeltaText) {
      lines.push(`Weight Change: ${weightDeltaText}`);
    }
    lines.push("Tracked with MacroStack");

    try {
      await Share.share({
        title: `MacroStack Review — ${monthLabel}`,
        message: lines.join("\n"),
      });
    } catch {
      // User cancelled share sheet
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
              STATS-ONLY STATEMENT
            </AppText>
            <AppText style={[styles.title, { color: colors.text }]}>
              Share Monthly Summary
            </AppText>
          </View>
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.75}
            accessibilityLabel="Close share card"
            style={[
              styles.closeBtn,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <X size={18} color={colors.text} />
          </TouchableOpacity>
        </View>

        <View
          style={[
            styles.previewCard,
            { backgroundColor: colors.card, borderColor: colors.primaryBorder },
          ]}
        >
          <View style={styles.previewTop}>
            <AppText style={[styles.brandMark, { color: colors.primaryText }]}>
              MACROSTACK
            </AppText>
            <AppText style={[styles.monthText, { color: colors.textSecondary }]}>
              {monthLabel}
            </AppText>
          </View>

          <View style={styles.statsGrid}>
            <View style={[styles.statBox, { backgroundColor: colors.surfaceSubtle }]}>
              <AppText style={[styles.statLabel, { color: colors.textMuted }]}>
                CONSISTENCY
              </AppText>
              <AppText style={[styles.statValue, { color: colors.primaryText }]}>
                {review.consistency_pct}%
              </AppText>
            </View>
            <View style={[styles.statBox, { backgroundColor: colors.surfaceSubtle }]}>
              <AppText style={[styles.statLabel, { color: colors.textMuted }]}>
                ON-TRACK DAYS
              </AppText>
              <AppText style={[styles.statValue, { color: colors.text }]}>
                {review.on_track_days}/{review.days_logged}
              </AppText>
            </View>
            <View style={[styles.statBox, { backgroundColor: colors.surfaceSubtle }]}>
              <AppText style={[styles.statLabel, { color: colors.textMuted }]}>
                PROTEIN DAYS HIT
              </AppText>
              <AppText style={[styles.statValue, { color: colors.text }]}>
                {review.protein_hit_days}
              </AppText>
            </View>
            <View style={[styles.statBox, { backgroundColor: colors.surfaceSubtle }]}>
              <AppText style={[styles.statLabel, { color: colors.textMuted }]}>
                LONGEST STREAK
              </AppText>
              <AppText style={[styles.statValue, { color: colors.text }]}>
                {review.longest_streak_days}d
              </AppText>
            </View>
          </View>
          {includeWeightChange && weightDeltaText ? (
            <View
              style={[
                styles.weightPill,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
              ]}
            >
              <AppText style={[styles.weightPillLabel, { color: colors.textSecondary }]}>
                Weight Change
              </AppText>
              <AppText style={[styles.weightPillValue, { color: colors.primaryText }]}>
                {weightDeltaText}
              </AppText>
            </View>
          ) : null}
        </View>

        {weightDeltaText ? (
          <View
            style={[
              styles.toggleRow,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <View style={{ flex: 1 }}>
              <AppText style={[styles.toggleTitle, { color: colors.text }]}>
                Include weight change
              </AppText>
              <AppText style={[styles.toggleSub, { color: colors.textMuted }]}>
                Photos are always excluded from shared cards.
              </AppText>
            </View>
            <Switch
              value={includeWeightChange}
              onValueChange={setIncludeWeightChange}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.onPrimary}
            />
          </View>
        ) : (
          <AppText style={[styles.privacyNote, { color: colors.textMuted }]}>
            Stats-only statement. Progress photos are never included.
          </AppText>
        )}

        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => void handleShare()}
          style={[styles.shareBtn, { backgroundColor: colors.primary }]}
        >
          <Share2 size={17} color={colors.onPrimary} />
          <AppText style={[styles.shareBtnText, { color: colors.onPrimary }]}>
            Share Statement
          </AppText>
        </TouchableOpacity>
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, marginTop: 2 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  previewCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  previewTop: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  brandMark: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, letterSpacing: 1 },
  monthText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  statBox: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: 12,
    padding: 12,
    gap: 3,
  },
  statLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  statValue: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
    fontVariant: ["tabular-nums"],
  },
  weightPill: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  weightPillLabel: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  weightPillValue: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  toggleRow: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  toggleTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  toggleSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  privacyNote: { fontFamily: FONT_FAMILY.regular, fontSize: 12, textAlign: "center" },
  shareBtn: {
    minHeight: 48,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  shareBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
});