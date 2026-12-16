import React from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShieldCheck } from "lucide-react-native";
import { FONT_FAMILY } from "../constants/Typography";
import { useTheme } from "../ctx/ThemeContext";
import { openWearablePermissionsSettings } from "../utils/wearableSync";

const PERMISSION_ITEMS = [
  { name: "Steps", purpose: "Tracks daily step counts using Health Connect aggregation to prevent multi-device double counting." },
  { name: "Exercise Sessions", purpose: "Displays your recent workouts and training durations inside Movement & Recovery." },
  { name: "Active & Total Calories Burned", purpose: "Contextualises daily movement expenditure alongside your nutrition targets." },
  { name: "Heart Rate & Resting Heart Rate", purpose: "Summarises workout intensity and resting heart-rate recovery trends on-device." },
  { name: "Sleep Sessions", purpose: "Shows overnight sleep duration to help pace training and recovery." },
  { name: "Weight", purpose: "Helps keep your body weight progress aligned with your check-in schedule." },
];

export default function HealthPermissionsRationaleScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
          style={[styles.backBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
        >
          <Ionicons name="arrow-back" size={18} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Health Connect Privacy</Text>
        <View style={{ width: 38 }} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 16 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.heroCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
            <ShieldCheck size={24} color={colors.primaryText} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>How MacroStack Uses Health Connect</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            MacroStack follows a local-first architecture. Granular Health Connect records are stored strictly on your device and are never uploaded to our servers unless you explicitly enable optional summary sharing.
          </Text>
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[styles.sectionEyebrow, { color: colors.primaryText }]}>READ-ONLY RECORD TYPES</Text>
          {PERMISSION_ITEMS.map((item, idx) => (
            <View
              key={item.name}
              style={[
                styles.itemRow,
                idx < PERMISSION_ITEMS.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
              ]}
            >
              <Text style={[styles.itemTitle, { color: colors.text }]}>{item.name}</Text>
              <Text style={[styles.itemDesc, { color: colors.textSecondary }]}>{item.purpose}</Text>
            </View>
          ))}
        </View>

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[styles.sectionEyebrow, { color: colors.primaryText }]}>OPT-IN & LIMITED USE</Text>
          <Text style={[styles.itemDesc, { color: colors.textSecondary }]}>
            {"• Enhanced Context in Coach Chat is OFF by default and only includes a minimised 7-day summary transiently when enabled.\n• Coach Activity Summary Sharing is OFF by default and can be revoked or deleted at any time.\n• MacroStack never sells health data or uses it for advertising."}
          </Text>
        </View>

        <TouchableOpacity
          onPress={() => void openWearablePermissionsSettings()}
          activeOpacity={0.85}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          <Text style={[styles.primaryBtnText, { color: isDark ? colors.background : colors.onPrimary }]}>
            Manage Health Connect Permissions
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  scroll: { padding: 20, gap: 16 },
  heroCard: { borderRadius: 22, borderWidth: 1, padding: 20, alignItems: "center", gap: 10 },
  iconCircle: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 19, textAlign: "center" },
  subtitle: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19, textAlign: "center" },
  card: { borderRadius: 22, borderWidth: 1, padding: 18, gap: 10 },
  sectionEyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  itemRow: { paddingVertical: 10, gap: 4 },
  itemTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  itemDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  primaryBtn: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});
