import { Image } from "expo-image";
import { Dumbbell } from "lucide-react-native";
import React, { useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../ctx/ThemeContext";

export type ExerciseThumbnailSize = "sm" | "md" | "lg" | "preview";

const SIZE_MAP: Record<ExerciseThumbnailSize, { box: number; radius: number; padding: number; icon: number }> = {
  sm: { box: 48, radius: 10, padding: 4, icon: 18 },
  md: { box: 56, radius: 12, padding: 5, icon: 20 },
  lg: { box: 64, radius: 14, padding: 6, icon: 24 },
  preview: { box: 240, radius: 18, padding: 12, icon: 42 },
};

interface ExerciseThumbnailProps {
  uri?: string | null;
  size?: ExerciseThumbnailSize;
  alt?: string;
  onPress?: () => void;
}

export function ExerciseThumbnail({
  uri,
  size = "sm",
  alt,
  onPress,
}: ExerciseThumbnailProps) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);

  const dims = SIZE_MAP[size];
  const trimmedUri = typeof uri === "string" ? uri.trim() : "";
  const hasError = trimmedUri.length > 0 && failedUri === trimmedUri;
  const showImage = trimmedUri.length > 0 && !hasError;

  const boxStyle = [
    styles.box,
    {
      width: dims.box,
      height: dims.box,
      borderRadius: dims.radius,
      padding: dims.padding,
      backgroundColor: colors.surfaceSubtle,
      borderColor: colors.borderSubtle,
    },
  ];

  const inner = (
    <View style={boxStyle}>
      {showImage ? (
        <Image
          source={{ uri: trimmedUri }}
          style={styles.image}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={120}
          accessibilityLabel={alt || "Exercise illustration"}
          onError={() => setFailedUri(trimmedUri)}
        />
      ) : (
        <Dumbbell size={dims.icon} color={colors.textMuted} />
      )}
    </View>
  );

  if (onPress) {
    return (
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={alt ? `View ${alt}` : "View exercise visual"}
      >
        {inner}
      </TouchableOpacity>
    );
  }

  return inner;
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    flexShrink: 0,
  },
  image: {
    width: "100%",
    height: "100%",
  },
});
