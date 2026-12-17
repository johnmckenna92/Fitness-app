import React, { useMemo } from "react";
import { StyleSheet, View, ViewStyle } from "react-native";
import Markdown from "react-native-markdown-display";
import { FONT_FAMILY } from "../constants/Typography";
import { useTheme } from "../ctx/ThemeContext";

interface FormattedMarkdownProps {
  children: string;
  style?: ViewStyle;
  compact?: boolean;
}

export function FormattedMarkdown({ children, style, compact = false }: FormattedMarkdownProps) {
  const { colors, scaledFont } = useTheme();

  const markdownStyles = useMemo(() => {
    const bodySize = scaledFont(15);
    const bodyLineHeight = Math.round(bodySize * 1.48);

    return StyleSheet.create({
      body: {
        color: colors.text,
        fontFamily: FONT_FAMILY.regular,
        fontSize: bodySize,
        lineHeight: bodyLineHeight,
      },
      heading1: {
        color: colors.primaryText,
        fontFamily: FONT_FAMILY.extrabold,
        fontSize: scaledFont(20),
        marginTop: compact ? 8 : 16,
        marginBottom: compact ? 4 : 8,
        letterSpacing: -0.3,
      },
      heading2: {
        color: colors.primaryText,
        fontFamily: FONT_FAMILY.bold,
        fontSize: scaledFont(17),
        marginTop: compact ? 8 : 14,
        marginBottom: compact ? 4 : 6,
        letterSpacing: -0.2,
      },
      heading3: {
        color: colors.primaryText,
        fontFamily: FONT_FAMILY.bold,
        fontSize: scaledFont(15),
        marginTop: compact ? 6 : 12,
        marginBottom: compact ? 3 : 6,
      },
      paragraph: {
        color: colors.text,
        fontFamily: FONT_FAMILY.regular,
        marginTop: compact ? 2 : 4,
        marginBottom: compact ? 6 : 8,
        lineHeight: bodyLineHeight,
      },
      text: {
        color: colors.text,
      },
      strong: {
        color: colors.text,
        fontFamily: FONT_FAMILY.extrabold,
        fontWeight: "800",
      },
      em: {
        color: colors.textSecondary,
        fontStyle: "italic",
      },
      bullet_list: {
        marginVertical: compact ? 2 : 4,
      },
      bullet_list_icon: {
        color: colors.primaryText,
        marginLeft: 2,
        marginRight: 8,
      },
      bullet_list_content: {
        flex: 1,
        color: colors.text,
      },
      ordered_list: {
        marginVertical: compact ? 2 : 4,
      },
      ordered_list_icon: {
        color: colors.primaryText,
        marginLeft: 2,
        marginRight: 8,
      },
      list_item: {
        flexDirection: "row",
        justifyContent: "flex-start",
        marginVertical: compact ? 2 : 3,
      },
      code_inline: {
        backgroundColor: colors.surfaceSubtle,
        color: colors.primaryText,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        fontSize: scaledFont(13),
      },
      code_block: {
        backgroundColor: colors.surfaceSubtle,
        borderColor: colors.cardBorder,
        borderWidth: 1,
        borderRadius: 10,
        padding: 12,
        color: colors.text,
        marginVertical: 8,
      },
      fence: {
        backgroundColor: colors.surfaceSubtle,
        borderColor: colors.cardBorder,
        borderWidth: 1,
        borderRadius: 10,
        padding: 12,
        color: colors.text,
        marginVertical: 8,
      },
      blockquote: {
        backgroundColor: colors.surfaceSubtle,
        borderLeftColor: colors.primary,
        borderLeftWidth: 4,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 4,
        marginVertical: 8,
      },
      hr: {
        backgroundColor: colors.borderSubtle,
        height: 1,
        marginVertical: 12,
      },
      table: {
        borderWidth: 1,
        borderColor: colors.borderSubtle,
        borderRadius: 8,
        marginVertical: 8,
        overflow: "hidden",
      },
      th: {
        backgroundColor: colors.surfaceSubtle,
        padding: 8,
        color: colors.primaryText,
        fontWeight: "bold",
      },
      td: {
        padding: 8,
        borderColor: colors.borderSubtle,
        color: colors.text,
      },
      link: {
        color: colors.primaryText,
        textDecorationLine: "underline",
      },
    });
  }, [colors, scaledFont, compact]);

  if (!children || typeof children !== "string") {
    return null;
  }

  return (
    <View style={style}>
      <Markdown style={markdownStyles}>{children}</Markdown>
    </View>
  );
}
