import { useCallback } from "react";
import { TextStyle } from "react-native";
import { useTheme } from "../ctx/ThemeContext";
import { computeSafeMaxFontScale } from "../components/ui/AppText";

export function useScaledTypography() {
  const { textScaleMultiplier, scaledFont } = useTheme();
  const maxFontSizeMultiplier = computeSafeMaxFontScale(textScaleMultiplier);

  const scaleStyle = useCallback(
    (style: TextStyle): TextStyle => {
      if (textScaleMultiplier === 1) return style;
      return {
        ...style,
        ...(typeof style.fontSize === "number"
          ? { fontSize: Math.round(style.fontSize * textScaleMultiplier) }
          : {}),
        ...(typeof style.lineHeight === "number"
          ? { lineHeight: Math.round(style.lineHeight * textScaleMultiplier) }
          : {}),
      };
    },
    [textScaleMultiplier]
  );

  return {
    textScaleMultiplier,
    scaledFont,
    scaleStyle,
    maxFontSizeMultiplier,
  };
}
