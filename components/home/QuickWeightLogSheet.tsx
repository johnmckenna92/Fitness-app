import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import {
  getLocalDateString,
  parseLocalDateString,
  recordWeightLog,
} from "../../services/dailyLogsService";
import { suppressTodayWeighInReminder } from "../../services/pushNotificationService";
import { useAppStore } from "../../store/useAppStore";
import {
  kgToLbs,
  kgToStoneLbs,
  lbsToKg,
  stoneLbsToKg,
  WeightUnit,
} from "../../utils/conversions";
import { BottomSheetModal } from "../BottomSheetModal";
import { triggerSaveTick } from "../ui/SaveTickOverlay";

export const QUICK_WEIGHT_UNIT_KEY = "@quick_weight_unit_pref";

interface QuickWeightLogSheetProps {
  visible: boolean;
  onClose: () => void;
  selectedDate?: string;
  initialWeightKg?: number;
  onUnitChanged?: (unit: WeightUnit) => void;
  onSaved?: () => Promise<void> | void;
}

export function QuickWeightLogSheet({
  visible,
  onClose,
  selectedDate,
  initialWeightKg,
  onUnitChanged,
  onSaved,
}: QuickWeightLogSheetProps) {
  const { profile, session, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [valueInput, setValueInput] = useState("");
  const [stoneInput, setStoneInput] = useState("");
  const [stoneLbsInput, setStoneLbsInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const baselineKg =
    initialWeightKg && initialWeightKg > 0
      ? initialWeightKg
      : Number(profile?.weight) || 0;

  useEffect(() => {
    AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY)
      .then((saved) => {
        if (saved === "kg" || saved === "lbs" || saved === "st") {
          setUnit(saved);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!visible) return;
    if (baselineKg <= 0) {
      setValueInput("");
      setStoneInput("");
      setStoneLbsInput("");
      return;
    }
    if (unit === "kg") {
      setValueInput(baselineKg.toFixed(1));
    } else if (unit === "lbs") {
      setValueInput(kgToLbs(baselineKg).toFixed(1));
    } else {
      const { stone, pounds } = kgToStoneLbs(baselineKg);
      setStoneInput(String(stone));
      setStoneLbsInput(String(pounds));
    }
  }, [visible, baselineKg, unit]);

  const handleSelectUnit = (nextUnit: WeightUnit) => {
    let currentKg = baselineKg;
    if (unit === "kg") {
      const p = parseFloat(valueInput.replace(",", "."));
      if (Number.isFinite(p) && p > 0) currentKg = p;
    } else if (unit === "lbs") {
      const p = parseFloat(valueInput.replace(",", "."));
      if (Number.isFinite(p) && p > 0) currentKg = lbsToKg(p);
    } else {
      const st = parseInt(stoneInput, 10) || 0;
      const lb = parseFloat(stoneLbsInput.replace(",", ".")) || 0;
      if (st > 0 || lb > 0) currentKg = stoneLbsToKg(st, lb);
    }

    setUnit(nextUnit);
    void AsyncStorage.setItem(QUICK_WEIGHT_UNIT_KEY, nextUnit).catch(() => {});
    onUnitChanged?.(nextUnit);

    if (currentKg > 0) {
      if (nextUnit === "kg") setValueInput(currentKg.toFixed(1));
      else if (nextUnit === "lbs") setValueInput(kgToLbs(currentKg).toFixed(1));
      else {
        const { stone, pounds } = kgToStoneLbs(currentKg);
        setStoneInput(String(stone));
        setStoneLbsInput(String(pounds));
      }
    }
  };

  const ctaTextColor = colors.onPrimary;
  const todayStr = getLocalDateString();
  const targetDate = selectedDate || todayStr;
  const isToday = targetDate === todayStr;

  const handleSaveWeight = async () => {
    Keyboard.dismiss();
    setInlineError(null);
    const userId = session?.user?.id;
    if (!userId) return;

    let weightKg = 0;
    if (unit === "st") {
      const st = parseInt(stoneInput, 10) || 0;
      const lb = parseFloat(stoneLbsInput.replace(",", ".")) || 0;
      if (st <= 0 && lb <= 0) {
        setInlineError("Please enter a valid weight in st and lbs.");
        return;
      }
      weightKg = stoneLbsToKg(st, lb);
    } else {
      const parsed = parseFloat(valueInput.replace(",", "."));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setInlineError(`Please enter a valid weight in ${unit}.`);
        return;
      }
      weightKg = unit === "lbs" ? lbsToKg(parsed) : parsed;
    }

    const loggedAtIso = isToday
      ? new Date().toISOString()
      : parseLocalDateString(targetDate).toISOString();

    try {
      setIsSaving(true);
      const res = await recordWeightLog(userId, weightKg, loggedAtIso, {
        updateProfileBaseline: isToday,
      });
      if (isToday) {
        await suppressTodayWeighInReminder();
      }
      if (res.queued) {
        useAppStore.getState().applyOptimisticWeightLog(userId, targetDate, weightKg, loggedAtIso);
      } else {
        await useAppStore.getState().loadWeightLogsForDate(userId, targetDate, true);
        if (isToday) {
          await refreshProfile();
        }
      }
      if (onSaved) {
        await onSaved();
      }
      onClose();
      triggerSaveTick();
    } catch (err: any) {
      setInlineError(err?.message || "Could not update weight. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <BottomSheetModal visible={visible} onClose={onClose}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        bounces={false}
        showsVerticalScrollIndicator={false}
        style={[
          styles.sheet,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
        contentContainerStyle={{
          padding: 24,
          paddingBottom: insets.bottom + 16,
          gap: 14,
        }}
      >
        <View style={styles.titleRow}>
          <Text style={[styles.sheetTitle, { color: colors.text }]}>
            {isToday ? "Log Body Weight" : `Weight · ${targetDate}`}
          </Text>
          <View style={[styles.unitPills, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            {(["kg", "lbs", "st"] as WeightUnit[]).map((u) => {
              const active = unit === u;
              return (
                <TouchableOpacity
                  key={u}
                  onPress={() => handleSelectUnit(u)}
                  activeOpacity={0.75}
                  style={[styles.unitPill, active && { backgroundColor: colors.primary }]}
                >
                  <Text style={[styles.unitPillText, { color: active ? ctaTextColor : colors.textSecondary }]}>
                    {u}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <Text style={[styles.sheetSub, { color: colors.textSecondary }]}>
          {isToday
            ? "Updates your profile baseline and records your progress entry."
            : `Records a historical weight entry for ${targetDate}.`}
        </Text>
        {unit === "st" ? (
          <View style={styles.inputRow}>
            <TextInput
              style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
              value={stoneInput}
              onChangeText={(t) => {
                if (inlineError) setInlineError(null);
                setStoneInput(t);
              }}
              keyboardType="numeric"
              placeholder="11"
              placeholderTextColor={colors.textMuted}
              maxLength={3}
              autoFocus
            />
            <Text style={[styles.inputUnit, { color: colors.textSecondary }]}>st</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
              value={stoneLbsInput}
              onChangeText={(t) => {
                if (inlineError) setInlineError(null);
                setStoneLbsInput(t);
              }}
              keyboardType="decimal-pad"
              placeholder="11"
              placeholderTextColor={colors.textMuted}
              maxLength={4}
            />
            <Text style={[styles.inputUnit, { color: colors.textSecondary }]}>lbs</Text>
          </View>
        ) : (
          <View style={styles.inputRow}>
            <TextInput
              style={[styles.input, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder, color: colors.text }]}
              value={valueInput}
              onChangeText={(text) => {
                if (inlineError) setInlineError(null);
                setValueInput(text);
              }}
              keyboardType="decimal-pad"
              placeholder={unit === "lbs" ? "165.0" : "75.0"}
              placeholderTextColor={colors.textMuted}
              maxLength={5}
              autoFocus
            />
            <Text style={[styles.inputUnit, { color: colors.textSecondary }]}>{unit}</Text>
          </View>
        )}
        {inlineError ? (
          <View
            style={[
              styles.inlineErrorBox,
              { backgroundColor: colors.destructiveBg, borderColor: colors.destructive },
            ]}
          >
            <Ionicons name="alert-circle" size={16} color={colors.destructive} />
            <Text style={[styles.inlineErrorText, { color: colors.destructive }]}>
              {inlineError}
            </Text>
          </View>
        ) : null}
        <TouchableOpacity
          onPress={handleSaveWeight}
          disabled={isSaving}
          activeOpacity={0.85}
          style={[styles.saveBtn, { backgroundColor: colors.primary }]}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color={ctaTextColor} />
          ) : (
            <Text style={[styles.saveBtnText, { color: ctaTextColor }]}>
              Save Weight
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </BottomSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 0,
  },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  sheetTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 20, flexShrink: 1 },
  unitPills: { flexDirection: "row", borderRadius: 10, borderWidth: 1, padding: 2, gap: 2 },
  unitPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  unitPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12 },
  sheetSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 19 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 },
  input: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 20,
    fontVariant: ["tabular-nums"],
  },
  inputUnit: { fontFamily: FONT_FAMILY.bold, fontSize: 16 },
  inlineErrorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  inlineErrorText: {
    flex: 1,
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 12.5,
    lineHeight: 17,
  },
  saveBtn: { height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", marginTop: 6 },
  saveBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
});
