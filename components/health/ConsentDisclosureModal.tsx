import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { ShieldCheck, X } from "lucide-react-native";
import { BottomSheetModal } from "../BottomSheetModal";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";

export type HealthConsentMode = "enhanced_context" | "coach_share";

interface ConsentDisclosureModalProps {
  visible: boolean;
  mode: HealthConsentMode;
  coachName?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConsentDisclosureModal({
  visible,
  mode,
  coachName,
  onConfirm,
  onCancel,
}: ConsentDisclosureModalProps) {
  const { colors, isDark } = useTheme();

  const isEnhanced = mode === "enhanced_context";
  const resolvedCoachLabel = coachName?.trim() || "Your Coach";
  const title = isEnhanced
    ? "Enable Enhanced Context in MacroStack Coach?"
    : `Share Daily Activity Summaries with ${resolvedCoachLabel}?`;

  const points = isEnhanced
    ? [
        "Only a minimised 7-day summary (step average, workout duration/heart-rate summary, active calories, resting heart-rate trend, and sleep duration) is included with your chat request.",
        "Raw Health Connect records stay strictly on your device and are never stored on MacroStack servers.",
        "Guidance is strictly for general fitness and nutrition pacing, never medical diagnosis or clinical advice.",
        "You can switch this off at any time in Health Sync & Privacy or MacroStack Coach.",
      ]
    : [
        "Daily rollups (steps, active calories, workout count/minutes, average/max heart rate, resting heart rate, and sleep duration) are synced for your assigned coach.",
        "Granular time-series streams remain strictly on your device.",
        "You can revoke sharing and delete previously shared cloud summaries at any time in Health Sync & Privacy.",
      ];

  return (
    <BottomSheetModal visible={visible} onClose={onCancel}>
      <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
              <ShieldCheck size={18} color={colors.primaryText} />
            </View>
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
              PROMINENT DISCLOSURE · UK GDPR
            </Text>
          </View>
          <TouchableOpacity
            onPress={onCancel}
            style={[styles.closeBtn, { backgroundColor: colors.surfaceSubtle }]}
          >
            <X size={18} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>

        <View style={styles.list}>
          {points.map((pt, idx) => (
            <View key={idx} style={styles.row}>
              <View style={[styles.dot, { backgroundColor: colors.primary }]} />
              <Text style={[styles.body, { color: colors.textSecondary }]}>{pt}</Text>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <TouchableOpacity
            onPress={onCancel}
            activeOpacity={0.8}
            style={[styles.btn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, borderWidth: 1 }]}
          >
            <Text style={[styles.btnText, { color: colors.textSecondary }]}>
              {isEnhanced ? "Keep Off" : "Keep Private"}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onConfirm}
            activeOpacity={0.85}
            style={[styles.btn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.btnText, { color: isDark ? colors.background : colors.onPrimary }]}>
              {isEnhanced ? "Enable Opt-In" : `Share with ${resolvedCoachLabel.split(/\s+/)[0]}`}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, borderWidth: 1, padding: 20, paddingBottom: 32, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  iconCircle: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 19, lineHeight: 25 },
  list: { gap: 10 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  body: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: "row", gap: 10, marginTop: 6 },
  btn: { flex: 1, height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
