import React from "react";
import { ScrollView, StyleSheet, Switch, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { FONT_FAMILY } from "../../constants/Typography";
import { TextScaleMode, ThemeMode, useTheme } from "../../ctx/ThemeContext";
import { triggerHaptic } from "../../utils/haptics";

const THEME_OPTIONS: { id: ThemeMode; label: string; desc: string }[] = [
  { id: "light", label: "Light", desc: "Clean clinical daylight palette" },
  { id: "dark", label: "Obsidian Dark", desc: "Low-glare dark mode with Clinical Emerald accents" },
  { id: "high_contrast", label: "High Contrast", desc: "WCAG AAA contrast on pure black with crisp borders" },
  { id: "system", label: "System Default", desc: "Follow your device appearance setting" },
];

const TEXT_SCALE_OPTIONS: { id: TextScaleMode; label: string; sample: string }[] = [
  { id: "standard", label: "Standard", sample: "100%" },
  { id: "large", label: "Large", sample: "115%" },
  { id: "extra_large", label: "Extra Large", sample: "130%" },
];

export default function DisplayAccessibilityScreen() {
  const insets = useSafeAreaInsets();
  const {
    theme,
    setTheme,
    textScale,
    setTextScale,
    hapticsEnabled,
    setHapticsEnabled,
    colors,
    isDark,
    scaledFont,
  } = useTheme();

  const handleSelectTheme = (mode: ThemeMode) => {
    void setTheme(mode);
    triggerSaveTick();
  };

  const handleSelectScale = (scale: TextScaleMode) => {
    void setTextScale(scale);
    triggerSaveTick();
  };

  const handleToggleHaptics = (nextValue: boolean) => {
    void setHapticsEnabled(nextValue).then(() => {
      if (nextValue) {
        triggerHaptic("selection");
      }
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Display & Accessibility"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>APPEARANCE THEME</AppText>
          {THEME_OPTIONS.map((opt) => {
            const active = theme === opt.id;
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => handleSelectTheme(opt.id)}
                activeOpacity={0.8}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: active ? colors.primary : colors.borderSubtle,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <AppText style={[styles.optionTitle, { color: colors.text }]}>
                    {opt.label}
                  </AppText>
                  <AppText style={[styles.optionDesc, { color: colors.textSecondary }]}>
                    {opt.desc}
                  </AppText>
                </View>
                {active && <Ionicons name="checkmark-circle" size={20} color={colors.primaryText} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>TEXT SIZE</AppText>
          <View style={styles.scaleRow}>
            {TEXT_SCALE_OPTIONS.map((opt) => {
              const active = textScale === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  onPress={() => handleSelectScale(opt.id)}
                  activeOpacity={0.8}
                  style={[
                    styles.scaleChip,
                    {
                      backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                      borderColor: active ? colors.primary : colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText style={[styles.scaleLabel, { color: active ? colors.primaryText : colors.text }]}>
                    {opt.label}
                  </AppText>
                  <AppText style={[styles.scalePct, { color: colors.textMuted }]}>{opt.sample}</AppText>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={[styles.previewBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <AppText style={[styles.previewTitle, { color: colors.text, fontSize: scaledFont(15) }]}>
              Live Typography Preview
            </AppText>
            <AppText style={[styles.previewBody, { color: colors.textSecondary, fontSize: scaledFont(13) }]}>
              Daily targets, meal breakdowns, and coaching notes adjust immediately across the entire app to your selected contrast and text scale.
            </AppText>
          </View>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>INTERACTION</AppText>
          <View
            style={[
              styles.switchRow,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
            ]}
          >
            <View style={{ flex: 1 }}>
              <AppText style={[styles.optionTitle, { color: colors.text }]}>
                Haptic Feedback
              </AppText>
              <AppText style={[styles.optionDesc, { color: colors.textSecondary }]}>
                Gentle tactile responses on tab taps, logging, and confirmations
              </AppText>
            </View>
            <Switch
              value={hapticsEnabled}
              onValueChange={handleToggleHaptics}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={hapticsEnabled ? colors.onPrimary : isDark ? colors.text : colors.surface}
              accessibilityLabel="Toggle haptic feedback"
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 20, gap: 16, paddingBottom: 44 },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  optionRow: { flexDirection: "row", alignItems: "center", padding: 14, borderRadius: 14, borderWidth: 1.5, gap: 10 },
  optionTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  optionDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  scaleRow: { flexDirection: "row", gap: 8 },
  scaleChip: { flex: 1, paddingVertical: 12, paddingHorizontal: 8, borderRadius: 14, borderWidth: 1.5, alignItems: "center", gap: 2 },
  scaleLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  scalePct: { fontFamily: FONT_FAMILY.medium, fontSize: 11 },
  previewBox: { padding: 14, borderRadius: 14, borderWidth: 1, gap: 4 },
  previewTitle: { fontFamily: FONT_FAMILY.bold },
  previewBody: { fontFamily: FONT_FAMILY.regular, lineHeight: 20 },
  switchRow: { flexDirection: "row", alignItems: "center", padding: 14, borderRadius: 14, borderWidth: 1, gap: 12 },
});

