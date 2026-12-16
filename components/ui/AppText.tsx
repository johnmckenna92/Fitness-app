import React from "react";
import { PixelRatio, StyleSheet, Text, TextProps, TextStyle } from "react-native";
import { useTheme } from "../../ctx/ThemeContext";

export function computeSafeMaxFontScale(textScaleMultiplier: number): number {
  const osScale = PixelRatio.getFontScale() || 1;
  // Cap combined OS * in-app scale at ~1.45 to prevent button/row clipping
  const maxCombined = 1.45;
  const allowedOsMultiplier = Math.max(1.0, maxCombined / Math.max(1, textScaleMultiplier) / Math.max(1, osScale > 1 ? 1 : 1));
  return Math.min(1.25, Math.max(1.0, allowedOsMultiplier));
}

export function AppText({ style, maxFontSizeMultiplier, ...rest }: TextProps) {
  const { textScaleMultiplier } = useTheme();

  const scaledStyle: TextStyle | undefined = React.useMemo(() => {
    if (textScaleMultiplier === 1) return style as TextStyle | undefined;
    const flat = StyleSheet.flatten(style) || {};
    const baseSize = typeof flat.fontSize === "number" ? flat.fontSize : 14;
    const nextSize = Math.round(baseSize * textScaleMultiplier);
    const nextLineHeight =
      typeof flat.lineHeight === "number"
        ? Math.round(flat.lineHeight * textScaleMultiplier)
        : undefined;
    return {
      ...flat,
      fontSize: nextSize,
      ...(nextLineHeight !== undefined ? { lineHeight: nextLineHeight } : {}),
    };
  }, [style, textScaleMultiplier]);

  const safeMax = maxFontSizeMultiplier ?? computeSafeMaxFontScale(textScaleMultiplier);

  return <Text {...rest} maxFontSizeMultiplier={safeMax} style={scaledStyle} />;
}
