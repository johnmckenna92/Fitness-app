import { TextStyle } from "react-native";

export const FONT_FAMILY = {
  regular: "PlusJakartaSans_400Regular",
  medium: "PlusJakartaSans_500Medium",
  semibold: "PlusJakartaSans_600SemiBold",
  bold: "PlusJakartaSans_700Bold",
  extrabold: "PlusJakartaSans_800ExtraBold",
} as const;

export const TYPOGRAPHY: Record<string, TextStyle> = {
  display: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.8,
    fontVariant: ["tabular-nums"],
  },
  h1: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.5,
  },
  h2: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 18,
    lineHeight: 24,
    letterSpacing: -0.3,
  },
  cardTitle: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    lineHeight: 20,
  },
  bodyMedium: {
    fontFamily: FONT_FAMILY.medium,
    fontSize: 14,
    lineHeight: 20,
  },
  label: {
    fontFamily: FONT_FAMILY.extrabold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.7,
    textTransform: "uppercase",
  },
  metric: {
    fontFamily: FONT_FAMILY.extrabold,
    fontVariant: ["tabular-nums"],
  },
};

export function scaleTextStyle(style: TextStyle, multiplier: number): TextStyle {
  if (multiplier === 1) return style;
  return {
    ...style,
    ...(typeof style.fontSize === "number" ? { fontSize: Math.round(style.fontSize * multiplier) } : {}),
    ...(typeof style.lineHeight === "number" ? { lineHeight: Math.round(style.lineHeight * multiplier) } : {}),
  };
}
