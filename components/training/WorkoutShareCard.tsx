import React from "react";
import { StyleSheet, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import type { WorkoutSessionType } from "../../types/training";
import { AppText } from "../ui/AppText";
import { MacroStackLogo } from "../ui/MacroStackLogo";
import type { ShareCardTheme } from "../review/MonthlyStatementShareCard";

export interface WorkoutShareCardProps {
  title: string;
  sessionDateLabel: string;
  sessionType: WorkoutSessionType | string;
  durationMinutes: number;
  workingSetsCount: number;
  totalVolumeKg: number;
  pbCount: number;
  completedExercisesCount?: number;
  totalExercisesCount?: number;
  estimatedKcal?: number | null;
  rpe?: number | null;
  cardTheme?: ShareCardTheme;
}

const PALETTES = {
  dark: {
    bg: "#09090B",
    surface: "#141418",
    border: "#27272A",
    ink: "#FAFAFA",
    muted: "#A1A1AA",
    note: "#71717A",
    emerald: "#10B981",
    emeraldSoft: "rgba(16, 185, 129, 0.12)",
    emeraldBorder: "rgba(16, 185, 129, 0.35)",
  },
  light: {
    bg: "#FFFFFF",
    surface: "#F8FAFC",
    border: "#E2E8F0",
    ink: "#09090B",
    muted: "#475569",
    note: "#64748B",
    emerald: "#059669",
    emeraldSoft: "rgba(5, 150, 105, 0.08)",
    emeraldBorder: "rgba(5, 150, 105, 0.28)",
  },
} as const;

export function WorkoutShareCard({
  title,
  sessionDateLabel,
  sessionType,
  durationMinutes,
  workingSetsCount,
  totalVolumeKg,
  pbCount,
  completedExercisesCount,
  totalExercisesCount,
  estimatedKcal,
  rpe,
  cardTheme = "dark",
}: WorkoutShareCardProps) {
  const p = PALETTES[cardTheme];
  const isClass = sessionType === "class_conditioning" || sessionType === "cardio";
  const typeLabel =
    sessionType === "class_conditioning"
      ? "CLASS / CONDITIONING"
      : sessionType === "cardio"
      ? "CARDIO SESSION"
      : "TRAINING SESSION";

  return (
    <View style={[styles.card, { backgroundColor: p.bg, borderColor: p.border }]} collapsable={false}>
      <View style={styles.topRow}>
        <MacroStackLogo variant="wordmark" size="sm" tone={cardTheme === "light" ? "dark" : "light"} />
        <AppText style={[styles.dateText, { color: p.muted }]}>{sessionDateLabel}</AppText>
      </View>

      <View style={[styles.hero, { backgroundColor: p.emeraldSoft, borderColor: p.emeraldBorder }]}>
        <AppText style={[styles.eyebrow, { color: p.emerald }]}>{typeLabel}</AppText>
        <AppText numberOfLines={2} style={[styles.title, { color: p.ink }]}>{title}</AppText>
      </View>

      <View style={styles.grid}>
        <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
          <AppText style={[styles.label, { color: p.muted }]}>DURATION</AppText>
          <AppText style={[styles.val, { color: p.ink }]}>{durationMinutes} min</AppText>
        </View>
        {isClass ? (
          <>
            <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
              <AppText style={[styles.label, { color: p.muted }]}>EFFORT (RPE)</AppText>
              <AppText style={[styles.val, { color: p.ink }]}>{rpe ? `${rpe.toFixed(1)} / 10` : "Logged"}</AppText>
            </View>
            {estimatedKcal && estimatedKcal > 0 ? (
              <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
                <AppText style={[styles.label, { color: p.muted }]}>EST. OUTPUT</AppText>
                <AppText style={[styles.val, { color: p.ink }]}>{estimatedKcal.toLocaleString("en-GB")} kcal</AppText>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
              <AppText style={[styles.label, { color: p.muted }]}>WORKING SETS</AppText>
              <AppText style={[styles.val, { color: p.ink }]}>{workingSetsCount}</AppText>
            </View>
            <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
              <AppText style={[styles.label, { color: p.muted }]}>TOTAL VOLUME</AppText>
              <AppText style={[styles.val, { color: p.ink }]}>{Math.round(totalVolumeKg).toLocaleString("en-GB")} kg</AppText>
            </View>
            {pbCount >= 1 ? (
              <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
                <AppText style={[styles.label, { color: p.muted }]}>PERSONAL BESTS</AppText>
                <AppText style={[styles.val, { color: p.emerald }]}>{pbCount}</AppText>
              </View>
            ) : (
              <View style={[styles.box, { backgroundColor: p.surface, borderColor: p.border }]}>
                <AppText style={[styles.label, { color: p.muted }]}>EXERCISES</AppText>
                <AppText style={[styles.val, { color: p.ink }]}>
                  {totalExercisesCount && totalExercisesCount > 0
                    ? `${completedExercisesCount ?? 0} / ${totalExercisesCount}`
                    : String(completedExercisesCount ?? 0)}
                </AppText>
              </View>
            )}
          </>
        )}
      </View>

      <View style={[styles.footer, { borderTopColor: p.border }]}>
        <AppText style={[styles.note, { color: p.note }]}>Session summary</AppText>
        <AppText style={[styles.domain, { color: p.emerald }]}>macrostack.co.uk</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 14 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  dateText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
  hero: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20, letterSpacing: -0.3 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  box: { flexBasis: "47%", flexGrow: 1, borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
  label: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  val: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, fontVariant: ["tabular-nums"] },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: 8, borderTopWidth: 1 },
  note: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  domain: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12.5, letterSpacing: 0.2 },
});
