import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { UnifiedRecipe } from "../types/recipe";
import { getCombinedTotalTime, getMacrosPerServing, sanitizeRecipeTags } from "../utils/formatters";
import { AppText } from "./ui/AppText";
import { useTheme } from "../ctx/ThemeContext";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const SWIPE_THRESHOLD = SCREEN_WIDTH * 0.28;
const SPRING_CONFIG = { damping: 15, stiffness: 120 };

export interface RecipeSwipeDeckProps {
  recipes: UnifiedRecipe[];
  onSwipeRight: (recipe: UnifiedRecipe) => void;
  onSwipeLeft: (recipe: UnifiedRecipe) => void;
  onAddToProtocol?: (recipe: UnifiedRecipe) => void;
  onDeckEmpty?: () => void;
}

export function RecipeSwipeDeck({
  recipes,
  onSwipeRight,
  onSwipeLeft,
  onAddToProtocol,
  onDeckEmpty,
}: RecipeSwipeDeckProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [currentIndex, setCurrentIndex] = useState(0);
  const hasFiredEmptyRef = useRef(false);
  const isAnimating = useSharedValue(false);

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);

  useEffect(() => {
    hasFiredEmptyRef.current = false;
  }, [recipes]);

  // Silently cache the next 3 images into RAM using Image.prefetch
  useEffect(() => {
    if (!recipes || recipes.length === 0) return;

    const nextBatch = recipes
      .slice(currentIndex + 1, currentIndex + 4)
      .map((r) => r.image_url || (r.images && r.images.length > 0 ? r.images[0] : null))
      .filter((url): url is string => Boolean(url && url.trim().length > 0));

    if (nextBatch.length > 0) {
      Image.prefetch(nextBatch, "memory-disk").catch((err) => {
        console.warn("[RecipeSwipeDeck] Prefetch error:", err);
      });
    }

    if (recipes.length > 0 && currentIndex >= recipes.length && onDeckEmpty && !hasFiredEmptyRef.current) {
      hasFiredEmptyRef.current = true;
      onDeckEmpty();
    }
  }, [currentIndex, recipes, onDeckEmpty]);

  const [prevRecipes, setPrevRecipes] = useState(recipes);
  if (recipes !== prevRecipes) {
    setPrevRecipes(recipes);
    setCurrentIndex(0);
  }

  useLayoutEffect(() => {
    translateX.set(0);
    translateY.set(0);
    isAnimating.set(false);
  }, [currentIndex, recipes, translateX, translateY, isAnimating]);

  const completeSwipe = useCallback(
    (action: "like" | "dislike") => {
      const cur = recipes[currentIndex];
      if (cur) {
        if (action === "like") {
          onSwipeRight(cur);
        } else {
          onSwipeLeft(cur);
        }
      }
      setCurrentIndex((p) => p + 1);
    },
    [currentIndex, recipes, onSwipeRight, onSwipeLeft]
  );

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((event) => {
          if (isAnimating.value) return;
          translateX.set(event.translationX);
          translateY.set(event.translationY);
        })
        .onEnd((event) => {
          if (isAnimating.value) return;
          if (translateX.value > SWIPE_THRESHOLD || event.velocityX > 750) {
            isAnimating.set(true);
            translateX.set(
              withTiming(SCREEN_WIDTH + 150, { duration: 200 }, (finished) => {
                if (finished) {
                  runOnJS(completeSwipe)("like");
                } else {
                  isAnimating.set(false);
                }
              })
            );
          } else if (translateX.value < -SWIPE_THRESHOLD || event.velocityX < -750) {
            isAnimating.set(true);
            translateX.set(
              withTiming(-SCREEN_WIDTH - 150, { duration: 200 }, (finished) => {
                if (finished) {
                  runOnJS(completeSwipe)("dislike");
                } else {
                  isAnimating.set(false);
                }
              })
            );
          } else {
            translateX.set(withSpring(0, SPRING_CONFIG));
            translateY.set(withSpring(0, SPRING_CONFIG));
          }
        }),
    [translateX, translateY, isAnimating, completeSwipe]
  );

  const handleManualAction = (action: "like" | "dislike") => {
    if (isAnimating.value || currentIndex >= recipes.length) return;
    isAnimating.set(true);
    const toX = action === "like" ? SCREEN_WIDTH + 150 : -SCREEN_WIDTH - 150;
    translateX.set(
      withTiming(toX, { duration: 220 }, (finished) => {
        if (finished) {
          runOnJS(completeSwipe)(action);
        } else {
          isAnimating.set(false);
        }
      })
    );
  };

  const topCardAnimatedStyle = useAnimatedStyle(() => {
    const rotate = interpolate(
      translateX.value,
      [-SCREEN_WIDTH * 1.5, 0, SCREEN_WIDTH * 1.5],
      [-22, 0, 22],
      Extrapolation.CLAMP
    );
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { rotate: `${rotate}deg` },
      ],
    };
  });

  const likeOpacityStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateX.value,
      [20, SWIPE_THRESHOLD],
      [0, 1],
      Extrapolation.CLAMP
    ),
  }));

  const dislikeOpacityStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      translateX.value,
      [-SWIPE_THRESHOLD, -20],
      [1, 0],
      Extrapolation.CLAMP
    ),
  }));

  if (!recipes || currentIndex >= recipes.length) return null;
  const visibleCards = recipes.slice(currentIndex, currentIndex + 3);

  return (
    <GestureHandlerRootView style={[styles.deckContainer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
      <View style={styles.cardArea}>
        {visibleCards
          .map((recipe, idx) => {
            const isTop = idx === 0;
            const scale = 1 - idx * 0.04;
            const translateYOffset = idx * 10;

            if (isTop) {
              return (
                <GestureDetector key={String(recipe.id)} gesture={panGesture}>
                  <Animated.View
                    style={[
                      styles.cardContainer,
                      styles.topCard,
                      topCardAnimatedStyle,
                      {
                        zIndex: 10,
                        backgroundColor: colors.card,
                        borderColor: colors.cardBorder,
                      },
                    ]}
                  >
                    <Animated.View style={[styles.badge, styles.likeBadge, { borderColor: colors.primary }, likeOpacityStyle]}>
                      <Text style={[styles.likeBadgeText, { color: colors.primary }]}>LIKE</Text>
                    </Animated.View>
                    <Animated.View style={[styles.badge, styles.dislikeBadge, dislikeOpacityStyle]}>
                      <Text style={styles.dislikeBadgeText}>PASS</Text>
                    </Animated.View>
                    <CardContent recipe={recipe} isBackground={false} />
                  </Animated.View>
                </GestureDetector>
              );
            }

            return (
              <Animated.View
                key={String(recipe.id)}
                style={[
                  styles.cardContainer,
                  styles.bgCard,
                  {
                    transform: [{ scale }, { translateY: translateYOffset }],
                    zIndex: -idx,
                    backgroundColor: colors.card,
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <CardContent recipe={recipe} isBackground={true} />
              </Animated.View>
            );
          })
          .reverse()}
      </View>

      <View style={styles.controlsRow}>
        <TouchableOpacity
          style={[
            styles.actionBtn,
            styles.dislikeBtn,
            { backgroundColor: colors.card, borderColor: colors.destructive },
          ]}
          onPress={() => handleManualAction("dislike")}
        >
          <Ionicons name="close" size={26} color={colors.destructive} />
        </TouchableOpacity>
        {onAddToProtocol && (
          <TouchableOpacity
            style={[styles.addToListBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
            onPress={() => onAddToProtocol(recipes[currentIndex])}
            activeOpacity={0.8}
          >
            <AppText style={[styles.addToListText, { color: colors.primaryText }]}>Add to List</AppText>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[
            styles.actionBtn,
            styles.likeBtn,
            { backgroundColor: colors.card, borderColor: colors.primaryBorder },
          ]}
          onPress={() => handleManualAction("like")}
        >
          <Ionicons name="heart" size={26} color={colors.primary} />
        </TouchableOpacity>
      </View>
    </GestureHandlerRootView>
  );
}

function resolveSecureDeckCover(recipe: UnifiedRecipe): string | null {
  const candidate =
    recipe.image_url ||
    (recipe.images && recipe.images.length > 0 ? recipe.images[0] : null) ||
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

function CardContent({
  recipe,
  isBackground = false,
}: {
  recipe: UnifiedRecipe;
  isBackground?: boolean;
}) {
  const { colors } = useTheme();
  const coverImage = resolveSecureDeckCover(recipe);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const hasImageError = Boolean(coverImage && failedUri === coverImage);
  const rawTags = sanitizeRecipeTags(recipe.tags as unknown[]).slice(0, 3);
  const timeFormatted =
    getCombinedTotalTime(
      recipe.prep_time != null ? String(recipe.prep_time) : null,
      recipe.cook_time != null ? String(recipe.cook_time) : null,
      recipe.total_time != null ? String(recipe.total_time) : null
    ) || "15m";
  const title = recipe.title || recipe.name || "Untitled Meal";
  const { calories, protein, carbs, fats } = getMacrosPerServing(recipe);

  if (isBackground) {
    return (
      <View style={[styles.cardInner, { backgroundColor: colors.card }]}>
        <View style={[styles.imageWrapper, { backgroundColor: colors.surfaceSubtle }]} />
        <View style={[styles.infoBody, { backgroundColor: colors.card }]} />
      </View>
    );
  }

  return (
    <View style={[styles.cardInner, { backgroundColor: colors.card }]}>
      {/* Hardware-Accelerated expo-image bound to recipe.images[0] */}
      <View style={[styles.imageWrapper, { backgroundColor: colors.surfaceSubtle }]}>
        {coverImage && !hasImageError ? (
          <Image
            source={{ uri: coverImage }}
            style={styles.heroImage}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={180}
            priority="high"
            onError={() => {
              if (coverImage) setFailedUri(coverImage);
            }}
          />
        ) : (
          <View style={[styles.fallbackImage, { backgroundColor: colors.surfaceSubtle }]}>
            <Ionicons name="fast-food-outline" size={54} color={colors.textMuted} />
          </View>
        )}

        <View style={styles.imageOverlay}>
          <View style={styles.timeBadge}>
            <Ionicons name="time-outline" size={13} color="#f8fafc" />
            <AppText style={styles.timeText}>{timeFormatted}</AppText>
          </View>
          <View style={[styles.timeBadge, { borderColor: colors.primaryBorder }]}>
            <Ionicons name="flame" size={13} color={colors.primary} />
            <AppText style={[styles.timeText, { color: colors.primary, fontWeight: "800" }]}>
              {protein}g PRO
            </AppText>
          </View>
        </View>
      </View>

      <View style={[styles.infoBody, { backgroundColor: colors.card }]}>
        <AppText style={[styles.recipeTitle, { color: colors.text }]} numberOfLines={2}>
          {title}
        </AppText>

        <View style={[styles.macrosGrid, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <View style={styles.macroCol}>
            <AppText style={[styles.macroNum, { color: colors.text }]}>{calories}</AppText>
            <AppText style={[styles.macroName, { color: colors.textMuted }]}>KCAL/SERV</AppText>
          </View>
          <View style={[styles.macroDivider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.macroCol}>
            <AppText style={[styles.macroNum, { color: colors.primaryText }]}>{protein}g</AppText>
            <AppText style={[styles.macroName, { color: colors.primaryText }]}>PROTEIN</AppText>
          </View>
          <View style={[styles.macroDivider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.macroCol}>
            <AppText style={[styles.macroNum, { color: colors.text }]}>{carbs}g</AppText>
            <AppText style={[styles.macroName, { color: colors.textMuted }]}>CARBS</AppText>
          </View>
          <View style={[styles.macroDivider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.macroCol}>
            <AppText style={[styles.macroNum, { color: colors.text }]}>{fats}g</AppText>
            <AppText style={[styles.macroName, { color: colors.textMuted }]}>FATS</AppText>
          </View>
        </View>

        {rawTags.length > 0 && (
          <View style={styles.tagsContainer}>
            {rawTags.map((tag, idx) => (
              <View key={idx} style={[styles.tagPill, { backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryBorder }]}>
                <AppText style={[styles.tagText, { color: colors.primaryText }]}>#{tag}</AppText>
              </View>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  deckContainer: {
    flex: 1,
    width: "100%",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cardArea: {
    flex: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  cardContainer: {
    position: "absolute",
    width: SCREEN_WIDTH - 28,
    height: "92%",
    maxHeight: 480,
    borderRadius: 20,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 14,
    elevation: 10,
    overflow: "hidden",
  },
  topCard: { zIndex: 10 },
  bgCard: { zIndex: 1 },
  cardInner: { flex: 1 },
  imageWrapper: { width: "100%", height: 260, backgroundColor: "#1A1A1A", position: "relative" },
  heroImage: {
    width: "100%",
    height: "100%",
    borderRadius: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  fallbackImage: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1A1A1A",
    borderRadius: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  imageOverlay: { position: "absolute", bottom: 12, left: 12, right: 12, flexDirection: "row", gap: 8 },
  timeBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(2, 6, 23, 0.8)",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  proteinBadge: {},
  timeText: { color: "#f8fafc", fontSize: 12, fontWeight: "700" },
  infoBody: { flex: 1, padding: 16, justifyContent: "space-between" },
  recipeTitle: { fontSize: 18, fontWeight: "800", letterSpacing: -0.3, lineHeight: 23 },
  macrosGrid: {
    flexDirection: "row",
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "space-around",
    borderWidth: 1,
  },
  macroCol: { alignItems: "center", flex: 1 },
  macroDivider: { width: 1, height: 24 },
  macroNum: { fontSize: 14, fontWeight: "800" },
  macroName: { fontSize: 9, fontWeight: "700", marginTop: 2, letterSpacing: 0.5 },
  tagsContainer: { flexDirection: "row", gap: 6, flexWrap: "wrap", marginTop: 4 },
  tagPill: { paddingVertical: 3, paddingHorizontal: 8, borderRadius: 6 },
  tagText: { fontSize: 11, fontWeight: "600" },
  badge: {
    position: "absolute",
    top: 24,
    zIndex: 99,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 3,
  },
  likeBadge: {
    left: 24,
    backgroundColor: "rgba(2, 6, 23, 0.85)",
    transform: [{ rotate: "-15deg" }],
  },
  likeBadgeText: { fontSize: 20, fontWeight: "900", letterSpacing: 1.5 },
  dislikeBadge: {
    right: 24,
    borderColor: "#f43f5e",
    backgroundColor: "rgba(2, 6, 23, 0.85)",
    transform: [{ rotate: "15deg" }],
  },
  dislikeBadgeText: { color: "#f43f5e", fontSize: 20, fontWeight: "900", letterSpacing: 1.5 },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingTop: 8,
    paddingBottom: 8,
    zIndex: 20,
  },
  actionBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#171717",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  dislikeBtn: { borderColor: "rgba(244, 63, 94, 0.4)" },
  protocolBtn: { width: 48, height: 48, borderRadius: 24 },
  addToListBtn: {
    height: 48,
    paddingHorizontal: 16,
    borderRadius: 24,
    borderWidth: 1.5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  addToListText: {
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 0.5,
  },
  likeBtn: {},
});

