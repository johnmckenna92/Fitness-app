import React from "react";
import { StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { AppText } from "./ui/AppText";
import { FONT_FAMILY } from "../constants/Typography";
import {
  cmToFeetInches,
  feetInchesToCm,
  HeightInputState,
  HeightUnit,
  kgToLbs,
  kgToStoneLbs,
  lbsToKg,
  stoneLbsToKg,
  WeightInputState,
  WeightUnit,
} from '../utils/conversions';
import { useTheme } from '../ctx/ThemeContext';

export interface HybridMetricInputProps {
  heightState: HeightInputState;
  setHeightState: React.Dispatch<React.SetStateAction<HeightInputState>>;
  weightState: WeightInputState;
  setWeightState: React.Dispatch<React.SetStateAction<WeightInputState>>;
  heightError?: string | null;
  weightError?: string | null;
}

export function HybridMetricInput({
  heightState,
  setHeightState,
  weightState,
  setWeightState,
  heightError,
  weightError,
}: HybridMetricInputProps) {
  const { colors } = useTheme();
  const handleHeightUnitToggle = (newUnit: HeightUnit) => {
    if (newUnit === heightState.unit) return;
    if (newUnit === 'cm') {
      const ft = parseInt(heightState.feet, 10) || 0;
      const inch = parseFloat(heightState.inches) || 0;
      const cmVal = (ft > 0 || inch > 0) ? feetInchesToCm(ft, inch) : 0;
      setHeightState((prev) => ({
        ...prev,
        unit: 'cm',
        cm: cmVal > 0 ? cmVal.toString() : prev.cm,
      }));
    } else {
      const cmVal = parseFloat(heightState.cm) || 0;
      if (cmVal > 0) {
        const { feet, inches } = cmToFeetInches(cmVal);
        setHeightState((prev) => ({
          ...prev,
          unit: 'ft',
          feet: feet > 0 ? feet.toString() : '',
          inches: inches >= 0 ? inches.toString() : '',
        }));
      } else {
        setHeightState((prev) => ({ ...prev, unit: 'ft' }));
      }
    }
  };

  const handleWeightUnitToggle = (newUnit: WeightUnit) => {
    if (newUnit === weightState.unit) return;

    let currentKg = 0;
    if (weightState.unit === 'st') {
      const st = parseInt(weightState.stone || '0', 10) || 0;
      const lbs = parseFloat(weightState.pounds || '0') || 0;
      if (st > 0 || lbs > 0) {
        currentKg = stoneLbsToKg(st, lbs);
      }
    } else {
      const val = parseFloat(weightState.value);
      if (!isNaN(val) && val > 0) {
        currentKg = weightState.unit === 'kg' ? val : lbsToKg(val);
      }
    }

    if (currentKg <= 0) {
      setWeightState((prev) => ({ ...prev, unit: newUnit }));
      return;
    }

    if (newUnit === 'st') {
      const { stone, pounds } = kgToStoneLbs(currentKg);
      setWeightState({
        unit: 'st',
        value: '',
        stone: stone > 0 ? stone.toString() : '',
        pounds: pounds >= 0 ? pounds.toString() : '',
      });
    } else if (newUnit === 'kg') {
      setWeightState({
        unit: 'kg',
        value: (Math.round(currentKg * 10) / 10).toString(),
        stone: '',
        pounds: '',
      });
    } else {
      const lbsVal = kgToLbs(currentKg);
      setWeightState({
        unit: 'lbs',
        value: (Math.round(lbsVal * 10) / 10).toString(),
        stone: '',
        pounds: '',
      });
    }
  };

  const heightInputStyle = [
    styles.input,
    {
      backgroundColor: colors.inputBg,
      borderColor: heightError ? colors.destructive : colors.inputBorder,
      color: colors.text,
    },
  ];

  const weightInputStyle = [
    styles.input,
    {
      backgroundColor: colors.inputBg,
      borderColor: weightError ? colors.destructive : colors.inputBorder,
      color: colors.text,
    },
  ];

  return (
    <View style={styles.container}>
      {/* Height Section */}
      <View
        style={[
          styles.sectionCard,
          {
            backgroundColor: colors.card,
            borderColor: heightError ? colors.destructive : colors.cardBorder,
          },
        ]}
      >
        <View style={styles.sectionHeader}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Height *</AppText>
          <View style={[styles.toggleContainer, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.toggleBtn, heightState.unit === "ft" && { backgroundColor: colors.primary }]}
              onPress={() => handleHeightUnitToggle("ft")}
            >
              <AppText style={[styles.toggleBtnText, { color: heightState.unit === "ft" ? colors.onPrimary : colors.textSecondary }]}>
                ft / in
              </AppText>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.toggleBtn, heightState.unit === "cm" && { backgroundColor: colors.primary }]}
              onPress={() => handleHeightUnitToggle("cm")}
            >
              <AppText style={[styles.toggleBtnText, { color: heightState.unit === "cm" ? colors.onPrimary : colors.textSecondary }]}>
                cm
              </AppText>
            </TouchableOpacity>
          </View>
        </View>

        {heightState.unit === "ft" ? (
          <View style={styles.rowInputs}>
            <View style={styles.splitInputContainer}>
              <TextInput
                style={heightInputStyle}
                value={heightState.feet}
                onChangeText={(text) => setHeightState((p) => ({ ...p, feet: text.replace(/[^0-9]/g, "") }))}
                placeholder="5"
                placeholderTextColor={colors.textMuted}
                keyboardType="numeric"
                maxLength={2}
              />
              <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>ft</AppText>
            </View>
            <View style={styles.splitInputContainer}>
              <TextInput
                style={heightInputStyle}
                value={heightState.inches}
                onChangeText={(text) => setHeightState((p) => ({ ...p, inches: text.replace(/[^0-9.]/g, "") }))}
                placeholder="10"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                maxLength={4}
              />
              <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>in</AppText>
            </View>
          </View>
        ) : (
          <View style={styles.singleInputContainer}>
            <TextInput
              style={heightInputStyle}
              value={heightState.cm}
              onChangeText={(text) => setHeightState((p) => ({ ...p, cm: text.replace(/[^0-9.]/g, "") }))}
              placeholder="178"
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
              maxLength={5}
            />
            <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>cm</AppText>
          </View>
        )}
        {heightError ? (
          <AppText style={[styles.fieldErrorText, { color: colors.destructive }]}>
            {heightError}
          </AppText>
        ) : null}
      </View>

      {/* Weight Section */}
      <View
        style={[
          styles.sectionCard,
          {
            backgroundColor: colors.card,
            borderColor: weightError ? colors.destructive : colors.cardBorder,
          },
        ]}
      >
        <View style={styles.sectionHeader}>
          <AppText style={[styles.sectionTitle, { color: colors.text }]}>Weight *</AppText>
          <View style={[styles.toggleContainer, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.toggleBtn, weightState.unit === "st" && { backgroundColor: colors.primary }]}
              onPress={() => handleWeightUnitToggle("st")}
            >
              <AppText style={[styles.toggleBtnText, { color: weightState.unit === "st" ? colors.onPrimary : colors.textSecondary }]}>
                st / lbs
              </AppText>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.toggleBtn, weightState.unit === "kg" && { backgroundColor: colors.primary }]}
              onPress={() => handleWeightUnitToggle("kg")}
            >
              <AppText style={[styles.toggleBtnText, { color: weightState.unit === "kg" ? colors.onPrimary : colors.textSecondary }]}>
                kg
              </AppText>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.toggleBtn, weightState.unit === "lbs" && { backgroundColor: colors.primary }]}
              onPress={() => handleWeightUnitToggle("lbs")}
            >
              <AppText style={[styles.toggleBtnText, { color: weightState.unit === "lbs" ? colors.onPrimary : colors.textSecondary }]}>
                lbs
              </AppText>
            </TouchableOpacity>
          </View>
        </View>

        {weightState.unit === "st" ? (
          <View style={styles.rowInputs}>
            <View style={styles.splitInputContainer}>
              <TextInput
                style={weightInputStyle}
                value={weightState.stone || ""}
                onChangeText={(text) => setWeightState((p) => ({ ...p, stone: text.replace(/[^0-9]/g, "") }))}
                placeholder="11"
                placeholderTextColor={colors.textMuted}
                keyboardType="numeric"
                maxLength={3}
              />
              <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>st</AppText>
            </View>
            <View style={styles.splitInputContainer}>
              <TextInput
                style={weightInputStyle}
                value={weightState.pounds || ""}
                onChangeText={(text) => setWeightState((p) => ({ ...p, pounds: text.replace(/[^0-9.]/g, "") }))}
                placeholder="4"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                maxLength={4}
              />
              <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>lbs</AppText>
            </View>
          </View>
        ) : (
          <View style={styles.singleInputContainer}>
            <TextInput
              style={weightInputStyle}
              value={weightState.value}
              onChangeText={(text) => setWeightState((p) => ({ ...p, value: text.replace(/[^0-9.]/g, "") }))}
              placeholder={weightState.unit === "kg" ? "70.0" : "155.0"}
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
              maxLength={6}
            />
            <AppText style={[styles.unitSuffix, { color: colors.textMuted }]}>{weightState.unit}</AppText>
          </View>
        )}
        {weightError ? (
          <AppText style={[styles.fieldErrorText, { color: colors.destructive }]}>
            {weightError}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 16, width: "100%" },
  sectionCard: { borderWidth: 1, borderRadius: 16, padding: 16 },
  sectionHeader: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 14 },
  sectionTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 16 },
  toggleContainer: { flexDirection: "row", borderRadius: 8, padding: 3, borderWidth: 1 },
  toggleBtn: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6, minHeight: 32, justifyContent: "center" },
  toggleBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  rowInputs: { flexDirection: "row", gap: 12 },
  splitInputContainer: { flex: 1, position: "relative", justifyContent: "center" },
  singleInputContainer: { position: "relative", justifyContent: "center" },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 18,
    fontVariant: ["tabular-nums"],
  },
  unitSuffix: { position: "absolute", right: 14, fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  fieldErrorText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, lineHeight: 16, marginTop: 8 },
});
