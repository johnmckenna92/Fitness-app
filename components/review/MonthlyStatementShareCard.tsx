import React from "react";
import { StyleSheet, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { MonthlyReview } from "../../types/database";
import { AppText } from "../ui/AppText";
import { MacroStackLogo } from "../ui/MacroStackLogo";

export type ShareCardTheme = "light" | "dark";

export interface MonthlyStatementShareCardProps {
  review: MonthlyReview;
  monthLabel: string;
  includeSummary?: boolean;
  cardTheme?: ShareCardTheme;
  artworkSlot?: React.ReactNode;
}

const CARD_PALETTES = {
  dark: {
    bg: "#09090B",
    surface: "#141418",
    border: "#27272A",
    ink: "#FAFAFA",
    inkSub: "#F4F4F5",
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
    inkSub: "#1E293B",
    muted: "#475569",
    note: "#64748B",
    emerald: "#059669",
    emeraldSoft: "rgba(5, 150, 105, 0.08)",
    emeraldBorder: "rgba(5, 150, 105, 0.28)",
  },
} as const;

// Isolated Light / Obsidian statement card shell; reusable via artworkSlot.
// Strictly excludes body weight, waist measurements, progress photos, resting HR, and sleep (SECURITY_RULES.md s13).
export function MonthlyStatementShareCard({
  review,
  monthLabel,
  includeSummary = false,
  cardTheme = "dark",
  artworkSlot,
}: MonthlyStatementShareCardProps) {
  const p = CARD_PALETTES[cardTheme];
  const trainingTotal = review.training_summary?.total_sessions ?? 0;
  const summaryText =
    review.month_takeaway?.went_well?.trim() ||
    `Logged ${review.on_track_days} On-Track Days (${review.consistency_pct}% consistency) and hit protein on ${review.protein_hit_days} days.`;

  return (
    <View
      style={[styles.card, { backgroundColor: p.bg, borderColor: p.border }]}
      collapsable={false}
    >
      <View style={styles.topRow}>
        <MacroStackLogo
          variant="wordmark"
          size="sm"
          tone={cardTheme === "light" ? "dark" : "light"}
        />
        <AppText style={[styles.monthText, { color: p.muted }]}>{monthLabel}</AppText>
      </View>

      {artworkSlot ? <View style={styles.artworkWrap}>{artworkSlot}</View> : null}

      <View
        style={[
          styles.heroBanner,
          { backgroundColor: p.emeraldSoft, borderColor: p.emeraldBorder },
        ]}
      >
        <AppText style={[styles.heroEyebrow, { color: p.emerald }]}>
          MONTHLY STATEMENT
        </AppText>
        <View style={styles.heroMetricRow}>
          <AppText style={[styles.heroPct, { color: p.emerald }]}>
            {review.consistency_pct}%
          </AppText>
          <AppText style={[styles.heroSub, { color: p.inkSub }]}>Consistency</AppText>
        </View>
      </View>

      <View style={styles.statsGrid}>
        <View style={[styles.statBox, { backgroundColor: p.surface, borderColor: p.border }]}>
          <AppText style={[styles.statLabel, { color: p.muted }]}>ON-TRACK DAYS</AppText>
          <AppText style={[styles.statValue, { color: p.ink }]}>
            {review.on_track_days}/{review.days_logged}
          </AppText>
        </View>
        <View style={[styles.statBox, { backgroundColor: p.surface, borderColor: p.border }]}>
          <AppText style={[styles.statLabel, { color: p.muted }]}>PROTEIN DAYS HIT</AppText>
          <AppText style={[styles.statValue, { color: p.ink }]}>{review.protein_hit_days}</AppText>
        </View>
        <View style={[styles.statBox, { backgroundColor: p.surface, borderColor: p.border }]}>
          <AppText style={[styles.statLabel, { color: p.muted }]}>LONGEST STREAK</AppText>
          <AppText style={[styles.statValue, { color: p.ink }]}>{review.longest_streak_days}d</AppText>
        </View>
        <View style={[styles.statBox, { backgroundColor: p.surface, borderColor: p.border }]}>
          <AppText style={[styles.statLabel, { color: p.muted }]}>
            {trainingTotal > 0 ? "WORKOUTS" : "AVG DAILY KCAL"}
          </AppText>
          <AppText style={[styles.statValue, { color: p.ink }]}>
            {trainingTotal > 0
              ? `${trainingTotal}`
              : review.avg_calories.toLocaleString("en-GB")}
          </AppText>
        </View>
      </View>

      {includeSummary ? (
        <View
          style={[
            styles.summaryBox,
            { backgroundColor: p.emeraldSoft, borderColor: p.emeraldBorder },
          ]}
        >
          <AppText style={[styles.summaryText, { color: p.inkSub }]}>
            {summaryText}
          </AppText>
        </View>
      ) : null}

      <View style={[styles.footerRow, { borderTopColor: p.border }]}>
        <AppText style={[styles.footerNote, { color: p.note }]}>Stats-only statement</AppText>
        <AppText style={[styles.footerDomain, { color: p.emerald }]}>macrostack.co.uk</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 14,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  monthText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
  artworkWrap: {
    width: "100%",
  },
  heroBanner: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  heroEyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  heroMetricRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
  },
  heroPct: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 30,
    fontVariant: ["tabular-nums"],
  },
  heroSub: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 14,
  },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  statBox: {
    flexBasis: "47%",
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  statLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.5,
  },
  statValue: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
    fontVariant: ["tabular-nums"],
  },
  summaryBox: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  summaryText: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
    lineHeight: 17,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    borderTopWidth: 1,
  },
  footerNote: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 11,
  },
  footerDomain: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 12.5,
    letterSpacing: 0.2,
  },
});
