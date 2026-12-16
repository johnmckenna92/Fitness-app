import { Ionicons } from "@expo/vector-icons";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import Toast from "react-native-toast-message";
import { useTheme } from "../../ctx/ThemeContext";
import {
  buildBalancedShares,
  capitalizeBaseCategory,
  fetchUserMealSlots,
  saveMealSlotsBatch,
} from "../../services/mealSlotsService";
import { useAppStore } from "../../store/useAppStore";
import { BaseMealCategory, UserMealSlot } from "../../types/database";
import { triggerSaveTick } from "../ui/SaveTickOverlay";

const BASE_CATEGORIES: BaseMealCategory[] = ["breakfast", "lunch", "dinner", "snack"];

interface MealSlotsCardProps {
  userId?: string | null;
  onDirtyChange?: (dirty: boolean) => void;
}

export function MealSlotsCard({ userId, onDirtyChange }: MealSlotsCardProps) {
  const { colors, isDark } = useTheme();
  const userMealSlots = useAppStore((s) => s.userMealSlots);
  const setUserMealSlots = useAppStore((s) => s.setUserMealSlots);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftSlots, setDraftSlots] = useState<UserMealSlot[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState<BaseMealCategory>("breakfast");
  const [newSharePct, setNewSharePct] = useState("20");

  const markDirty = useCallback(
    (dirty: boolean) => {
      setIsDirty(dirty);
      onDirtyChange?.(dirty);
    },
    [onDirtyChange]
  );

  const reload = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const next = await fetchUserMealSlots(userId);
      setUserMealSlots(next);
      setDraftSlots(next.map((s) => ({ ...s })));
      setRemovedIds([]);
      markDirty(false);
    } finally {
      setLoading(false);
    }
  }, [userId, setUserMealSlots, markDirty]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!isDirty && userMealSlots.length > 0 && draftSlots.length === 0) {
      setDraftSlots(userMealSlots.map((s) => ({ ...s })));
    }
  }, [userMealSlots, isDirty, draftSlots.length]);

  const totalPct = useMemo(
    () => Math.round(draftSlots.reduce((sum, s) => sum + (Number(s.calorie_share_pct) || 0), 0)),
    [draftSlots]
  );

  const handleFieldChange = (
    slotId: string,
    patch: Partial<Pick<UserMealSlot, "name" | "base_category" | "calorie_share_pct">>
  ) => {
    setDraftSlots((prev) =>
      prev.map((s) => (s.id === slotId ? { ...s, ...patch } : s))
    );
    markDirty(true);
  };

  const handleAutoBalanceDraft = () => {
    const shares = buildBalancedShares(draftSlots.length);
    setDraftSlots((prev) =>
      prev.map((s, idx) => ({ ...s, calorie_share_pct: shares[idx] ?? 0 }))
    );
    markDirty(true);
  };

  const handleAddDraftSlot = () => {
    if (!userId) return;
    const trimmed = newName.trim();
    if (!trimmed) {
      Toast.show({ type: "error", text1: "Name Required", text2: "Enter a slot name such as Supper or Pre-Workout." });
      return;
    }
    const share = Math.max(0, Math.min(100, Number(newSharePct) || 0));
    setDraftSlots((prev) => [
      ...prev,
      {
        id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        user_id: userId,
        name: trimmed,
        base_category: newCategory,
        calorie_share_pct: share,
        sort_order: prev.length,
        is_active: true,
      },
    ]);
    setNewName("");
    markDirty(true);
  };

  const handleMoveDraft = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= draftSlots.length) return;
    setDraftSlots((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next.map((s, idx) => ({ ...s, sort_order: idx }));
    });
    markDirty(true);
  };

  const handleRemoveDraft = (slot: UserMealSlot) => {
    if (draftSlots.length <= 1) {
      Toast.show({ type: "error", text1: "Minimum 1 Slot", text2: "Keep at least one active meal slot." });
      return;
    }
    setDraftSlots((prev) => prev.filter((s) => s.id !== slot.id));
    if (!slot.id.startsWith("draft-") && !slot.id.startsWith("default-")) {
      setRemovedIds((prev) => [...prev, slot.id]);
    }
    markDirty(true);
  };

  const handleSaveAll = async () => {
    if (!userId || saving) return;
    if (totalPct !== 100) {
      Toast.show({
        type: "error",
        text1: "Allocation Must Equal 100%",
        text2: `Currently ${totalPct}%. Adjust shares or tap Auto-balance 100%.`,
      });
      return;
    }
    setSaving(true);
    try {
      const saved = await saveMealSlotsBatch(userId, draftSlots, removedIds);
      setUserMealSlots(saved);
      setDraftSlots(saved.map((s) => ({ ...s })));
      setRemovedIds([]);
      markDirty(false);
      triggerSaveTick();
    } catch (err: any) {
      Toast.show({ type: "error", text1: "Save Failed", text2: err?.message || "Could not save meal slots." });
    } finally {
      setSaving(false);
    }
  };


  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <View style={[styles.iconCircle, { backgroundColor: colors.primaryMuted }]}>
            <Ionicons name="restaurant-outline" size={18} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>Custom Meal Slots</Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              Map custom meals to core categories and calorie shares
            </Text>
          </View>
        </View>
        <View
          style={[
            styles.totalBadge,
            {
              backgroundColor: totalPct === 100 ? colors.primarySoft : colors.surfaceSubtle,
              borderColor: totalPct === 100 ? colors.primaryBorder : colors.borderSubtle,
            },
          ]}
        >
          <Text
            style={[
              styles.totalBadgeText,
              { color: totalPct === 100 ? colors.primaryText : colors.textSecondary },
            ]}
          >
            {totalPct}%
          </Text>
        </View>
      </View>

      {totalPct !== 100 && draftSlots.length > 0 && (
        <TouchableOpacity
          onPress={handleAutoBalanceDraft}
          disabled={saving}
          activeOpacity={0.8}
          style={[styles.balanceBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
        >
          <Ionicons name="git-compare-outline" size={15} color={colors.primaryText} />
          <Text style={[styles.balanceBtnText, { color: colors.primaryText }]}>
            Auto-balance 100% (currently {totalPct}%)
          </Text>
        </TouchableOpacity>
      )}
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
                  style={[styles.inlineInput, { color: colors.text, borderColor: colors.borderSubtle, backgroundColor: colors.card }]}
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
                  style={[styles.pctInput, { color: colors.text, borderColor: colors.borderSubtle, backgroundColor: colors.card }]}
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

              <View style={[styles.catChipRow, { marginTop: 4 }]}>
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
                        {capitalizeBaseCategory(cat)}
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
        <Text style={[styles.addLabel, { color: colors.textSecondary }]}>ADD CUSTOM SLOT</Text>
        <View style={styles.addInputRow}>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="e.g. Brunch, Pre-Workout"
            placeholderTextColor={colors.textMuted}
            style={[styles.nameInput, { color: colors.text, backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            maxLength={40}
          />
          <TextInput
            value={newSharePct}
            onChangeText={setNewSharePct}
            keyboardType="numeric"
            placeholder="%"
            placeholderTextColor={colors.textMuted}
            style={[styles.pctInput, { color: colors.text, backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
            maxLength={3}
          />
        </View>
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
                  {capitalizeBaseCategory(cat)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.addFooterRow}>
          <TouchableOpacity
            onPress={handleAddDraftSlot}
            disabled={saving || !newName.trim()}
            activeOpacity={0.85}
            style={[
              styles.secondaryBtn,
              { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft, flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 10 },
              (saving || !newName.trim()) && { opacity: 0.5 },
            ]}
          >
            <Ionicons name="add" size={16} color={colors.primaryText} />
            <Text style={[styles.secondaryBtnText, { color: colors.primaryText }]}>Add to Draft</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleAutoBalanceDraft}
            disabled={saving}
            activeOpacity={0.8}
            style={[styles.secondaryBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Auto-balance 100%</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: 1, padding: 16, marginBottom: 16, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1 },
  iconCircle: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 1 },
  totalBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  totalBadgeText: { fontSize: 12, fontWeight: "700" },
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
  inlineInput: { flex: 1, borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, fontSize: 13 },
  smallBtn: { borderRadius: 8, padding: 6 },
  addBox: { borderTopWidth: 1, paddingTop: 12, gap: 8 },
  addLabel: { fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  addInputRow: { flexDirection: "row", gap: 8 },
  nameInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  pctInput: { width: 62, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, textAlign: "center" },
  catChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  catChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  catChipText: { fontSize: 11, fontWeight: "600" },
  addFooterRow: { flexDirection: "row", gap: 8, marginTop: 2 },
  addBtn: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, borderRadius: 10, paddingVertical: 10 },
  addBtnText: { fontSize: 13, fontWeight: "700" },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, justifyContent: "center" },
  secondaryBtnText: { fontSize: 12, fontWeight: "600" },
});
