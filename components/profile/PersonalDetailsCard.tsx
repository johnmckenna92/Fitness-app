import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { buildAvatarCacheKey } from "../../lib/storage";
import {
  cmToFeetInches,
  feetInchesToCm,
  HeightUnit,
  kgToLbs,
  kgToStoneLbs,
  lbsToKg,
  stoneLbsToKg,
  WeightUnit,
} from "../../utils/conversions";

interface PersonalDetailsCardProps {
  userId?: string | null;
  rawAvatarPath?: string | null;
  avatarUrl: string | null;
  subscriptionTier: "Athlete" | "Pro" | "Free";
  isActiveTrainerLinked?: boolean;
  isUpdatingAvatar: boolean;
  onEditAvatar: () => void;
  fullName: string;
  onFullNameChange: (val: string) => void;
  email: string;
  age: string;
  onAgeChange: (val: string) => void;
  ageError?: string | null;
  sex: string;
  onSexChange: (val: string) => void;
  height: string;
  onHeightChange: (val: string) => void;
  weight: string;
  onWeightChange: (val: string) => void;
  activityLevel: string;
  onOpenActivitySelector: () => void;
}

export function PersonalDetailsCard({
  userId,
  rawAvatarPath,
  avatarUrl,
  subscriptionTier,
  isActiveTrainerLinked = false,
  isUpdatingAvatar,
  onEditAvatar,
  fullName,
  onFullNameChange,
  email,
  age,
  onAgeChange,
  ageError,
  sex,
  onSexChange,
  height,
  onHeightChange,
  weight,
  onWeightChange,
  activityLevel,
  onOpenActivitySelector,
}: PersonalDetailsCardProps) {
  const { colors } = useTheme();
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("kg");
  const [heightUnit, setHeightUnit] = useState<HeightUnit>("cm");
  const [weightDisplay, setWeightDisplay] = useState("");
  const [stoneVal, setStoneVal] = useState("");
  const [stoneLbsVal, setStoneLbsVal] = useState("");
  const [heightDisplay, setHeightDisplay] = useState("");
  const [feetVal, setFeetVal] = useState("");
  const [inchesVal, setInchesVal] = useState("");

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    const kg = parseFloat(weight);
    if (!Number.isFinite(kg) || kg <= 0) {
      setWeightDisplay("");
      setStoneVal("");
      setStoneLbsVal("");
      return;
    }
    if (weightUnit === "kg") {
      setWeightDisplay(String(Math.round(kg * 10) / 10));
    } else if (weightUnit === "lbs") {
      setWeightDisplay(String(kgToLbs(kg)));
    } else {
      const { stone, pounds } = kgToStoneLbs(kg);
      setStoneVal(String(stone));
      setStoneLbsVal(String(pounds));
    }
  }, [weight, weightUnit]);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    const cm = parseFloat(height);
    if (!Number.isFinite(cm) || cm <= 0) {
      setHeightDisplay("");
      setFeetVal("");
      setInchesVal("");
      return;
    }
    if (heightUnit === "cm") {
      setHeightDisplay(String(Math.round(cm * 10) / 10));
    } else {
      const { feet, inches } = cmToFeetInches(cm);
      setFeetVal(String(feet));
      setInchesVal(String(inches));
    }
  }, [height, heightUnit]);

  const handleWeightTextChange = (text: string) => {
    setWeightDisplay(text);
    const parsed = parseFloat(text.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onWeightChange("");
      return;
    }
    const kg = weightUnit === "kg" ? parsed : lbsToKg(parsed);
    onWeightChange(String(Math.round(kg * 10) / 10));
  };

  const handleStoneChange = (nextStone: string, nextLbs: string) => {
    setStoneVal(nextStone);
    setStoneLbsVal(nextLbs);
    const st = parseInt(nextStone, 10) || 0;
    const lb = parseFloat(nextLbs.replace(",", ".")) || 0;
    if (st <= 0 && lb <= 0) {
      onWeightChange("");
      return;
    }
    onWeightChange(String(stoneLbsToKg(st, lb)));
  };

  const handleHeightTextChange = (text: string) => {
    setHeightDisplay(text);
    const parsed = parseFloat(text.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      onHeightChange("");
      return;
    }
    onHeightChange(String(Math.round(parsed * 10) / 10));
  };

  const handleFeetInchesChange = (nextFt: string, nextIn: string) => {
    setFeetVal(nextFt);
    setInchesVal(nextIn);
    const ft = parseInt(nextFt, 10) || 0;
    const inch = parseFloat(nextIn.replace(",", ".")) || 0;
    if (ft <= 0 && inch <= 0) {
      onHeightChange("");
      return;
    }
    onHeightChange(String(feetInchesToCm(ft, inch)));
  };

  const formatActivity = (lvl?: string | null) => {
    if (!lvl) return "Sedentary";
    const map: Record<string, string> = {
      sedentary: "Sedentary",
      light: "Light",
      active: "Moderate",
      athlete: "Very Active",
      extra_active: "Extra Active",
    };
    return map[lvl.toLowerCase()] || lvl;
  };

  const isPaidTier = subscriptionTier === "Athlete" || subscriptionTier === "Pro";
  const tierLabel = subscriptionTier.toUpperCase();

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={[styles.headerRow, { justifyContent: "space-between" }]}>
        <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>PROFILE &amp; METRICS</AppText>

        {!isActiveTrainerLinked && (
          <View style={[styles.tierPill, { backgroundColor: isPaidTier ? colors.primaryMuted : colors.surfaceSubtle, borderColor: isPaidTier ? colors.primary : colors.borderSubtle }]}>
            <Ionicons name={isPaidTier ? "flash" : "shield-checkmark-outline"} size={11} color={isPaidTier ? colors.primaryText : colors.textSecondary} style={{ marginRight: 4 }} />
            <AppText style={[styles.tierPillText, { color: isPaidTier ? colors.primaryText : colors.textSecondary }]}>{tierLabel}</AppText>
          </View>
        )}
      </View>

      <View style={styles.identityRow}>
        <View style={styles.avatarWrapper}>
          {avatarUrl ? (
            <Image
              source={{
                uri: avatarUrl,
                cacheKey: buildAvatarCacheKey(userId, rawAvatarPath || avatarUrl),
              }}
              style={styles.avatarImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          ) : (
            <View style={[styles.avatarPlaceholder, { backgroundColor: colors.surfaceSubtle }]}>
              <Ionicons name="person" size={32} color={colors.textSecondary} />
            </View>
          )}
          <TouchableOpacity style={[styles.avatarBadge, { backgroundColor: colors.primary, borderColor: colors.card }]} onPress={onEditAvatar} disabled={isUpdatingAvatar} activeOpacity={0.8}>
            {isUpdatingAvatar ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name="camera" size={12} color={colors.onPrimary} />}
          </TouchableOpacity>
        </View>

        <View style={styles.identityDetails}>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>DISPLAY NAME</AppText>
          <TextInput
            style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]}
            value={fullName}
            onChangeText={onFullNameChange}
            placeholder="Your name"
            placeholderTextColor={colors.textMuted}
          />
          <AppText style={[styles.emailText, { color: colors.textMuted }]} numberOfLines={1}>{email}</AppText>
        </View>
      </View>
      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      {/* Body Weight with inline kg | lbs | st switcher */}
      <View style={styles.metricBlock}>
        <View style={styles.metricHeaderRow}>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>BODY WEIGHT</AppText>
          <View style={[styles.unitPills, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            {(["kg", "lbs", "st"] as WeightUnit[]).map((u) => {
              const active = weightUnit === u;
              return (
                <TouchableOpacity key={u} onPress={() => setWeightUnit(u)} activeOpacity={0.75} style={[styles.unitPill, active && { backgroundColor: colors.primary }]}>
                  <AppText style={[styles.unitPillText, { color: active ? colors.onPrimary : colors.textSecondary }]}>{u}</AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        {weightUnit === "st" ? (
          <View style={styles.rowInputs}>
            <View style={[styles.inputCol, styles.dualInputWrap]}>
              <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={stoneVal} onChangeText={(t) => handleStoneChange(t, stoneLbsVal)} keyboardType="numeric" placeholder="11" placeholderTextColor={colors.textMuted} />
              <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>st</AppText>
            </View>
            <View style={[styles.inputCol, styles.dualInputWrap]}>
              <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={stoneLbsVal} onChangeText={(t) => handleStoneChange(stoneVal, t)} keyboardType="decimal-pad" placeholder="11" placeholderTextColor={colors.textMuted} />
              <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>lbs</AppText>
            </View>
          </View>
        ) : (
          <View style={styles.dualInputWrap}>
            <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={weightDisplay} onChangeText={handleWeightTextChange} keyboardType="decimal-pad" placeholder={weightUnit === "lbs" ? "165" : "75"} placeholderTextColor={colors.textMuted} />
            <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>{weightUnit}</AppText>
          </View>
        )}
      </View>

      {/* Height with inline cm | ft switcher */}
      <View style={[styles.metricBlock, { marginTop: 12 }]}>
        <View style={styles.metricHeaderRow}>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary, marginBottom: 0 }]}>HEIGHT</AppText>
          <View style={[styles.unitPills, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            {(["cm", "ft"] as HeightUnit[]).map((u) => {
              const active = heightUnit === u;
              return (
                <TouchableOpacity key={u} onPress={() => setHeightUnit(u)} activeOpacity={0.75} style={[styles.unitPill, active && { backgroundColor: colors.primary }]}>
                  <AppText style={[styles.unitPillText, { color: active ? colors.onPrimary : colors.textSecondary }]}>{u}</AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        {heightUnit === "ft" ? (
          <View style={styles.rowInputs}>
            <View style={[styles.inputCol, styles.dualInputWrap]}>
              <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={feetVal} onChangeText={(t) => handleFeetInchesChange(t, inchesVal)} keyboardType="numeric" placeholder="5" placeholderTextColor={colors.textMuted} />
              <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>ft</AppText>
            </View>
            <View style={[styles.inputCol, styles.dualInputWrap]}>
              <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={inchesVal} onChangeText={(t) => handleFeetInchesChange(feetVal, t)} keyboardType="decimal-pad" placeholder="9" placeholderTextColor={colors.textMuted} />
              <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>in</AppText>
            </View>
          </View>
        ) : (
          <View style={styles.dualInputWrap}>
            <TextInput style={[styles.input, { flex: 1, backgroundColor: colors.surfaceSubtle, borderColor: colors.cardBorder, color: colors.text }]} value={heightDisplay} onChangeText={handleHeightTextChange} keyboardType="decimal-pad" placeholder="175" placeholderTextColor={colors.textMuted} />
            <AppText style={[styles.inlineUnitLabel, { color: colors.textMuted }]}>cm</AppText>
          </View>
        )}
      </View>

      <View style={[styles.rowInputs, { marginTop: 12 }]}>
        <View style={{ width: 104 }}>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>AGE</AppText>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: ageError ? colors.destructive : colors.cardBorder,
                color: colors.text,
              },
            ]}
            value={age}
            onChangeText={onAgeChange}
            keyboardType="numeric"
            placeholder="28"
            placeholderTextColor={colors.textMuted}
            maxLength={3}
          />
        </View>
        <View style={styles.inputCol}>
          <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>SEX / GENDER</AppText>
          <View style={[styles.genderRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            {(["male", "female", "other"] as const).map((opt) => {
              const isSelected = (sex || "").toLowerCase() === opt;
              const label = opt === "male" ? "Male" : opt === "female" ? "Female" : "Other";
              return (
                <TouchableOpacity
                  key={opt}
                  style={[
                    styles.genderBtn,
                    isSelected && [styles.genderBtnActive, { backgroundColor: colors.surface }],
                  ]}
                  onPress={() => onSexChange(opt)}
                  activeOpacity={0.7}
                >
                  <AppText
                    style={[
                      styles.genderBtnText,
                      {
                        color: isSelected ? colors.primary : colors.textSecondary,
                        fontWeight: isSelected ? "700" : "500",
                      },
                    ]}
                  >
                    {label}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
      {ageError ? (
        <AppText style={[styles.inlineError, { color: colors.destructive }]}>{ageError}</AppText>
      ) : null}

      <View style={styles.activitySection}>
        <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>ACTIVITY LEVEL</AppText>
        <TouchableOpacity
          style={[styles.activitySelectorBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
          onPress={onOpenActivitySelector}
          activeOpacity={0.7}
        >
          <View style={styles.activityInfo}>
            <Ionicons name="flash-outline" size={16} color={colors.primaryText} />
            <AppText style={[styles.activityValue, { color: colors.text }]}>{formatActivity(activityLevel)}</AppText>
          </View>
          <View style={styles.changeBadge}>
            <AppText style={[styles.changeText, { color: colors.primaryText }]}>Change</AppText>
            <Ionicons name="chevron-forward" size={14} color={colors.primaryText} />
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, borderWidth: 1, padding: 22, elevation: 3 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  titleGroup: { flexDirection: "row", alignItems: "center", gap: 12, flex: 1 },
  iconCircle: { width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, letterSpacing: -0.2, flexShrink: 1 },
  tierPill: { flexDirection: "row", alignItems: "center", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12, borderWidth: 1 },
  tierPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.5 },
  identityRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  avatarWrapper: { position: "relative" },
  avatarImage: { width: 72, height: 72, borderRadius: 36 },
  avatarPlaceholder: { width: 72, height: 72, borderRadius: 36, justifyContent: "center", alignItems: "center" },
  avatarBadge: { position: "absolute", bottom: -2, right: -2, width: 30, height: 30, borderRadius: 15, borderWidth: 2, justifyContent: "center", alignItems: "center" },
  identityDetails: { flex: 1 },
  inputLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.6, marginBottom: 6 },
  input: { height: 48, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontFamily: FONT_FAMILY.semibold, fontSize: 15 },
  emailText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, marginTop: 5 },
  divider: { height: 1, backgroundColor: "rgba(148, 163, 184, 0.15)", marginVertical: 16 },
  metricBlock: { gap: 8 },
  metricHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  unitPills: { flexDirection: "row", borderRadius: 10, borderWidth: 1, padding: 2, gap: 2 },
  unitPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  unitPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11 },
  dualInputWrap: { flexDirection: "row", alignItems: "center", gap: 8 },
  inlineUnitLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13, minWidth: 22 },
  rowInputs: { flexDirection: "row", gap: 12 },
  inputCol: { flex: 1 },
  activitySection: { marginTop: 14 },
  activitySelectorBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, borderWidth: 1.5 },
  activityInfo: { flexDirection: "row", alignItems: "center", gap: 8 },
  activityValue: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  changeBadge: { flexDirection: "row", alignItems: "center", gap: 2 },
  changeText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  genderRow: { flexDirection: "row", borderRadius: 14, borderWidth: 1, padding: 4, height: 48, alignItems: "center" },
  genderBtn: { flex: 1, height: "100%", justifyContent: "center", alignItems: "center", borderRadius: 10 },
  genderBtnActive: { shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2, elevation: 1 },
  genderBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  inlineError: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, marginTop: 6 },
});
