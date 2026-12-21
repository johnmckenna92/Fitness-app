import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '../../ctx/ThemeContext';
import { FONT_FAMILY } from '../../constants/Typography';
import { AppText } from './AppText';

export interface MacroStackLogoProps {
  variant?: 'mark' | 'wordmark' | 'stacked';
  size?: 'sm' | 'md' | 'lg';
  tone?: 'theme' | 'light' | 'dark';
}

const SIZE_MAP = {
  sm: { icon: 24, font: 16, gap: 8 },
  md: { icon: 34, font: 20, gap: 10 },
  lg: { icon: 48, font: 24, gap: 12 },
} as const;

const ARC_1 = 'M 59.43 12.16 A 39 39 0 0 1 87.49 60.75';
const ARC_2 = 'M 78.05 77.09 A 39 39 0 0 1 21.95 77.09';
const ARC_3 = 'M 12.51 60.75 A 39 39 0 0 1 40.57 12.16';
const BOWL =
  'M 27.5 41 H 72.5 C 73.9 41 75 42.1 74.9 43.5 C 74.0 53.8 68.2 61.5 60.5 64.4 L 60.0 65.8 C 59.7 66.5 59.0 67.0 58.2 67.0 H 41.8 C 41.0 67.0 40.3 66.5 40.0 65.8 L 39.5 64.4 C 31.8 61.5 26.0 53.8 25.1 43.5 C 25.0 42.1 26.1 41 27.5 41 Z';

export function MacroStackLogo({ variant = 'wordmark', size = 'md', tone = 'theme' }: MacroStackLogoProps) {
  const { colors, isDark } = useTheme();
  const dims = SIZE_MAP[size];
  const isLightOnDark = tone === 'light';
  const isDarkOnLight = tone === 'dark';
  const primaryInk = isLightOnDark ? '#FFFFFF' : isDarkOnLight ? '#09090B' : colors.text;
  const arc2Color = '#059669';
  const arc3Color = isLightOnDark || (!isDarkOnLight && isDark) ? '#10B981' : '#059669';

  const mark = (
    <Svg width={dims.icon} height={dims.icon} viewBox="0 0 100 100" accessibilityLabel="MacroStack logo">
      <Path d={ARC_1} fill="none" stroke={primaryInk} strokeWidth={9.5} strokeLinecap="round" />
      <Path d={ARC_2} fill="none" stroke={arc2Color} strokeWidth={9.5} strokeLinecap="round" />
      <Path d={ARC_3} fill="none" stroke={arc3Color} strokeWidth={9.5} strokeLinecap="round" />
      <Path d={BOWL} fill={primaryInk} />
    </Svg>
  );

  if (variant === 'mark') {
    return mark;
  }

  return (
    <View
      style={[
        variant === 'stacked' ? styles.stacked : styles.row,
        { gap: dims.gap },
      ]}
    >
      {mark}
      <AppText
        style={[
          styles.wordmark,
          {
            color: primaryInk,
            fontSize: dims.font,
            lineHeight: Math.round(dims.font * 1.2),
          },
        ]}
      >
        MacroStack
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stacked: {
    flexDirection: 'column',
    alignItems: 'center',
  },
  wordmark: {
    fontFamily: FONT_FAMILY.extrabold,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
});
