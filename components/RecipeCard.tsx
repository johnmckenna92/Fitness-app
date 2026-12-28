import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import React, { useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useTheme } from "../ctx/ThemeContext";
import { Recipe } from "../types/database";
import { getCombinedTotalTime, getMacrosPerServing } from "../utils/formatters";
import { AppText } from "./ui/AppText";

interface RecipeCardProps {
  recipe: Recipe;
  onAddToProtocol: (recipe: Recipe) => void;
  isBookmarked?: boolean;
  onToggleBookmark?: (recipe: Recipe) => void;
}

function resolveSecureCover(recipe: Recipe): string | null {
  const candidate =
    (recipe.images && recipe.images.length > 0 ? recipe.images[0] : null) ||
    recipe.image_url ||
    (recipe as any).recipe_image ||
    (recipe as any).recipe_images?.recipe_image;

  let urlStr: string | null = null;
  if (typeof candidate === "string") {
    urlStr = candidate;
  } else if (candidate && typeof candidate === "object") {
    urlStr = candidate.image_url || candidate.url || candidate.value || null;
  }

  if (!urlStr) return null;
  const trimmed = urlStr.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  if (trimmed.startsWith("//")) return "https:" + trimmed;
  return trimmed;
}

export function RecipeCard({
  recipe,
  onAddToProtocol,
  isBookmarked = false,
  onToggleBookmark,
}: RecipeCardProps) {
  const { colors } = useTheme();
  const { calories, protein } = getMacrosPerServing(recipe);
  const coverImage = resolveSecureCover(recipe);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const hasImageError = Boolean(coverImage && failedUri === coverImage);
  const timeFormatted = getCombinedTotalTime(recipe.prep_time, recipe.cook_time, recipe.total_time);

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
          {coverImage && !hasImageError ? (
            <Image
              source={{ uri: coverImage }}
              style={styles.thumbnail}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={150}
              onError={() => {
                if (coverImage) setFailedUri(coverImage);
              }}
            />
          ) : (
            <View style={[styles.fallbackThumb, { backgroundColor: colors.surfaceSubtle }]}>
              <Ionicons name="fast-food-outline" size={40} color={colors.textMuted} />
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
                color={isBookmarked ? colors.primary : colors.onPrimary}
              />
            </TouchableOpacity>
          )}

          {Boolean(timeFormatted) && (
            <View style={styles.cookTimeTag}>
              <Ionicons name="time-outline" size={12} color={colors.onPrimary} />
              <AppText style={[styles.cookTimeTagText, { color: colors.onPrimary }]}>{timeFormatted}</AppText>
            </View>
          )}

          {typeof recipe.similarity === "number" && recipe.similarity > 0 && (
            <View style={[styles.cookTimeTag, { right: 10, left: undefined, backgroundColor: colors.primary }]}>
              <Ionicons name="checkmark-circle-outline" size={11} color={colors.onPrimary} />
              <AppText style={[styles.cookTimeTagText, { color: colors.onPrimary }]}>
                {Math.round(recipe.similarity * 100)}% Match
              </AppText>
            </View>
          )}
        </View>

        <View style={styles.cardContent}>
          {recipe.is_coach_curated ? (
            <View
              style={{
                alignSelf: "flex-start",
                backgroundColor: colors.primarySoft,
                borderColor: colors.primaryBorder,
                borderWidth: 1,
                borderRadius: 999,
                paddingHorizontal: 8,
                paddingVertical: 2,
                marginBottom: 4,
              }}
            >
              <AppText style={{ fontSize: 10, fontWeight: "700", color: colors.primaryText }}>
                Coach Pick
              </AppText>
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
              style={[styles.actionBtn, { backgroundColor: colors.primary }]}
              activeOpacity={0.8}
              onPress={() => onAddToProtocol(recipe)}
            >
              <AppText style={[styles.actionBtnText, { color: colors.onPrimary }]} numberOfLines={1}>
                Add
              </AppText>
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },
  imageContainer: {
    width: "100%",
    height: 156,
    position: "relative",
  },
  thumbnail: {
    width: "100%",
    height: "100%",
  },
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
  cookTimeTagText: {
    fontSize: 11,
    fontWeight: "700",
  },
  cardContent: {
    padding: 12,
  },
  title: {
    fontSize: 15.5,
    fontWeight: "800",
    lineHeight: 21,
    marginBottom: 10,
  },
  bottomRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  macroRow: {
    flexDirection: "row",
    gap: 8,
    flex: 1,
    minWidth: 160,
  },
  macroPill: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    borderWidth: 1,
    flex: 1,
  },
  macroVal: {
    fontSize: 13,
    fontWeight: "800",
  },
  macroLbl: {
    fontSize: 8.5,
    fontWeight: "700",
    marginTop: 2,
    letterSpacing: 0.3,
  },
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
  actionBtnText: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
});
