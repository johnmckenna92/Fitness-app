import { Check, ChevronDown, ChevronUp, ListChecks, Plus, RotateCcw, Trash2, X } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { ChecklistSection } from "../../types/database";

interface ShopViewProps {
  sections: ChecklistSection[];
  staples: string[];
  isLoading: boolean;
  hasPlannedMeals: boolean;
  isPlanSuppressed?: boolean;
  isStalePreviousWeek?: boolean;
  onClearStaleWeek?: () => void;
  onToggleItem: (sectionIndex: number, itemId: string) => void;
  onAddStaple: (text: string) => void;
  onRemoveStaple: (text: string) => void;
  onRegenerateFromPlan: () => Promise<void> | void;
  onClearShop: () => void;
}

export function ShopView({
  sections,
  staples,
  isLoading,
  hasPlannedMeals,
  isPlanSuppressed = false,
  isStalePreviousWeek = false,
  onClearStaleWeek,
  onToggleItem,
  onAddStaple,
  onRemoveStaple,
  onRegenerateFromPlan,
  onClearShop,
}: ShopViewProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [stapleInput, setStapleInput] = useState("");
  const [completedOpen, setCompletedOpen] = useState(false);

  const allItems = sections.flatMap((s) => s.data || []);
  const totalCount = allItems.length;
  const checkedCount = allItems.filter((i) => i.checked).length;

  const activeSections = useMemo(
    () =>
      sections
        .map((sec, originalIdx) => ({
          aisle: sec.aisle,
          originalIdx,
          data: (sec.data || []).filter((it) => !it.checked),
        }))
        .filter((sec) => sec.data.length > 0),
    [sections]
  );

  const checkedItems = useMemo(
    () =>
      sections.flatMap((sec, originalIdx) =>
        (sec.data || [])
          .filter((it) => it.checked)
          .map((item) => ({ item, originalIdx }))
      ),
    [sections]
  );

  const ctaTextColor = colors.onPrimary;

  const handleSubmitStaple = () => {
    const trimmed = stapleInput.trim();
    if (!trimmed) return;
    onAddStaple(trimmed);
    setStapleInput("");
  };

  return (
    <View style={styles.root}>
      {/* Action & Staple Bar */}
      <View style={[styles.topCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
        <View style={styles.topHeaderRow}>
          <AppText style={[styles.progressText, { color: colors.text }]} numberOfLines={1}>
            {totalCount === 0
              ? "No items queued yet"
              : `${checkedCount} of ${totalCount} items ticked`}
          </AppText>
          {totalCount > 0 && (
            <TouchableOpacity
              onPress={onClearShop}
              activeOpacity={0.75}
              style={[styles.clearBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
            >
              <Trash2 size={14} color={colors.destructive} />
              <AppText style={[styles.clearBtnText, { color: colors.destructive }]}>Clear</AppText>
            </TouchableOpacity>
          )}
        </View>

        {/* Manual Staples Input */}
        <View style={styles.stapleInputRow}>
          <TextInput
            style={[
              styles.stapleInput,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.inputBorder,
                color: colors.text,
              },
            ]}
            value={stapleInput}
            onChangeText={setStapleInput}
            placeholder="Add staple (e.g. 6-pack eggs, whey)"
            placeholderTextColor={colors.textMuted}
            returnKeyType="done"
            maxLength={80}
            onSubmitEditing={handleSubmitStaple}
          />
          <TouchableOpacity
            onPress={handleSubmitStaple}
            activeOpacity={0.8}
            accessibilityLabel="Add staple"
            style={[styles.addStapleBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <Plus size={18} color={colors.primaryText} />
          </TouchableOpacity>
        </View>

        {isPlanSuppressed && hasPlannedMeals && sections.length > 0 ? (
          <View style={[styles.staleBanner, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <AppText style={[styles.staleText, { color: colors.textSecondary }]}>
              Showing manually added items only · Weekly Plan excluded
            </AppText>
            <TouchableOpacity
              onPress={() => void onRegenerateFromPlan()}
              activeOpacity={0.8}
              style={[styles.staleBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}
            >
              <AppText style={[styles.staleBtnText, { color: colors.primaryText }]}>Include Plan</AppText>
            </TouchableOpacity>
          </View>
        ) : null}

        {isStalePreviousWeek && sections.length > 0 && onClearStaleWeek ? (
          <View style={[styles.staleBanner, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <AppText style={[styles.staleText, { color: colors.textSecondary }]}>
              Items from a previous week · Your Weekly Plan for this week is empty.
            </AppText>
            <TouchableOpacity
              onPress={onClearStaleWeek}
              activeOpacity={0.8}
              style={[styles.staleBtn, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
            >
              <AppText style={[styles.staleBtnText, { color: colors.destructive }]}>Clear Old Items</AppText>
            </TouchableOpacity>
          </View>
        ) : null}

        {staples.length > 0 && (
          <View style={styles.staplesWrap}>
            {staples.map((s) => (
              <View
                key={s}
                style={[styles.stapleChip, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              >
                <AppText style={[styles.stapleChipText, { color: colors.text }]} numberOfLines={1}>
                  {s}
                </AppText>
                <TouchableOpacity onPress={() => onRemoveStaple(s)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                  <X size={12} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}
      </View>
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : sections.length === 0 ? (
        <View style={styles.emptyBox}>
          <ListChecks size={38} color={colors.textMuted} />
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>Your Active Shop is empty</AppText>
          <AppText style={[styles.emptySub, { color: colors.textMuted }]}>
            {hasPlannedMeals || staples.length > 0
              ? "Regenerate your consolidated UK grocery list from your Weekly Plan and staples."
              : "Schedule meals in your Weekly Plan or add staples above to build your shopping list."}
          </AppText>
          {(hasPlannedMeals || staples.length > 0) && (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => void onRegenerateFromPlan()}
              style={[styles.regenBtn, { backgroundColor: colors.primary }]}
            >
              <RotateCcw size={15} color={ctaTextColor} />
              <AppText style={[styles.regenBtnText, { color: ctaTextColor }]}>
                Regenerate from Weekly Plan
              </AppText>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <FlatList
          data={activeSections}
          keyExtractor={(sec) => `${sec.originalIdx}-${sec.aisle}`}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 24 }]}
          renderItem={({ item: section }) => (
            <View style={styles.aisleBlock}>
              <AppText style={[styles.aisleHeader, { color: colors.primaryText }]}>
                {section.aisle.toUpperCase()}
              </AppText>
              <View style={[styles.aisleCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
                {section.data.map((item, idx) => (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.75}
                    onPress={() => onToggleItem(section.originalIdx, item.id)}
                    style={[
                      styles.itemRow,
                      idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                    ]}
                  >
                    <View
                      style={[
                        styles.checkbox,
                        {
                          backgroundColor: "transparent",
                          borderColor: colors.textMuted,
                        },
                      ]}
                    />
                    <AppText
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={[styles.itemText, { color: colors.text }]}
                    >
                      {item.text}
                    </AppText>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}
          ListFooterComponent={
            checkedItems.length > 0 ? (
              <View style={[styles.completedBox, { borderColor: colors.cardBorder, backgroundColor: colors.card }]}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setCompletedOpen((v) => !v)}
                  style={styles.completedHeader}
                >
                  <AppText style={[styles.completedTitle, { color: colors.textSecondary }]}>
                    Completed ({checkedItems.length})
                  </AppText>
                  {completedOpen ? (
                    <ChevronUp size={16} color={colors.textMuted} />
                  ) : (
                    <ChevronDown size={16} color={colors.textMuted} />
                  )}
                </TouchableOpacity>
                {completedOpen && (
                  <View style={[styles.completedList, { borderTopColor: colors.borderSubtle }]}>
                    {checkedItems.map(({ item, originalIdx }, idx) => (
                      <TouchableOpacity
                        key={item.id}
                        activeOpacity={0.75}
                        onPress={() => onToggleItem(originalIdx, item.id)}
                        style={[
                          styles.itemRow,
                          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                          { opacity: 0.72 },
                        ]}
                      >
                        <View
                          style={[
                            styles.checkbox,
                            {
                              backgroundColor: colors.primary,
                              borderColor: colors.primary,
                            },
                          ]}
                        >
                          <Check size={12} color={ctaTextColor} />
                        </View>
                        <AppText
                          numberOfLines={1}
                          ellipsizeMode="tail"
                          style={[
                            styles.itemText,
                            {
                              color: colors.textMuted,
                              textDecorationLine: "line-through",
                            },
                          ]}
                        >
                          {item.text}
                        </AppText>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            ) : undefined
          }
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  topCard: { marginHorizontal: 16, marginBottom: 10, borderRadius: 16, borderWidth: 1, padding: 12, gap: 10 },
  topHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  progressText: { fontFamily: FONT_FAMILY.bold, fontSize: 14, flex: 1, fontVariant: ["tabular-nums"] },
  clearBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  clearBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  stapleInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stapleInput: { flex: 1, minHeight: 42, borderRadius: 11, borderWidth: 1, paddingHorizontal: 12, fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  addStapleBtn: { width: 42, height: 42, borderRadius: 11, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  staplesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  stapleChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, maxWidth: "100%" },
  stapleChipText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, flexShrink: 1 },
  staleBanner: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, borderRadius: 11, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  staleText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, flex: 1, lineHeight: 16 },
  staleBtn: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  staleBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 11.5 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyBox: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 10 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 16, marginTop: 4, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  regenBtn: { marginTop: 6, minHeight: 46, paddingHorizontal: 18, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  regenBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  listContent: { paddingHorizontal: 16, gap: 12 },
  aisleBlock: { gap: 5 },
  aisleHeader: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8, paddingHorizontal: 2 },
  aisleCard: { borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 11, paddingHorizontal: 12 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  itemText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13.5, flex: 1, lineHeight: 19 },
  completedBox: { marginTop: 4, borderRadius: 16, borderWidth: 1, overflow: "hidden" },
  completedHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 12 },
  completedTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, letterSpacing: 0.4, fontVariant: ["tabular-nums"] },
  completedList: { borderTopWidth: StyleSheet.hairlineWidth },
});