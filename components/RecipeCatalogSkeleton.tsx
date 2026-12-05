import React, { useEffect, useState } from "react";
import { Animated, Dimensions, ScrollView, StyleSheet, View } from "react-native";
import { useTheme } from "../ctx/ThemeContext";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
const TOTAL_PADDING = 32;
const ITEM_WIDTH = SCREEN_WIDTH - TOTAL_PADDING;

export function RecipeCardSkeleton() {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.3));

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.7,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.3,
          duration: 800,
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [opacity]);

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
      <Animated.View
        style={[
          styles.imagePlaceholder,
          { backgroundColor: colors.surfaceSubtle, opacity },
        ]}
      />
      <View style={styles.cardContent}>
        <Animated.View
          style={[
            styles.titleLine,
            { backgroundColor: colors.surfaceSubtle, opacity },
          ]}
        />
        <Animated.View
          style={[
            styles.titleLineShort,
            { backgroundColor: colors.surfaceSubtle, opacity },
          ]}
        />
        <View style={styles.bottomRow}>
          <View style={styles.macroRow}>
            <Animated.View
              style={[
                styles.pill,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  opacity,
                },
              ]}
            />
            <Animated.View
              style={[
                styles.pill,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.borderSubtle,
                  opacity,
                },
              ]}
            />
          </View>
          <Animated.View
            style={[
              styles.button,
              { backgroundColor: colors.surfaceSubtle, opacity },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

export function RecipeCatalogSkeleton({ count = 4 }: { count?: number }) {
  return (
    <ScrollView contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
      {Array.from({ length: count }).map((_, i) => (
        <RecipeCardSkeleton key={i} />
      ))}
    </ScrollView>
  );
}

export function RecipeSwipeSkeleton() {
  const { colors } = useTheme();
  const [opacity] = useState(() => new Animated.Value(0.3));

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.7,
          duration: 800,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.3,
          duration: 800,
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [opacity]);

  return (
    <View style={styles.swipeContainer}>
      <View
        style={[
          styles.swipeCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.cardBorder || colors.surfaceSubtle,
          },
        ]}
      >
        <Animated.View
          style={[
            styles.swipeHero,
            { backgroundColor: colors.surfaceSubtle, opacity },
          ]}
        />
        <View style={styles.swipeBody}>
          <Animated.View
            style={[
              styles.swipeTitle,
              { backgroundColor: colors.surfaceSubtle, opacity },
            ]}
          />
          <Animated.View
            style={[
              styles.swipeTitleShort,
              { backgroundColor: colors.surfaceSubtle, opacity },
            ]}
          />
          <View style={styles.swipeMacros}>
            <Animated.View
              style={[
                styles.swipeMacroBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder || colors.surfaceSubtle,
                  opacity,
                },
              ]}
            />
            <Animated.View
              style={[
                styles.swipeMacroBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder || colors.surfaceSubtle,
                  opacity,
                },
              ]}
            />
            <Animated.View
              style={[
                styles.swipeMacroBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder || colors.surfaceSubtle,
                  opacity,
                },
              ]}
            />
            <Animated.View
              style={[
                styles.swipeMacroBox,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.cardBorder || colors.surfaceSubtle,
                  opacity,
                },
              ]}
            />
          </View>
          <Animated.View
            style={[
              styles.swipeIngBox,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.cardBorder || colors.surfaceSubtle,
                opacity,
              },
            ]}
          />
        </View>
        <View
          style={[
            styles.swipeActions,
            { borderTopColor: colors.cardBorder || colors.surfaceSubtle },
          ]}
        >
          <Animated.View
            style={[
              styles.swipeActionBtn,
              { backgroundColor: colors.surfaceSubtle, opacity },
            ]}
          />
          <Animated.View
            style={[
              styles.swipeActionBtn,
              { backgroundColor: colors.surfaceSubtle, opacity },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
  },
  card: {
    width: ITEM_WIDTH,
    backgroundColor: "#171717",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#262626",
    marginBottom: 16,
    overflow: "hidden",
  },
  imagePlaceholder: {
    width: "100%",
    height: 190,
    backgroundColor: "#262626",
  },
  cardContent: {
    padding: 14,
  },
  titleLine: {
    height: 16,
    backgroundColor: "#262626",
    borderRadius: 4,
    width: "80%",
    marginBottom: 8,
  },
  titleLineShort: {
    height: 16,
    backgroundColor: "#262626",
    borderRadius: 4,
    width: "50%",
    marginBottom: 14,
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  macroRow: {
    flexDirection: "row",
    gap: 8,
    flex: 1,
  },
  pill: {
    flex: 1,
    height: 38,
    backgroundColor: "#0a0a0a",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#262626",
  },
  button: {
    width: 110,
    height: 38,
    backgroundColor: "#262626",
    borderRadius: 10,
  },
  swipeContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    paddingTop: 24,
  },
  swipeCard: {
    width: "100%",
    maxWidth: 380,
    height: "92%",
    backgroundColor: "#171717",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#262626",
    overflow: "hidden",
    justifyContent: "space-between",
  },
  swipeHero: {
    height: 160,
    backgroundColor: "#0a0a0a",
  },
  swipeBody: {
    padding: 16,
    gap: 12,
  },
  swipeTitle: {
    height: 22,
    backgroundColor: "#262626",
    borderRadius: 6,
    width: "80%",
  },
  swipeTitleShort: {
    height: 22,
    backgroundColor: "#262626",
    borderRadius: 6,
    width: "50%",
  },
  swipeMacros: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  swipeMacroBox: {
    flex: 1,
    height: 48,
    backgroundColor: "#0a0a0a",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#262626",
  },
  swipeIngBox: {
    height: 50,
    backgroundColor: "#0a0a0a",
    borderRadius: 10,
    marginTop: 8,
  },
  swipeActions: {
    flexDirection: "row",
    justifyContent: "center",
    padding: 16,
    gap: 24,
    borderTopWidth: 1,
    borderTopColor: "#262626",
  },
  swipeActionBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: "#262626",
  },
});
