import { Check, ChevronDown, ChevronUp, ListChecks, Plus, RefreshCw, Trash2, X } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  SectionList,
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
  isSyncing: boolean;
  hasPlannedMeals: boolean;
  onToggleItem: (sectionIndex: number, itemId: string) => void;
  onAddStaple: (text: string) => void;
  onRemoveStaple: (text: string) => void;
  onSyncFromPlanner: () => Promise<void> | void;
  onClearShop: () => void;
}

export function ShopView({
  sections,
  staples,
  isLoading,
  isSyncing,
  hasPlannedMeals,
  onToggleItem,
  onAddStaple,
  onRemoveStaple,
  onSyncFromPlanner,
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
  void hasPlannedMeals;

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
          <View>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>ACTIVE SHOP</AppText>
            <AppText style={[styles.progressText, { color: colors.text }]}>
              {totalCount === 0
                ? "No items queued yet"
                : `${checkedCount} of ${totalCount} items ticked`}
            </AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <TouchableOpacity
              onPress={onSyncFromPlanner}
              disabled={isSyncing}
              activeOpacity={0.75}
              accessibilityLabel="Refresh shopping list"
              style={[
                styles.clearBtn,
                { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, opacity: isSyncing ? 0.6 : 1 },
              ]}
            >
              {isSyncing ? (
                <ActivityIndicator size="small" color={colors.primaryText} />
              ) : (
                <RefreshCw size={14} color={colors.primaryText} />
              )}
            </TouchableOpacity>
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
            placeholder="Add staple (e.g. 6-pack eggs, whey, water)"
            placeholderTextColor={colors.textMuted}
            returnKeyType="done"
            maxLength={80}
            onSubmitEditing={handleSubmitStaple}
          />
          <TouchableOpacity
            onPress={handleSubmitStaple}
            activeOpacity={0.8}
            style={[styles.addStapleBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <Plus size={18} color={colors.primaryText} />
          </TouchableOpacity>
        </View>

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
          <ListChecks size={40} color={colors.textMuted} />
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>Your Active Shop is empty</AppText>
          <AppText style={[styles.emptySub, { color: colors.textMuted }]}>
            Schedule meals in your Weekly Plan or add staples above, then tap Refresh.
          </AppText>
        </View>
      ) : (
        <SectionList
          sections={activeSections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 24 }]}
          renderSectionHeader={({ section }) => (
            <AppText style={[styles.aisleHeader, { color: colors.primaryText }]}>
              {section.aisle.toUpperCase()}
            </AppText>
          )}
          renderItem={({ item, section }) => (
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => onToggleItem((section as any).originalIdx, item.id)}
              style={[
                styles.itemRow,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.cardBorder,
                },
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
          )}
          ListFooterComponent={
            checkedItems.length > 0 ? (
              <View style={[styles.completedBox, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}>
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
                  <View style={styles.completedList}>
                    {checkedItems.map(({ item, originalIdx }) => (
                      <TouchableOpacity
                        key={item.id}
                        activeOpacity={0.75}
                        onPress={() => onToggleItem(originalIdx, item.id)}
                        style={[
                          styles.itemRow,
                          {
                            backgroundColor: colors.card,
                            borderColor: colors.borderSubtle,
                            opacity: 0.72,
                          },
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
  topCard: { marginHorizontal: 16, marginBottom: 12, borderRadius: 20, borderWidth: 1, padding: 14, gap: 10 },
  topHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8 },
  progressText: { fontFamily: FONT_FAMILY.bold, fontSize: 14, marginTop: 2 },
  clearBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  clearBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  syncBtn: { height: 46, borderRadius: 13, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  syncBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  stapleInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stapleInput: { flex: 1, height: 42, borderRadius: 11, borderWidth: 1, paddingHorizontal: 12, fontFamily: FONT_FAMILY.medium, fontSize: 13 },
  addStapleBtn: { width: 42, height: 42, borderRadius: 11, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  staplesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  stapleChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, maxWidth: "100%" },
  stapleChipText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, flexShrink: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  emptyBox: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32, gap: 8 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 16, marginTop: 4 },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  listContent: { paddingHorizontal: 16, gap: 5 },
  aisleHeader: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.8, marginTop: 8, marginBottom: 3 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 11, borderWidth: 1, paddingVertical: 9, paddingHorizontal: 12 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  itemText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13.5, flex: 1, lineHeight: 18 },
  completedBox: { marginTop: 14, borderRadius: 14, borderWidth: 1, padding: 12, gap: 8 },
  completedHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  completedTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 12, letterSpacing: 0.4 },
  completedList: { gap: 5, marginTop: 2 },
});