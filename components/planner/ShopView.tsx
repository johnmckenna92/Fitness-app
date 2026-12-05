import { Check, ListChecks, Plus, RefreshCw, Trash2, X } from "lucide-react-native";
import React, { useState } from "react";
import {
  ActivityIndicator,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

  const allItems = sections.flatMap((s) => s.data || []);
  const totalCount = allItems.length;
  const checkedCount = allItems.filter((i) => i.checked).length;
  const ctaTextColor = colors.background;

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
            <Text style={[styles.eyebrow, { color: colors.primaryText }]}>ACTIVE SHOP</Text>
            <Text style={[styles.progressText, { color: colors.text }]}>
              {totalCount === 0
                ? "No items queued yet"
                : `${checkedCount} of ${totalCount} items ticked`}
            </Text>
          </View>
          {totalCount > 0 && (
            <TouchableOpacity
              onPress={onClearShop}
              activeOpacity={0.75}
              style={[styles.clearBtn, { backgroundColor: colors.destructiveBg, borderColor: colors.borderSubtle }]}
            >
              <Trash2 size={14} color={colors.destructive} />
              <Text style={[styles.clearBtnText, { color: colors.destructive }]}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>

        <TouchableOpacity
          onPress={onSyncFromPlanner}
          disabled={isSyncing}
          activeOpacity={0.85}
          style={[
            styles.syncBtn,
            {
              backgroundColor: colors.primary,
              opacity: isSyncing ? 0.7 : 1,
            },
          ]}
        >
          {isSyncing ? (
            <ActivityIndicator size="small" color={ctaTextColor} />
          ) : (
            <RefreshCw size={15} color={ctaTextColor} />
          )}
          <Text style={[styles.syncBtnText, { color: ctaTextColor }]}>
            {isSyncing
              ? "Optimising UK Pack Sizes..."
              : hasPlannedMeals
              ? "Sync & Optimise from Planner"
              : "Optimise Staples to UK Packs"}
          </Text>
        </TouchableOpacity>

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
                <Text style={[styles.stapleChipText, { color: colors.text }]} numberOfLines={1}>
                  {s}
                </Text>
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
          <Text style={[styles.emptyTitle, { color: colors.text }]}>Your Active Shop is empty</Text>
          <Text style={[styles.emptySub, { color: colors.textMuted }]}>
            Schedule meals in your Weekly Planner or add staples above, then tap Sync &amp; Optimise.
          </Text>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 24 }]}
          renderSectionHeader={({ section }) => (
            <Text style={[styles.aisleHeader, { color: colors.primaryText }]}>
              {section.aisle.toUpperCase()}
            </Text>
          )}
          renderItem={({ item, section }) => {
            const secIdx = sections.indexOf(section);
            return (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => onToggleItem(secIdx, item.id)}
                style={[
                  styles.itemRow,
                  {
                    backgroundColor: item.checked ? colors.surfaceSubtle : colors.card,
                    borderColor: item.checked ? colors.borderSubtle : colors.cardBorder,
                  },
                ]}
              >
                <View
                  style={[
                    styles.checkbox,
                    {
                      backgroundColor: item.checked ? colors.primary : "transparent",
                      borderColor: item.checked ? colors.primary : colors.textMuted,
                    },
                  ]}
                >
                  {item.checked && <Check size={13} color={ctaTextColor} />}
                </View>
                <Text
                  style={[
                    styles.itemText,
                    {
                      color: item.checked ? colors.textMuted : colors.text,
                      textDecorationLine: item.checked ? "line-through" : "none",
                    },
                  ]}
                >
                  {item.text}
                </Text>
              </TouchableOpacity>
            );
          }}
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
  listContent: { paddingHorizontal: 16, gap: 8 },
  aisleHeader: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.8, marginTop: 10, marginBottom: 4 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, borderWidth: 1, padding: 13 },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  itemText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14, flex: 1, lineHeight: 19 },
});