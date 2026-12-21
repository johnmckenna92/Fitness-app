import React from "react";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../../ctx/ThemeContext";

export function TrainingSkeleton() {
  const { colors } = useTheme();
  return (
    <View style={styles.wrap}>
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View style={[styles.pill, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={[styles.titleBar, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={[styles.subBar, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={styles.rowGap}>
          {[0, 1, 2].map((i) => (
            <View
              key={i}
              style={[styles.exRow, { backgroundColor: colors.surfaceSubtle }]}
            />
          ))}
        </View>
        <View style={[styles.btnBar, { backgroundColor: colors.surfaceSubtle }]} />
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.cardBorder },
        ]}
      >
        <View style={[styles.sectionBar, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={[styles.exRow, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={[styles.exRow, { backgroundColor: colors.surfaceSubtle }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10 },
  pill: { width: 120, height: 18, borderRadius: 6 },
  titleBar: { width: "68%", height: 22, borderRadius: 8 },
  subBar: { width: "90%", height: 14, borderRadius: 6 },
  rowGap: { gap: 8, marginTop: 4 },
  exRow: { height: 54, borderRadius: 12 },
  btnBar: { height: 46, borderRadius: 12, marginTop: 4 },
  sectionBar: { width: 140, height: 16, borderRadius: 6 },
});
