import React, { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../../ctx/ThemeContext";

const AnimatedPath = Animated.createAnimatedComponent(Path);

const CHECK_PATH = "M14 27.5 L23 36.5 L39 18.5";
const PATH_LENGTH = 44;

type TickListener = () => void;
const listeners = new Set<TickListener>();

export function triggerSaveTick(): void {
  try {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  } catch {
    // Ignore haptic errors on unsupported devices
  }
  listeners.forEach((fn) => fn());
}

export function SaveTickOverlay() {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);

  const opacity = useSharedValue(0);
  const translateY = useSharedValue(16);
  const strokeDashoffset = useSharedValue(PATH_LENGTH);

  useEffect(() => {
    const handleTrigger = () => {
      cancelAnimation(opacity);
      cancelAnimation(translateY);
      cancelAnimation(strokeDashoffset);

      setVisible(true);
      opacity.value = 0;
      translateY.value = 16;
      strokeDashoffset.value = PATH_LENGTH;

      // 1. Fade in + rise (~140ms), hold (~630ms total), fade out (~230ms) = ~1000ms total
      opacity.value = withSequence(
        withTiming(1, { duration: 140, easing: Easing.out(Easing.cubic) }),
        withDelay(630, withTiming(0, { duration: 230, easing: Easing.in(Easing.cubic) }, (finished) => {
          if (finished) {
            runOnJS(setVisible)(false);
          }
        }))
      );

      translateY.value = withSequence(
        withTiming(0, { duration: 140, easing: Easing.out(Easing.cubic) }),
        withDelay(630, withTiming(-12, { duration: 230, easing: Easing.in(Easing.cubic) }))
      );

      // 2. Pen-drawn stroke left-to-right (~280ms after badge appears)
      strokeDashoffset.value = withDelay(
        110,
        withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) })
      );
    };

    listeners.add(handleTrigger);
    return () => {
      listeners.delete(handleTrigger);
    };
  }, [opacity, strokeDashoffset, translateY]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const animatedPathProps = useAnimatedProps(() => ({
    strokeDashoffset: strokeDashoffset.value,
  }));

  if (!visible) return null;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.wrapper,
        { bottom: Math.max(insets.bottom, 16) + 104 },
      ]}
    >
      <Animated.View
        style={[
          styles.badge,
          {
            backgroundColor: isDark ? "rgba(23, 23, 23, 0.92)" : "rgba(255, 255, 255, 0.94)",
            borderColor: colors.success,
            shadowColor: colors.success,
          },
          containerStyle,
        ]}
      >
        <Svg width={52} height={52} viewBox="0 0 52 52">
          <AnimatedPath
            d={CHECK_PATH}
            fill="none"
            stroke={colors.success}
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={PATH_LENGTH}
            animatedProps={animatedPathProps}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 9999,
    elevation: 9999,
  },
  badge: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 10,
  },
});
