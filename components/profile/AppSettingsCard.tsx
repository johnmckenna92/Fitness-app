import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme, ThemeMode } from "../../ctx/ThemeContext";

export function AppSettingsCard() {
  const { theme, setTheme, colors, isDark } = useTheme();

  const themeSegments: { id: ThemeMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { id: "light", label: "Light", icon: "sunny-outline" },
    { id: "dark", label: "Dark", icon: "moon-outline" },
    { id: "system", label: "Auto", icon: "phone-portrait-outline" },
  ];

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.header}>
        <View style={styles.titleGroup}>
          <View style={[styles.iconCircle, { backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(74, 222, 128, 0.12)" }]}>
            <Ionicons name="settings-outline" size={18} color={colors.primary} />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>App Settings</Text>
        </View>
      </View>

      <Text style={[styles.label, { color: colors.textSecondary }]}>INTERFACE THEME</Text>
      <View style={[styles.segmentedControl, { backgroundColor: isDark ? colors.background : "#f1f5f9", borderColor: colors.borderSubtle }]}>
        {themeSegments.map((item) => {
          const isSelected = theme === item.id;
          return (
            <TouchableOpacity
              key={item.id}
              style={[
                styles.segmentBtn,
                isSelected && [styles.segmentBtnActive, { backgroundColor: colors.card }],
              ]}
              onPress={() => setTheme(item.id)}
              activeOpacity={0.8}
            >
              <Ionicons
                name={item.icon}
                size={15}
                color={isSelected ? colors.primary : colors.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.segmentText,
                  {
                    color: isSelected ? colors.primary : colors.textSecondary,
                    fontWeight: isSelected ? "700" : "500",
                  },
                ]}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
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
  segmentedControl: { flexDirection: "row", borderRadius: 14, borderWidth: 1, padding: 4, marginBottom: 6 },
  segmentBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", minHeight: 44, paddingVertical: 11, borderRadius: 10 },
  segmentBtnActive: { shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 2 },
  segmentText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
});

