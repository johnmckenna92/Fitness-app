import React from "react";
import { StyleSheet, View } from "react-native";
import {
  ResolvedStackLayer,
  STACK_ARCHETYPES,
  StackArchetypeId,
  sumStackMacros,
} from "../../constants/stackCatalogue";
import { FONT_FAMILY } from "../../constants/Typography";
import { ShareCardTheme } from "../review/MonthlyStatementShareCard";
import { AppText } from "../ui/AppText";
import { MacroStackLogo } from "../ui/MacroStackLogo";

export interface StackShareCardProps {
  title: string;
  archetype: StackArchetypeId;
  layers: ResolvedStackLayer[];
  cardTheme?: ShareCardTheme;
  artworkSlot?: React.ReactNode;
}

const STACK_CARD_PALETTES = {
  dark: {
    bg: "#09090B",
    surface: "#141418",
    border: "#27272A",
    ink: "#FAFAFA",
    inkRow: "#E4E4E7",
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
    inkRow: "#1E293B",
    muted: "#475569",
    note: "#64748B",
    emerald: "#059669",
    emeraldSoft: "rgba(5, 150, 105, 0.08)",
    emeraldBorder: "rgba(5, 150, 105, 0.28)",
  },
} as const;

/**
 * Matte Light / Obsidian shareable Stack card following the MonthlyStatementShareCard visual contract.
 */
export function StackShareCard({
  title,
  archetype,
  layers,
  cardTheme = "dark",
  artworkSlot,
}: StackShareCardProps) {
  const totals = sumStackMacros(layers);
  const archLabel =
    STACK_ARCHETYPES.find((a) => a.id === archetype)?.label || "Custom Stack";
  const p = STACK_CARD_PALETTES[cardTheme];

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
        <AppText style={[styles.archText, { color: p.muted }]}>{archLabel}</AppText>
      </View>

      {artworkSlot ? <View style={styles.artworkWrap}>{artworkSlot}</View> : null}

      <View
        style={[
          styles.heroBanner,
          { backgroundColor: p.emeraldSoft, borderColor: p.emeraldBorder },
        ]}
      >
        <AppText style={[styles.heroEyebrow, { color: p.emerald }]}>
          CUSTOM FLEX STACK
        </AppText>
        <AppText style={[styles.heroTitle, { color: p.ink }]} numberOfLines={2}>
          {title}
        </AppText>
        <View style={styles.heroMacroRow}>
          <AppText style={[styles.heroKcal, { color: p.emerald }]}>
            {totals.calories.toLocaleString("en-GB")} kcal
          </AppText>
          <AppText style={[styles.heroMacros, { color: p.inkRow }]}>
            {totals.protein}g P · {totals.carbs}g C · {totals.fats}g F
          </AppText>
        </View>
      </View>

      <View
        style={[
          styles.layersList,
          { backgroundColor: p.surface, borderColor: p.border },
        ]}
      >
        {layers.map((layer) => (
          <View key={`${layer.slot}-${layer.ingredient.id}`} style={styles.layerRow}>
            <AppText style={[styles.layerName, { color: p.inkRow }]} numberOfLines={1}>
              {layer.ingredient.name}
            </AppText>
            <AppText style={[styles.layerGrams, { color: p.emerald }]}>
              {layer.grams}g
            </AppText>
          </View>
        ))}
      </View>

      <View style={[styles.footerRow, { borderTopColor: p.border }]}>
        <AppText style={[styles.footerNote, { color: p.note }]}>
          Macro-fitted flex meal
        </AppText>
        <AppText style={[styles.footerDomain, { color: p.emerald }]}>
          macrostack.co.uk
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  archText: {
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
    gap: 4,
  },
  heroEyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  heroTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 18,
  },
  heroMacroRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginTop: 2,
    gap: 8,
  },
  heroKcal: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 20,
    fontVariant: ["tabular-nums"],
  },
  heroMacros: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  layersList: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  layerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  layerName: {
    flex: 1,
    fontFamily: FONT_FAMILY.medium,
    fontSize: 12,
  },
  layerGrams: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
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
