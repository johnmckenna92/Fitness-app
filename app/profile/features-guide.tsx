import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useMemo, useState } from "react";
import { ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../../components/ui/AppText";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { FEATURES_GUIDE_ITEMS, FeatureGuideEntry } from "../../constants/featuresGuideData";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";

export default function FeaturesGuideScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { isActiveTrainerLinked, hasProAccess, hasFeature } = useEntitlements();

  const [searchQuery, setSearchQuery] = useState("");

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return FEATURES_GUIDE_ITEMS.filter((item) => {
      if (isActiveTrainerLinked) {
        const enabledForClient = Boolean(
          item.coachCore || (item.coachFeatureKey && hasFeature(item.coachFeatureKey))
        );
        if (!enabledForClient) return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.whatItDoes.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [isActiveTrainerLinked, hasFeature, searchQuery]);

  const handleOpenFeature = (item: FeatureGuideEntry) => {
    if (!isActiveTrainerLinked && item.standaloneAccess === "pro" && !hasProAccess) {
      router.push("/subscription" as any);
      return;
    }
    router.push(item.route as any);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Features & Tools Guide"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile/help-support" as any))}
      />

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.searchBox, { backgroundColor: colors.inputBg, borderColor: colors.inputBorder }]}>
          <Ionicons name="search-outline" size={18} color={colors.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: colors.text }]}
            placeholder="Filter features (e.g. recipes, workout, targets)..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            maxLength={80}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery("")} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {visibleItems.map((item) => {
          const isLockedPro = !isActiveTrainerLinked && item.standaloneAccess === "pro" && !hasProAccess;
          return (
            <View key={item.id} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={styles.cardTopRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText style={[styles.categoryEyebrow, { color: colors.primaryText }]}>
                    {item.category.toUpperCase()}
                  </AppText>
                  <AppText style={[styles.cardTitle, { color: colors.text }]}>{item.title}</AppText>
                </View>

                {!isActiveTrainerLinked && (
                  <View
                    style={[
                      styles.tierPill,
                      {
                        backgroundColor: item.standaloneAccess === "pro" ? colors.primarySoft : colors.surfaceSubtle,
                        borderColor: item.standaloneAccess === "pro" ? colors.primaryBorder : colors.borderSubtle,
                      },
                    ]}
                  >
                    <AppText
                      style={[
                        styles.tierPillText,
                        { color: item.standaloneAccess === "pro" ? colors.primaryText : colors.textSecondary },
                      ]}
                    >
                      {item.standaloneAccess === "pro" ? "PRO" : "FREE"}
                    </AppText>
                  </View>
                )}
              </View>

              <View style={styles.detailBlock}>
                <AppText style={[styles.detailLabel, { color: colors.textMuted }]}>WHAT IT DOES</AppText>
                <AppText style={[styles.detailText, { color: colors.textSecondary }]}>{item.whatItDoes}</AppText>
              </View>

              <View style={styles.detailBlock}>
                <AppText style={[styles.detailLabel, { color: colors.textMuted }]}>WHERE TO FIND IT</AppText>
                <AppText style={[styles.detailText, { color: colors.textSecondary }]}>{item.whereToFind}</AppText>
              </View>

              <View style={styles.detailBlock}>
                <AppText style={[styles.detailLabel, { color: colors.textMuted }]}>QUICK TIP</AppText>
                <AppText style={[styles.detailText, { color: colors.textSecondary }]}>{item.tips}</AppText>
              </View>

              <View style={[styles.footerRow, { borderTopColor: colors.borderSubtle }]}>
                <AppText style={[styles.accessNote, { color: colors.textMuted }]}>
                  {isActiveTrainerLinked ? item.coachAccessNote : item.standaloneNote}
                </AppText>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => handleOpenFeature(item)}
                  style={[
                    styles.openBtn,
                    {
                      backgroundColor: isLockedPro ? colors.surfaceSubtle : colors.primary,
                      borderColor: isLockedPro ? colors.borderSubtle : colors.primary,
                    },
                  ]}
                >
                  <AppText style={[styles.openBtnText, { color: isLockedPro ? colors.text : colors.onPrimary }]}>
                    {isLockedPro ? "View Pro" : "Open"}
                  </AppText>
                  <Ionicons
                    name={isLockedPro ? "lock-closed-outline" : "arrow-forward"}
                    size={13}
                    color={isLockedPro ? colors.text : colors.onPrimary}
                  />
                </TouchableOpacity>
              </View>
            </View>
          );
        })}

        {visibleItems.length === 0 && (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.cardTitle, { color: colors.text }]}>No matching features</AppText>
            <AppText style={[styles.detailText, { color: colors.textSecondary }]}>
              Try another keyword or clear your search filter.
            </AppText>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 16, gap: 14 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 46,
  },
  searchInput: { flex: 1, fontFamily: FONT_FAMILY.regular, fontSize: 14, paddingVertical: 8 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10 },
  cardTopRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  categoryEyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.7 },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16 },
  tierPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  tierPillText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  detailBlock: { gap: 2 },
  detailLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  detailText: { fontFamily: FONT_FAMILY.regular, fontSize: 13.5, lineHeight: 19 },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderTopWidth: 1,
    paddingTop: 10,
    marginTop: 2,
  },
  accessNote: { flex: 1, fontFamily: FONT_FAMILY.medium, fontSize: 11.5, lineHeight: 16 },
  openBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  openBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
});
