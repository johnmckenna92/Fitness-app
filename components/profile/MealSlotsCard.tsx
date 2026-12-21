import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Lock, Redo2, RotateCcw, Undo2 } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from "../../ctx/ThemeContext";
import {
  buildBalancedShares,
  DEFAULT_USER_MEAL_SLOTS,
  fetchUserMealSlots,
  saveMealSlotsBatch,
} from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { BaseMealCategory, UserMealSlot } from "../../types/database";
import { BottomSheetModal } from "../BottomSheetModal";
import { showAppAlert } from "../CustomAlert";
import { AppText as Text } from "../ui/AppText";
import { triggerSaveTick } from "../ui/SaveTickOverlay";

const BASE_CATEGORIES: BaseMealCategory[] = ["breakfast", "lunch", "dinner", "snack"];

const BASE_CATEGORY_LABELS: Record<BaseMealCategory, string> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snack: "Snacks",
};

interface QuickSlotPreset {
  key: string;
  label: string;
  name: string;
  baseCategory: BaseMealCategory;
  sharePct: string;
}

const QUICK_SLOT_PRESETS: QuickSlotPreset[] = [
  { key: "pre-workout", label: "Pre-Workout", name: "Pre-Workout", baseCategory: "snack", sharePct: "10" },
  { key: "post-workout", label: "Post-Workout", name: "Post-Workout", baseCategory: "lunch", sharePct: "15" },
  { key: "mid-morning", label: "Mid-Morning", name: "Mid-Morning", baseCategory: "snack", sharePct: "10" },
  { key: "supper", label: "Supper", name: "Supper", baseCategory: "dinner", sharePct: "15" },
  { key: "custom", label: "Custom", name: "", baseCategory: "snack", sharePct: "15" },
];

interface MealSlotsCardProps {
  userId?: string | null;
  isCoachLocked?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}

interface DraftSnapshot {
  slots: UserMealSlot[];
  removedIds: string[];
}

export function MealSlotsCard({ userId, isCoachLocked = false, onDirtyChange }: MealSlotsCardProps) {
  const { colors } = useTheme();
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const setUserMealSlots = useAppStore((s) => s.setUserMealSlots);

  const [loading, setLoading] = useState(() => Boolean(userId) && userMealSlots.length === 0);
  const [saving, setSaving] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<UserMealSlot[]>(() =>
    userMealSlots.map((s) => ({ ...s }))
  );
  const [draftSlots, setDraftSlots] = useState<UserMealSlot[]>(() =>
    userMealSlots.map((s) => ({ ...s }))
  );
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [historyPast, setHistoryPast] = useState<DraftSnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<DraftSnapshot[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const [addSheetVisible, setAddSheetVisible] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<string>("pre-workout");
  const [newName, setNewName] = useState("Pre-Workout");
  const [newCategory, setNewCategory] = useState<BaseMealCategory>("snack");
  const [newSharePct, setNewSharePct] = useState("10");

  const markDirty = useCallback(
    (dirty: boolean) => {
      setIsDirty(dirty);
      onDirtyChange?.(dirty);
    },
    [onDirtyChange]
  );

  const commitDraftChange = useCallback(
    (nextSlots: UserMealSlot[], nextRemovedIds: string[] = removedIds) => {
      setHistoryPast((prev) => [
        ...prev.slice(-24),
        { slots: draftSlots.map((s) => ({ ...s })), removedIds: [...removedIds] },
      ]);
      setHistoryFuture([]);
      setDraftSlots(nextSlots);
      setRemovedIds(nextRemovedIds);
      setSaveError(null);
      markDirty(true);
    },
    [draftSlots, removedIds, markDirty]
  );

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void fetchUserMealSlots(userId).then((next) => {
      if (!active) return;
      setUserMealSlots(next);
      setSavedSnapshot(next.map((s) => ({ ...s })));
      setDraftSlots(next.map((s) => ({ ...s })));
      setRemovedIds([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      setSaveError(null);
      markDirty(false);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [userId, setUserMealSlots, markDirty]);

  const totalPct = useMemo(
    () => Math.round(draftSlots.reduce((sum, s) => sum + (Number(s.calorie_share_pct) || 0), 0)),
    [draftSlots]
  );

  const hasEmptyName = useMemo(
    () => draftSlots.some((s) => !s.name.trim()),
    [draftSlots]
  );

  const handleFieldChange = (
    slotId: string,
    patch: Partial<Pick<UserMealSlot, "name" | "base_category" | "calorie_share_pct">>
  ) => {
    const next = draftSlots.map((s) => (s.id === slotId ? { ...s, ...patch } : s));
    commitDraftChange(next);
  };

  const handleAutoBalanceDraft = () => {
    const shares = buildBalancedShares(draftSlots.length);
    const next = draftSlots.map((s, idx) => ({ ...s, calorie_share_pct: shares[idx] ?? 0 }));
    commitDraftChange(next);
  };

  const handleUndo = () => {
    if (historyPast.length === 0) return;
    const previous = historyPast[historyPast.length - 1];
    setHistoryPast((prev) => prev.slice(0, -1));
    setHistoryFuture((prev) => [
      ...prev,
      { slots: draftSlots.map((s) => ({ ...s })), removedIds: [...removedIds] },
    ]);
    setDraftSlots(previous.slots);
    setRemovedIds(previous.removedIds);
    setSaveError(null);
    markDirty(
      JSON.stringify(previous.slots) !== JSON.stringify(savedSnapshot) ||
        previous.removedIds.length > 0
    );
  };

  const handleRedo = () => {
    if (historyFuture.length === 0) return;
    const next = historyFuture[historyFuture.length - 1];
    setHistoryFuture((prev) => prev.slice(0, -1));
    setHistoryPast((prev) => [
      ...prev,
      { slots: draftSlots.map((s) => ({ ...s })), removedIds: [...removedIds] },
    ]);
    setDraftSlots(next.slots);
    setRemovedIds(next.removedIds);
    setSaveError(null);
    markDirty(
      JSON.stringify(next.slots) !== JSON.stringify(savedSnapshot) ||
        next.removedIds.length > 0
    );
  };

  const handleRevertChanges = () => {
    setDraftSlots(savedSnapshot.map((s) => ({ ...s })));
    setRemovedIds([]);
    setHistoryPast([]);
    setHistoryFuture([]);
    setSaveError(null);
    markDirty(false);
  };

  const handleResetToStandard4 = () => {
    if (!userId) return;
    showAppAlert(
      "Reset to Standard 4 Slots?",
      "This replaces your current draft with Breakfast (25%), Lunch (35%), Dinner (30%), and Snack (10%). Tap Save Meal Slots to apply.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset Draft",
          style: "destructive",
          onPress: () => {
            const persistedIds = draftSlots
              .map((s) => s.id)
              .filter((id) => id && !id.startsWith("draft-") && !id.startsWith("default-"));
            const mergedRemoved = Array.from(new Set([...removedIds, ...persistedIds]));
            const standardSlots: UserMealSlot[] = DEFAULT_USER_MEAL_SLOTS.map((s, idx) => ({
              ...s,
              id: `draft-std-${Date.now()}-${idx}`,
              user_id: userId,
            }));
            commitDraftChange(standardSlots, mergedRemoved);
          },
        },
      ]
    );
  };

  const handleSelectPreset = (preset: QuickSlotPreset) => {
    setSelectedPreset(preset.key);
    setNewName(preset.name);
    setNewCategory(preset.baseCategory);
    setNewSharePct(preset.sharePct);
    setAddError(null);
  };

  const handleOpenAddSheet = () => {
    const first = QUICK_SLOT_PRESETS[0];
    setSelectedPreset(first.key);
    setNewName(first.name);
    setNewCategory(first.baseCategory);
    setNewSharePct(first.sharePct);
    setAddError(null);
    setAddSheetVisible(true);
  };

  const handleAddDraftSlot = () => {
    if (!userId) return;
    const trimmed = newName.trim();
    if (!trimmed) {
      setAddError("Enter a slot name such as Supper or Pre-Workout.");
      return;
    }
    const share = Math.max(0, Math.min(100, Number(newSharePct) || 0));
    const next = [
      ...draftSlots,
      {
        id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        user_id: userId,
        name: trimmed,
        base_category: newCategory,
        calorie_share_pct: share,
        sort_order: draftSlots.length,
        is_active: true,
      },
    ];
    commitDraftChange(next);
    setAddError(null);
    setAddSheetVisible(false);
  };

  const handleMoveDraft = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= draftSlots.length) return;
    const next = [...draftSlots];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    commitDraftChange(next.map((s, idx) => ({ ...s, sort_order: idx })));
  };

  const handleRemoveDraft = (slot: UserMealSlot) => {
    if (draftSlots.length <= 1) {
      setSaveError("Keep at least one active meal slot.");
      return;
    }
    const next = draftSlots.filter((s) => s.id !== slot.id);
    const nextRemoved =
      !slot.id.startsWith("draft-") && !slot.id.startsWith("default-")
        ? [...removedIds, slot.id]
        : removedIds;
    commitDraftChange(next, nextRemoved);
  };

  const handleSaveAll = async () => {
    if (!userId || saving || isCoachLocked) return;
    if (hasEmptyName) {
      setSaveError("Every meal slot must have a name.");
      return;
    }
    if (totalPct !== 100) {
      setSaveError(
        `Calorie shares must total 100% (currently ${totalPct}%). Adjust shares or tap Auto-balance 100%.`
      );
      return;
    }
    setSaveError(null);
    setSaving(true);
    try {
      const saved = await saveMealSlotsBatch(userId, draftSlots, removedIds);
      setUserMealSlots(saved);
      setSavedSnapshot(saved.map((s) => ({ ...s })));
      setDraftSlots(saved.map((s) => ({ ...s })));
      setRemovedIds([]);
      setHistoryPast([]);
      setHistoryFuture([]);
      markDirty(false);
      triggerSaveTick();
    } catch (err: any) {
      setSaveError(err?.message || "Could not save meal slots. Please try again.");
    } finally {
      setSaving(false);
    }
  };


  if (isCoachLocked) {
    return (
      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>CUSTOM MEAL SLOTS</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary, marginTop: 2 }]}>
              Your coach manages your meal slots and calorie split.
            </Text>
          </View>
          <View style={[styles.coachBadge, { backgroundColor: colors.primaryMuted }]}>
            <Lock size={10} color={colors.success} />
            <Text style={[styles.coachBadgeText, { color: colors.success }]}>COACH MANAGED</Text>
          </View>
        </View>

        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} />
        ) : (
          <View style={styles.slotList}>
            {draftSlots.map((slot) => (
              <View
                key={slot.id}
                style={[
                  styles.slotRow,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                    justifyContent: "space-between",
                  },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.slotName, { color: colors.text }]}>{slot.name}</Text>
                  <Text style={[styles.categoryTag, { color: colors.textSecondary }]}>
                    {BASE_CATEGORY_LABELS[slot.base_category]}
                  </Text>
                </View>
                <View
                  style={[
                    styles.totalBadge,
                    { backgroundColor: colors.card, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.totalBadgeText, { color: colors.text, fontVariant: ["tabular-nums"] }]}>
                    {Math.round(Number(slot.calorie_share_pct) || 0)}%
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}

        <TouchableOpacity
          onPress={() => router.push("/coach-hub?tab=info" as any)}
          activeOpacity={0.85}
          style={[
            styles.coachHubBtn,
            { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
          ]}
        >
          <Ionicons name="person-circle-outline" size={16} color={colors.primaryText} />
          <Text style={[styles.coachHubBtnText, { color: colors.primaryText }]}>
            Contact Coach in Coach Hub
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  const pctInvalid = totalPct !== 100;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>CUSTOM MEAL SLOTS</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary, marginTop: 2 }]}>
            Customise your daily meal slots and calorie shares
          </Text>
        </View>
        <View style={styles.headerRightControls}>
          <TouchableOpacity
            onPress={handleUndo}
            disabled={saving || historyPast.length === 0}
            style={[
              styles.undoRedoBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                opacity: saving || historyPast.length === 0 ? 0.38 : 1,
              },
            ]}
            accessibilityLabel="Undo meal slot edit"
          >
            <Undo2 size={15} color={colors.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleRedo}
            disabled={saving || historyFuture.length === 0}
            style={[
              styles.undoRedoBtn,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
                opacity: saving || historyFuture.length === 0 ? 0.38 : 1,
              },
            ]}
            accessibilityLabel="Redo meal slot edit"
          >
            <Redo2 size={15} color={colors.text} />
          </TouchableOpacity>
          <View
            style={[
              styles.totalBadge,
              {
                backgroundColor: pctInvalid ? colors.destructiveBg : colors.primarySoft,
                borderColor: pctInvalid ? colors.destructive : colors.primaryBorder,
              },
            ]}
          >
            <Text
              style={[
                styles.totalBadgeText,
                {
                  color: pctInvalid ? colors.destructive : colors.primaryText,
                  fontVariant: ["tabular-nums"],
                },
              ]}
            >
              {totalPct}%
            </Text>
          </View>
        </View>
      </View>
      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} />
      ) : (
        <View style={styles.slotList}>
          {draftSlots.map((slot, idx) => (
            <View
              key={slot.id}
              style={[
                styles.slotRow,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, flexDirection: "column", alignItems: "stretch" },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <TextInput
                  value={slot.name}
                  onChangeText={(val) => handleFieldChange(slot.id, { name: val })}
                  placeholder="Slot name"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.inlineInput,
                    {
                      color: colors.text,
                      borderColor: !slot.name.trim() ? colors.destructive : colors.borderSubtle,
                      backgroundColor: colors.card,
                    },
                  ]}
                  maxLength={40}
                />
                <TextInput
                  value={String(Math.round(Number(slot.calorie_share_pct) || 0))}
                  onChangeText={(val) =>
                    handleFieldChange(slot.id, {
                      calorie_share_pct: Math.max(0, Math.min(100, Number(val.replace(/[^0-9]/g, "")) || 0)),
                    })
                  }
                  keyboardType="numeric"
                  style={[
                    styles.pctInput,
                    {
                      color: colors.text,
                      borderColor: pctInvalid ? colors.destructive : colors.borderSubtle,
                      backgroundColor: colors.card,
                    },
                  ]}
                  maxLength={3}
                />
                <Text style={[styles.shareText, { color: colors.textMuted }]}>%</Text>
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    disabled={saving || idx === 0}
                    onPress={() => handleMoveDraft(idx, -1)}
                    style={[styles.iconBtn, idx === 0 && { opacity: 0.35 }]}
                  >
                    <Ionicons name="chevron-up" size={16} color={colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={saving || idx === draftSlots.length - 1}
                    onPress={() => handleMoveDraft(idx, 1)}
                    style={[styles.iconBtn, idx === draftSlots.length - 1 && { opacity: 0.35 }]}
                  >
                    <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={saving || draftSlots.length <= 1}
                    onPress={() => handleRemoveDraft(slot)}
                    style={[styles.iconBtn, draftSlots.length <= 1 && { opacity: 0.35 }]}
                  >
                    <Ionicons name="trash-outline" size={15} color={colors.destructive} />
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={[styles.suggestLabel, { color: colors.textMuted }]}>
                Suggest recipes from
              </Text>
              <View style={styles.catChipRow}>
                {BASE_CATEGORIES.map((cat) => {
                  const active = slot.base_category === cat;
                  return (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => handleFieldChange(slot.id, { base_category: cat })}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: active ? colors.primarySoft : colors.card,
                          borderColor: active ? colors.primary : colors.borderSubtle,
                        },
                      ]}
                    >
                      <Text style={[styles.catChipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                        {BASE_CATEGORY_LABELS[cat]}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))}
        </View>
      )}
      <View style={[styles.addBox, { borderTopColor: colors.borderSubtle }]}>
        <View style={styles.addFooterRow}>
          <TouchableOpacity
            onPress={handleOpenAddSheet}
            disabled={saving}
            activeOpacity={0.85}
            style={[
              styles.secondaryBtn,
              {
                borderColor: colors.primaryBorder,
                backgroundColor: colors.primarySoft,
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
              },
              saving && { opacity: 0.5 },
            ]}
          >
            <Ionicons name="add" size={16} color={colors.primaryText} />
            <Text style={[styles.secondaryBtnText, { color: colors.primaryText }]}>Add Slot</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleAutoBalanceDraft}
            disabled={saving || draftSlots.length === 0}
            activeOpacity={0.8}
            style={[
              styles.secondaryBtn,
              {
                borderColor: pctInvalid ? colors.primaryBorder : colors.borderSubtle,
                backgroundColor: pctInvalid ? colors.primarySoft : colors.surfaceSubtle,
              },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: pctInvalid ? colors.primaryText : colors.textSecondary }]}>
              Auto-balance 100%
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.secondaryUtilityRow}>
          {isDirty ? (
            <TouchableOpacity
              onPress={handleRevertChanges}
              disabled={saving}
              activeOpacity={0.8}
              style={[styles.utilityBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
            >
              <RotateCcw size={13} color={colors.textSecondary} />
              <Text style={[styles.utilityBtnText, { color: colors.textSecondary }]}>Revert Changes</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={handleResetToStandard4}
            disabled={saving}
            activeOpacity={0.8}
            style={[styles.utilityBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
          >
            <Text style={[styles.utilityBtnText, { color: colors.textSecondary }]}>
              Reset to Standard 4 Slots
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        onPress={handleSaveAll}
        disabled={saving || !isDirty}
        activeOpacity={0.85}
        style={[
          styles.addBtn,
          {
            backgroundColor: isDirty ? colors.primary : colors.surfaceSubtle,
            borderWidth: isDirty ? 0 : 1,
            borderColor: colors.borderSubtle,
            marginTop: 4,
            paddingVertical: 13,
          },
          saving && { opacity: 0.65 },
        ]}
      >
        {saving ? (
          <ActivityIndicator size="small" color={colors.onPrimary} />
        ) : (
          <Text
            style={[
              styles.addBtnText,
              { color: isDirty ? colors.onPrimary : colors.textSecondary },
            ]}
          >
            {isDirty ? "Save Meal Slots" : "Meal Slots Saved"}
          </Text>
        )}
      </TouchableOpacity>

      {saveError ? (
        <Text style={[styles.inlineError, { color: colors.destructive }]}>{saveError}</Text>
      ) : pctInvalid ? (
        <Text style={[styles.inlineError, { color: colors.destructive }]}>
          Calorie shares total {totalPct}%. Must equal 100% before saving.
        </Text>
      ) : null}

      <BottomSheetModal visible={addSheetVisible} onClose={() => setAddSheetVisible(false)}>
        <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.cardBorder }]}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetScroll}>
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>Add Meal Slot</Text>
              <TouchableOpacity
                onPress={() => setAddSheetVisible(false)}
                style={[styles.sheetCloseBtn, { backgroundColor: colors.surfaceSubtle }]}
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.suggestLabel, { color: colors.textMuted }]}>QUICK PRESETS</Text>
            <View style={styles.catChipRow}>
              {QUICK_SLOT_PRESETS.map((preset) => {
                const active = selectedPreset === preset.key;
                return (
                  <TouchableOpacity
                    key={preset.key}
                    onPress={() => handleSelectPreset(preset)}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: active ? colors.primary : colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={[styles.catChipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                      {preset.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.addInputRow}>
              <TextInput
                value={newName}
                onChangeText={(val) => {
                  setNewName(val);
                  if (addError) setAddError(null);
                }}
                placeholder="e.g. Pre-Workout, Supper"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.nameInput,
                  {
                    color: colors.text,
                    backgroundColor: colors.inputBg,
                    borderColor: addError ? colors.destructive : colors.inputBorder,
                  },
                ]}
                maxLength={40}
              />
              <TextInput
                value={newSharePct}
                onChangeText={(val) => setNewSharePct(val.replace(/[^0-9]/g, ""))}
                keyboardType="numeric"
                placeholder="%"
                placeholderTextColor={colors.textMuted}
                style={[styles.pctInput, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}
                maxLength={3}
              />
            </View>
            {addError ? (
              <Text style={[styles.inlineError, { color: colors.destructive }]}>{addError}</Text>
            ) : null}

            <Text style={[styles.suggestLabel, { color: colors.textMuted }]}>Suggest recipes from</Text>
            <View style={styles.catChipRow}>
              {BASE_CATEGORIES.map((cat) => {
                const active = newCategory === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    onPress={() => setNewCategory(cat)}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: active ? colors.primary : colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={[styles.catChipText, { color: active ? colors.primaryText : colors.textSecondary }]}>
                      {BASE_CATEGORY_LABELS[cat]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              onPress={handleAddDraftSlot}
              disabled={saving || !newName.trim()}
              activeOpacity={0.85}
              style={[
                styles.sheetSaveBtn,
                { backgroundColor: colors.primary },
                (saving || !newName.trim()) && { opacity: 0.5 },
              ]}
            >
              <Text style={[styles.sheetSaveBtnText, { color: colors.onPrimary }]}>Add to Draft</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </BottomSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 16, marginBottom: 16, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 0.7 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 1 },
  totalBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  totalBadgeText: { fontSize: 12, fontWeight: "700" },
  headerRightControls: { flexDirection: "row", alignItems: "center", gap: 6 },
  undoRedoBtn: { width: 32, height: 32, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  coachBadge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  coachBadgeText: { fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
  coachHubBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 12, borderWidth: 1, paddingVertical: 11, marginTop: 4 },
  coachHubBtnText: { fontSize: 13, fontWeight: "700" },
  secondaryUtilityRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  utilityBtn: { flexDirection: "row", alignItems: "center", gap: 5, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  utilityBtnText: { fontSize: 11, fontWeight: "600" },
  inlineError: { fontSize: 12, fontWeight: "600", lineHeight: 16 },
  balanceBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 10, borderWidth: 1, paddingVertical: 8 },
  balanceBtnText: { fontSize: 12, fontWeight: "700" },
  slotList: { gap: 8 },
  slotRow: { flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  slotName: { fontSize: 14, fontWeight: "700" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  categoryTag: { fontSize: 11, fontWeight: "700" },
  shareText: { fontSize: 11 },
  actionsRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  iconBtn: { padding: 5 },
  inlineEditRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  inlineInput: { flex: 1, minWidth: 100, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontSize: 13 },
  smallBtn: { borderRadius: 8, padding: 6 },
  addBox: { borderTopWidth: 1, paddingTop: 12, gap: 8 },
  addInputRow: { flexDirection: "row", gap: 8 },
  nameInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  pctInput: { width: 54, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 8, fontSize: 13, textAlign: "center", fontVariant: ["tabular-nums"] },
  suggestLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.4, marginTop: 2 },
  catChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  catChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  catChipText: { fontSize: 11, fontWeight: "600" },
  addFooterRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  addBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 10, paddingVertical: 10 },
  addBtnText: { fontSize: 13, fontWeight: "700" },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, justifyContent: "center" },
  secondaryBtnText: { fontSize: 12, fontWeight: "600" },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 28 },
  sheetScroll: { gap: 10 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { fontSize: 17, fontWeight: "800" },
  sheetCloseBtn: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  sheetSaveBtn: { minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", marginTop: 6 },
  sheetSaveBtnText: { fontSize: 14, fontWeight: "800" },
});
