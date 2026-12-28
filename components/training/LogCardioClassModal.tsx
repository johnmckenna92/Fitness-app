import { Ionicons } from "@expo/vector-icons";
import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheetModal } from "../BottomSheetModal";
import { AppText } from "../ui/AppText";
import {
  CONDITIONING_PRESETS,
  type ConditioningPreset,
} from "../../constants/conditioningPresets";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { queueCompletedWorkoutSession } from "../../services/localWorkoutStore";
import {
  generateClientMutationId,
  getUkTodayIsoDate,
} from "../../services/offlineStore";

const DURATION_CHIPS = [15, 30, 45, 60, 90] as const;

const EFFORT_CHIPS = [
  { label: "Easy", rpe: 5.0 },
  { label: "Moderate", rpe: 7.0 },
  { label: "Hard", rpe: 8.5 },
  { label: "Max", rpe: 10.0 },
] as const;

interface LogCardioClassModalProps {
  visible: boolean;
  userId: string;
  trainerId: string | null;
  onClose: () => void;
  onSaved: () => void;
}

export function LogCardioClassModal({
  visible,
  userId,
  trainerId,
  onClose,
  onSaved,
}: LogCardioClassModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  const [step, setStep] = useState<1 | 2>(1);
  const [isCustomMode, setIsCustomMode] = useState(false);
  const [title, setTitle] = useState("");
  const [sessionType, setSessionType] = useState<"cardio" | "class_conditioning">(
    "cardio"
  );
  const [durationInput, setDurationInput] = useState("45");
  const [selectedRpe, setSelectedRpe] = useState<number | null>(null);
  const [kcalInput, setKcalInput] = useState("");
  const [notesInput, setNotesInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setStep(1);
    setIsCustomMode(false);
    setTitle("");
    setSessionType("cardio");
    setDurationInput("45");
    setSelectedRpe(null);
    setKcalInput("");
    setNotesInput("");
    setValidationError(null);
    setSaving(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const cardioPresets = CONDITIONING_PRESETS.filter((p) => p.group === "cardio");
  const classPresets = CONDITIONING_PRESETS.filter((p) => p.group === "classes");

  const handleSelectPreset = (preset: ConditioningPreset) => {
    setIsCustomMode(false);
    setTitle(preset.title);
    setSessionType(preset.sessionType);
    setDurationInput(String(preset.defaultMinutes));
    setValidationError(null);
    setStep(2);
  };

  const handleSelectCustom = () => {
    setIsCustomMode(true);
    setTitle("");
    setSessionType("cardio");
    setDurationInput("45");
    setValidationError(null);
    setStep(2);
  };

  const handleSave = async () => {
    if (!userId || saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setValidationError("Enter an activity name.");
      return;
    }

    const parsedMins = Number(durationInput.trim());
    if (!Number.isFinite(parsedMins) || parsedMins < 1 || parsedMins > 1440) {
      setValidationError("Duration must be between 1 and 1440 minutes.");
      return;
    }
    const safeMins = Math.round(parsedMins);

    let safeKcal: number | null = null;
    if (kcalInput.trim()) {
      const parsedKcal = Number(kcalInput.trim());
      if (!Number.isFinite(parsedKcal) || parsedKcal < 0 || parsedKcal > 5000) {
        setValidationError("Estimated kcal must be between 0 and 5000.");
        return;
      }
      safeKcal = Math.round(parsedKcal);
    }

    setValidationError(null);
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const startedIso = new Date(Date.now() - safeMins * 60_000).toISOString();
      await queueCompletedWorkoutSession({
        userId,
        session: {
          client_offline_id: generateClientMutationId(),
          programme_id: null,
          programme_day_id: null,
          trainer_id: trainerId,
          title: trimmedTitle.slice(0, 80),
          session_type: sessionType,
          status: "completed",
          started_at: startedIso,
          completed_at: nowIso,
          session_date: getUkTodayIsoDate(),
          duration_seconds: safeMins * 60,
          estimated_kcal: safeKcal,
          rpe: selectedRpe,
          notes: notesInput.trim() ? notesInput.trim().slice(0, 500) : null,
        },
        sets: [],
      });
      resetForm();
      onClose();
      onSaved();
    } catch {
      setValidationError("Could not log session. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <BottomSheetModal visible={visible} onClose={handleClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flexShrink: 1 }}
      >
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
            },
          ]}
        >
          <View style={styles.sheetHeader}>
            {step === 2 ? (
              <TouchableOpacity
                onPress={() => {
                  setStep(1);
                  setValidationError(null);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={[
                  styles.iconBtn,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
                accessibilityLabel="Back to activity picker"
              >
                <Ionicons name="arrow-back" size={18} color={colors.text} />
              </TouchableOpacity>
            ) : null}
            <View style={{ flex: 1 }}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                {step === 1 ? "STEP 1 OF 2 · PICK ACTIVITY" : "STEP 2 OF 2 · QUICK CONFIRM"}
              </AppText>
              <AppText numberOfLines={1} style={[styles.title, { color: colors.text }]}>
                {step === 1 ? "Cardio & Classes" : isCustomMode ? "Custom Session" : title}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={handleClose}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Close"
            >
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ gap: 16, paddingBottom: 8 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {step === 1 ? (
              <>
                <View style={{ gap: 8 }}>
                  <AppText style={[styles.groupLabel, { color: colors.textMuted }]}>CARDIO</AppText>
                  <View style={styles.tileGrid}>
                    {cardioPresets.map((preset) => (
                      <TouchableOpacity
                        key={preset.id}
                        activeOpacity={0.8}
                        onPress={() => handleSelectPreset(preset)}
                        style={[
                          styles.presetTile,
                          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                        ]}
                      >
                        <AppText numberOfLines={1} style={[styles.presetTitle, { color: colors.text }]}>
                          {preset.title}
                        </AppText>
                        <AppText style={[styles.presetMeta, { color: colors.textMuted, fontVariant: ["tabular-nums"] }]}>
                          {preset.defaultMinutes} min
                        </AppText>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={{ gap: 8 }}>
                  <AppText style={[styles.groupLabel, { color: colors.textMuted }]}>
                    CLASSES &amp; CONDITIONING
                  </AppText>
                  <View style={styles.tileGrid}>
                    {classPresets.map((preset) => (
                      <TouchableOpacity
                        key={preset.id}
                        activeOpacity={0.8}
                        onPress={() => handleSelectPreset(preset)}
                        style={[
                          styles.presetTile,
                          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                        ]}
                      >
                        <AppText numberOfLines={1} style={[styles.presetTitle, { color: colors.text }]}>
                          {preset.title}
                        </AppText>
                        <AppText style={[styles.presetMeta, { color: colors.textMuted, fontVariant: ["tabular-nums"] }]}>
                          {preset.defaultMinutes} min
                        </AppText>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <TouchableOpacity
                  activeOpacity={0.82}
                  onPress={handleSelectCustom}
                  style={[
                    styles.customTile,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                  ]}
                >
                  <Ionicons name="add-circle-outline" size={18} color={colors.primaryText} />
                  <AppText style={[styles.customTileText, { color: colors.primaryText }]}>
                    Custom Activity
                  </AppText>
                </TouchableOpacity>
              </>
            ) : (
              <View style={{ gap: 14 }}>
                {isCustomMode ? (
                  <View style={{ gap: 10 }}>
                    <View>
                      <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>ACTIVITY NAME</AppText>
                      <TextInput
                        value={title}
                        onChangeText={(val) => {
                          setTitle(val);
                          if (validationError) setValidationError(null);
                        }}
                        maxLength={80}
                        placeholder="e.g. Trail Run, Studio Kettlebells"
                        placeholderTextColor={colors.textMuted}
                        style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
                      />
                    </View>
                    <View>
                      <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>SESSION TYPE</AppText>
                      <View style={{ flexDirection: "row", gap: 8 }}>
                        {([{ key: "cardio", label: "Cardio" }, { key: "class_conditioning", label: "Class" }] as const).map((opt) => {
                          const active = sessionType === opt.key;
                          return (
                            <TouchableOpacity
                              key={opt.key}
                              activeOpacity={0.8}
                              onPress={() => setSessionType(opt.key)}
                              style={[styles.chip, { flex: 1, alignItems: "center", backgroundColor: active ? colors.primary : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
                            >
                              <AppText style={[styles.chipText, { color: active ? colors.onPrimary : colors.text }]}>{opt.label}</AppText>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  </View>
                ) : null}

                <View style={{ gap: 8 }}>
                  <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>DURATION (MINUTES)</AppText>
                  <View style={styles.chipsRow}>
                    {DURATION_CHIPS.map((mins) => {
                      const active = durationInput.trim() === String(mins);
                      return (
                        <TouchableOpacity
                          key={mins}
                          activeOpacity={0.8}
                          onPress={() => {
                            setDurationInput(String(mins));
                            if (validationError) setValidationError(null);
                          }}
                          style={[styles.chip, { backgroundColor: active ? colors.primary : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
                        >
                          <AppText style={[styles.chipText, { color: active ? colors.onPrimary : colors.text, fontVariant: ["tabular-nums"] }]}>
                            {mins}m
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                    <TextInput
                      value={durationInput}
                      onChangeText={(val) => {
                        setDurationInput(val.replace(/[^0-9]/g, ""));
                        if (validationError) setValidationError(null);
                      }}
                      keyboardType="number-pad"
                      maxLength={4}
                      placeholder="Min"
                      placeholderTextColor={colors.textMuted}
                      style={[styles.durationInput, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text, fontVariant: ["tabular-nums"] }]}
                    />
                  </View>
                </View>

                <View style={{ gap: 8 }}>
                  <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>INTENSITY / RPE (OPTIONAL)</AppText>
                  <View style={styles.chipsRow}>
                    {EFFORT_CHIPS.map((opt) => {
                      const active = selectedRpe === opt.rpe;
                      return (
                        <TouchableOpacity
                          key={opt.label}
                          activeOpacity={0.8}
                          onPress={() => setSelectedRpe((prev) => (prev === opt.rpe ? null : opt.rpe))}
                          style={[styles.chip, { backgroundColor: active ? colors.primary : colors.surfaceSubtle, borderColor: active ? colors.primary : colors.borderSubtle }]}
                        >
                          <AppText style={[styles.chipText, { color: active ? colors.onPrimary : colors.text, fontVariant: ["tabular-nums"] }]}>
                            {opt.label} · {opt.rpe}
                          </AppText>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
                <View style={{ flexDirection: "row", gap: 10 }}>
                  <View style={{ width: 120 }}>
                    <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>EST. KCAL (OPT)</AppText>
                    <TextInput
                      value={kcalInput}
                      onChangeText={(val) => {
                        setKcalInput(val.replace(/[^0-9]/g, ""));
                        if (validationError) setValidationError(null);
                      }}
                      keyboardType="number-pad"
                      maxLength={4}
                      placeholder="—"
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text, fontVariant: ["tabular-nums"] }]}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText style={[styles.fieldLabel, { color: colors.textMuted }]}>NOTES (OPT)</AppText>
                    <TextInput
                      value={notesInput}
                      onChangeText={setNotesInput}
                      maxLength={500}
                      placeholder="Optional notes..."
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, color: colors.text }]}
                    />
                  </View>
                </View>

                {validationError ? (
                  <View style={[styles.errorBanner, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}>
                    <AppText style={{ color: colors.destructive, fontSize: 12.5 }}>{validationError}</AppText>
                  </View>
                ) : null}

                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={saving}
                  onPress={() => void handleSave()}
                  style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: saving ? 0.6 : 1 }]}
                >
                  <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                    {saving ? "Logging..." : "Log Session"}
                  </AppText>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </BottomSheetModal>
  );
}


const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 20,
    flexShrink: 1,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 14,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 17,
    marginTop: 2,
  },
  groupLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  tileGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  presetTile: {
    width: "48.5%",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  presetTitle: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 13,
  },
  presetMeta: {
    fontSize: 11.5,
  },
  customTile: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
  },
  customTileText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 13.5,
  },
  fieldLabel: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  chipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
  },
  chip: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12.5,
  },
  durationInput: {
    width: 68,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    textAlign: "center",
    includeFontPadding: false,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    textAlignVertical: "center",
    includeFontPadding: false,
  },
  errorBanner: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  primaryBtn: {
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 2,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 14,
  },
});