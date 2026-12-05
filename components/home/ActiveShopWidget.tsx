import { router, useFocusEffect } from "expo-router";
import { ChevronRight, ShoppingBag } from "lucide-react-native";
import React, { useCallback, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { loadShoppingList } from "../../services/shoppingListService";

export default function ActiveShopWidget() {
  const { profile } = useAuth();
  const { colors, isDark } = useTheme();
  const [counts, setCounts] = useState<{ total: number; checked: number }>({
    total: 0,
    checked: 0,
  });
  const [hasLoaded, setHasLoaded] = useState(false);

  const userId = profile?.id;

  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      loadShoppingList(userId)
        .then((res) => {
          const allItems = res.sections.flatMap((s) => s.data || []);
          const total = allItems.length > 0 ? allItems.length : res.rawIngredients.length;
          const checked = allItems.filter((i) => i.checked).length;
          setCounts({ total, checked });
          setHasLoaded(true);
        })
        .catch(() => {
          setHasLoaded(true);
        });
    }, [userId])
  );

  if (!hasLoaded || counts.total === 0) {
    return null;
  }

  const remaining = Math.max(0, counts.total - counts.checked);
  const subtitle =
    remaining === 0
      ? `All ${counts.total} items ticked off`
      : `${remaining} of ${counts.total} items left to pick up`;

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={() => router.push("/(tabs)/shopping-list?tab=shop" as any)}
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.cardBorder },
      ]}
    >
      <View style={styles.left}>
        <View
          style={[
            styles.iconCircle,
            {
              backgroundColor: isDark
                ? "rgba(74, 222, 128, 0.14)"
                : "rgba(16, 185, 129, 0.12)",
            },
          ]}
        >
          <ShoppingBag size={18} color={colors.primaryText} />
        </View>
        <View style={styles.textGroup}>
          <Text style={[styles.eyebrow, { color: colors.primaryText }]}>
            ACTIVE SHOP
          </Text>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            In-Store Checklist
          </Text>
          <Text style={[styles.sub, { color: colors.textSecondary }]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.ctaPill,
          { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
        ]}
      >
        <Text style={[styles.ctaText, { color: colors.text }]}>Open</Text>
        <ChevronRight size={14} color={colors.primaryText} />
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  textGroup: {
    flex: 1,
    gap: 1,
  },
  eyebrow: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 10,
    letterSpacing: 0.8,
  },
  title: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 15,
  },
  sub: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 12,
  },
  ctaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  ctaText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 12,
  },
});