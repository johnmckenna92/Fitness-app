import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import React, { memo } from "react";
import {
  ActivityIndicator,
  Dimensions,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useTheme } from "../ctx/ThemeContext";
import { getStackAssetForTags } from "../constants/stackCatalogue";
import { Recipe } from "../types/database";
import { getCombinedTotalTime, getMacrosPerServing } from "../utils/formatters";
import { AppText } from "./ui/AppText";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const TOTAL_PADDING = 32;
const ITEM_WIDTH = SCREEN_WIDTH - TOTAL_PADDING;

export interface RecipeCatalogProps {
  recipes: Recipe[];
  onAddToProtocol: (recipe: Recipe) => void;
  bookmarkedIds?: Set<string>;
  onToggleBookmark?: (recipe: Recipe) => void;
  hasStackPlannerAccess?: boolean;
  isActiveTrainerLinked?: boolean;
  onEndReached?: () => void;
  isFetchingMore?: boolean;
  ListHeaderComponent?: React.JSX.Element | undefined;
  ListEmptyComponent?: React.JSX.Element | undefined;
  refreshing?: boolean;
  onRefresh?: () => void;
  refreshControl?: React.ReactElement;
}

const RecipeGridItem = memo(function RecipeGridItem({
  recipe,
  onAddToProtocol,
  isBookmarked,
  onToggleBookmark,
  hasStackPlannerAccess = true,
  isActiveTrainerLinked = false,
}: {
  recipe: Recipe;
  onAddToProtocol: (recipe: Recipe) => void;
  isBookmarked: boolean;
  onToggleBookmark?: (recipe: Recipe) => void;
  hasStackPlannerAccess?: boolean;
  isActiveTrainerLinked?: boolean;
}) {
  const { colors, isDark } = useTheme();
  const isStack =
    Array.isArray(recipe.tags) &&
    recipe.tags.some((t) => String(t).toLowerCase() === "macrostack_stack");
  const rawCover = recipe.images && recipe.images.length > 0 ? recipe.images[0] : recipe.image_url;
  const coverImage = typeof rawCover === "string" && rawCover.trim().length > 0 ? rawCover.trim() : null;
  const timeFormatted = getCombinedTotalTime(recipe.prep_time, recipe.cook_time, recipe.total_time);
  const { calories, protein, carbs, fats } = getMacrosPerServing(recipe);
  const actionTextColor = colors.onPrimary;
  const scrimForeground = isDark ? colors.text : colors.onPrimary;

  if (isStack) {
    const stackArchTag = (recipe.tags || []).find((t) => String(t).startsWith("stack_"));
    const stackStyleLabel = stackArchTag
      ? String(stackArchTag)
          .replace("stack_", "")
          .replace(/_/g, " ")
          .toUpperCase()
      : "CUSTOM STACK";
    const stackAsset = getStackAssetForTags(recipe.tags);
    const showProLockOnPlanner = !hasStackPlannerAccess && !isActiveTrainerLinked;
    const isCoachLockedPlanner = !hasStackPlannerAccess && isActiveTrainerLinked;
    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: colors.cardBorder,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push(`/build-stack?stackId=${encodeURIComponent(String(recipe.id))}` as any)}
          style={styles.cardContent}
        >
          <View style={styles.stackTopRow}>
            <View style={[styles.stackThumbWrap, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Image
                source={stackAsset}
                style={styles.stackThumb}
                contentFit="contain"
                cachePolicy="memory"
              />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.stackHeaderRow}>
                <View
                  style={[
                    styles.stackBadge,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
                  ]}
                >
                  <Ionicons name="layers-outline" size={12} color={colors.primaryText} />
                  <AppText style={[styles.stackBadgeText, { color: colors.primaryText }]}>
                    {stackStyleLabel}
                  </AppText>
                </View>
                <AppText style={[styles.stackOpenHint, { color: colors.primaryText }]}>
                  Edit Stack
                </AppText>
              </View>

              <AppText style={[styles.title, { color: colors.text, marginBottom: 4 }]} numberOfLines={2}>
                {recipe.title}
              </AppText>

              <AppText
                style={[
                  styles.stackMacrosLine,
                  { color: colors.textSecondary, fontVariant: ["tabular-nums"] },
                ]}
                numberOfLines={1}
              >
                {calories} kcal · {protein}g P · {carbs}g C · {fats}g F
              </AppText>
            </View>
          </View>

          {!isCoachLockedPlanner && (
            <View style={[styles.bottomRow, { marginTop: 12 }]}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: hasStackPlannerAccess
                      ? (colors.tint || colors.primary)
                      : colors.surfaceSubtle,
                    borderWidth: hasStackPlannerAccess ? 0 : 1,
                    borderColor: colors.borderSubtle,
                    flex: 1,
                  },
                ]}
                activeOpacity={0.8}
                onPress={() => onAddToProtocol(recipe)}
              >
                <Ionicons
                  name={showProLockOnPlanner ? "lock-closed-outline" : "calendar-outline"}
                  size={15}
                  color={hasStackPlannerAccess ? actionTextColor : colors.textSecondary}
                />
                <AppText
                  style={[
                    styles.actionBtnText,
                    { color: hasStackPlannerAccess ? actionTextColor : colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  Add to Planner
                </AppText>
                {showProLockOnPlanner ? (
                  <View style={[styles.inlineProTag, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                    <AppText style={[styles.inlineProTagText, { color: colors.primaryText }]}>PRO</AppText>
                  </View>
                ) : null}
              </TouchableOpacity>
            </View>
          )}
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.cardBorder,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => router.push(`/recipe/${recipe.id}` as any)}
      >
        <View style={[styles.imageContainer, { backgroundColor: colors.surfaceSubtle }]}>
          {coverImage ? (
            <Image
              source={{ uri: coverImage }}
              style={styles.thumbnail}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
            />
          ) : (
            <View style={[styles.fallbackThumb, { backgroundColor: colors.surfaceSubtle }]}>
              <Ionicons name="restaurant-outline" size={40} color={colors.textMuted} />
            </View>
          )}

          {onToggleBookmark && (
            <TouchableOpacity
              onPress={(e) => {
                e.stopPropagation();
                onToggleBookmark(recipe);
              }}
              activeOpacity={0.8}
              style={styles.bookmarkBtn}
              accessibilityLabel={isBookmarked ? "Remove bookmark" : "Bookmark recipe"}
            >
              <Ionicons
                name={isBookmarked ? "bookmark" : "bookmark-outline"}
                size={18}
                color={isBookmarked ? colors.primary : scrimForeground}
              />
            </TouchableOpacity>
          )}

          {Boolean(timeFormatted) && (
            <View style={styles.cookTimeTag}>
              <Ionicons name="time-outline" size={12} color={scrimForeground} />
              <AppText style={[styles.cookTimeTagText, { color: scrimForeground }]}>{timeFormatted}</AppText>
            </View>
          )}

          {(() => {
            const displayMatchPct =
              typeof recipe.matchScore === "number" && recipe.matchScore > 0
                ? Math.round(recipe.matchScore)
                : typeof recipe.similarity === "number" && recipe.similarity > 0
                ? Math.round(recipe.similarity * 100)
                : 0;
            return displayMatchPct > 0 ? (
              <View style={[styles.cookTimeTag, { right: 8, left: undefined, backgroundColor: colors.primary }]}>
                <Ionicons name="checkmark-circle-outline" size={11} color={colors.onPrimary} />
                <AppText style={[styles.cookTimeTagText, { color: colors.onPrimary, fontWeight: "800", marginLeft: 3 }]}>
                  {displayMatchPct}% Match
                </AppText>
              </View>
            ) : null;
          })()}
        </View>

        <View style={styles.cardContent}>
          {recipe.is_coach_curated ? (
            <View style={{ alignSelf: "flex-start", backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, marginBottom: 4 }}>
              <AppText style={{ fontSize: 10, fontWeight: "700", color: colors.primaryText }}>Coach Pick</AppText>
            </View>
          ) : null}
          <AppText style={[styles.title, { color: colors.text }]} numberOfLines={2}>
            {recipe.title}
          </AppText>

          <View style={styles.bottomRow}>
            <View style={styles.macroRow}>
              <View
                style={[
                  styles.macroPill,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <AppText style={[styles.macroVal, { color: colors.text }]} numberOfLines={1}>{calories}</AppText>
                <AppText style={[styles.macroLbl, { color: colors.textMuted }]} numberOfLines={1}>KCAL / SERV</AppText>
              </View>
              <View
                style={[
                  styles.macroPill,
                  styles.proteinPill,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primaryBorder,
                  },
                ]}
              >
                <AppText style={[styles.macroVal, { color: colors.primaryText }]} numberOfLines={1}>{protein}g</AppText>
                <AppText style={[styles.macroLbl, { color: colors.primaryText }]} numberOfLines={1}>PRO</AppText>
              </View>
            </View>

            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: colors.tint || colors.primary }]}
              activeOpacity={0.8}
              onPress={() => onAddToProtocol(recipe)}
            >
              <Ionicons name="calendar-outline" size={15} color={actionTextColor} />
              <AppText style={[styles.actionBtnText, { color: actionTextColor }]} numberOfLines={1}>
                Add to Planner
              </AppText>
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    </View>
  );
});

export function RecipeCatalog({
  recipes,
  onAddToProtocol,
  bookmarkedIds,
  onToggleBookmark,
  hasStackPlannerAccess = true,
  isActiveTrainerLinked = false,
  onEndReached,
  isFetchingMore = false,
  ListHeaderComponent,
  ListEmptyComponent,
  refreshing = false,
  onRefresh,
  refreshControl,
}: RecipeCatalogProps) {
  const { colors } = useTheme();
  const themeAccent = colors.tint || colors.primary;

  const resolvedRefreshControl =
    refreshControl ??
    (onRefresh ? (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={onRefresh}
        tintColor={themeAccent}
        colors={[themeAccent]}
      />
    ) : undefined);

  return (
    <FlatList
      data={recipes}
      keyExtractor={(item) => String(item.id)}
      numColumns={1}
      renderItem={({ item }) => (
        <RecipeGridItem
          recipe={item}
          onAddToProtocol={onAddToProtocol}
          isBookmarked={Boolean(bookmarkedIds?.has(String(item.id)))}
          onToggleBookmark={onToggleBookmark}
          hasStackPlannerAccess={hasStackPlannerAccess}
          isActiveTrainerLinked={isActiveTrainerLinked}
        />
      )}
      contentContainerStyle={[
        styles.listContainer,
        recipes.length === 0 && styles.emptyListContainer,
      ]}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      initialNumToRender={6}
      maxToRenderPerBatch={8}
      windowSize={5}
      removeClippedSubviews={Platform.OS !== "web"}
      showsVerticalScrollIndicator={false}
      refreshControl={resolvedRefreshControl}
      ListHeaderComponent={ListHeaderComponent ?? undefined}
      ListEmptyComponent={ListEmptyComponent ?? undefined}
      ListFooterComponent={
        isFetchingMore ? (
          <View style={styles.footerLoader}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  listContainer: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 40 },
  emptyListContainer: { flexGrow: 1, justifyContent: "center" },
  card: {
    width: ITEM_WIDTH,
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  imageContainer: { width: "100%", height: 190, position: "relative" },
  thumbnail: { width: "100%", height: "100%" },
  fallbackThumb: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  cookTimeTag: {
    position: "absolute",
    bottom: 10,
    left: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(2, 6, 23, 0.75)",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  bookmarkBtn: {
    position: "absolute",
    top: 10,
    right: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(2, 6, 23, 0.72)",
    alignItems: "center",
    justifyContent: "center",
  },
  cookTimeTagText: { fontSize: 11, fontWeight: "700" },
  cardContent: { padding: 16 },
  title: {
    fontSize: 16,
    fontWeight: "800",
    lineHeight: 22,
    marginBottom: 12,
  },
  bottomRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  macroRow: { flexDirection: "row", gap: 8, flex: 1, minWidth: 160 },
  macroPill: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    borderWidth: 1,
    flex: 1,
  },
  macroVal: { fontSize: 13, fontWeight: "800" },
  macroLbl: { fontSize: 8.5, fontWeight: "700", marginTop: 2, letterSpacing: 0.3 },
  proteinPill: {},
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    flexShrink: 0,
  },
  actionBtnText: { fontSize: 12, fontWeight: "800", letterSpacing: 0.3 },
  footerLoader: { paddingVertical: 20, alignItems: "center" },
  stackHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  stackTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  stackThumbWrap: {
    width: 64,
    height: 64,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
  },
  stackThumb: {
    width: "100%",
    height: "100%",
  },
  inlineProTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    borderWidth: 1,
    marginLeft: 2,
  },
  inlineProTagText: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  stackBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  stackBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  stackOpenHint: {
    fontSize: 12,
    fontWeight: "700",
  },
  stackMacrosLine: {
    fontSize: 13,
    fontWeight: "600",
  },
});
