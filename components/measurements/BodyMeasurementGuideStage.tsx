import { Image } from "expo-image";
import React, { useEffect, useState } from "react";
import { LayoutChangeEvent, StyleSheet, TouchableOpacity, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";
import {
  BodyMapFigure,
  MEASUREMENT_SITE_MAP,
} from "../../constants/bodyMeasurements";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme } from "../../ctx/ThemeContext";
import { MeasurementSite } from "../../types/database";
import { AppText } from "../ui/AppText";

const MALE_FIGURE = require("../../assets/images/body-map-male.webp");
const FEMALE_FIGURE = require("../../assets/images/body-map-female.webp");

const AnimatedPath = Animated.createAnimatedComponent(Path);

const CANVAS_HEIGHT = 296;
const CANVAS_WIDTH = Math.round(CANVAS_HEIGHT * 0.75); // 222 (exact 3:4 aspect ratio)
const VIEWPORT_HEIGHT = 244;
const COMPACT_VIEWPORT_HEIGHT = 156;

export interface BodyMeasurementGuideStageProps {
  figure: BodyMapFigure;
  activeSite: MeasurementSite;
  onChangeFigure: (next: BodyMapFigure) => void;
  compact?: boolean;
}

export function BodyMeasurementGuideStage({
  figure,
  activeSite,
  onChangeFigure,
  compact = false,
}: BodyMeasurementGuideStageProps) {
  const { colors } = useTheme();
  const [viewportWidth, setViewportWidth] = useState(320);

  const viewportHeight = compact ? COMPACT_VIEWPORT_HEIGHT : VIEWPORT_HEIGHT;
  const meta = MEASUREMENT_SITE_MAP[activeSite];
  const anchor = figure === "female" ? meta.anchorFemale : meta.anchorMale;
  const band = figure === "female" ? meta.bandFemale : meta.bandMale;
  const figureSource = figure === "female" ? FEMALE_FIGURE : MALE_FIGURE;

  const scale = useSharedValue(meta.cameraScale);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const dashOffset = useSharedValue(24);

  useEffect(() => {
    const targetScale = meta.cameraScale;
    const fx = (anchor.xPct / 100) * CANVAS_WIDTH;
    const fy = (anchor.yPct / 100) * CANVAS_HEIGHT;

    const rawTx = -(fx - CANVAS_WIDTH / 2) * targetScale;
    const rawTy = -(fy - CANVAS_HEIGHT / 2) * targetScale;

    const maxTx = Math.max(24, (CANVAS_WIDTH * targetScale - viewportWidth) / 2);
    const maxTy = Math.max(0, (CANVAS_HEIGHT * targetScale - viewportHeight) / 2);

    const clampedTx = Math.max(-maxTx, Math.min(maxTx, rawTx));
    const clampedTy = Math.max(-maxTy, Math.min(maxTy, rawTy));

    const timingConfig = {
      duration: 420,
      easing: Easing.bezier(0.22, 1, 0.36, 1),
    };

    scale.value = withTiming(targetScale, timingConfig);
    translateX.value = withTiming(clampedTx, timingConfig);
    translateY.value = withTiming(clampedTy, timingConfig);

    dashOffset.value = 24;
    dashOffset.value = withTiming(0, {
      duration: 480,
      easing: Easing.out(Easing.cubic),
    });
  }, [
    anchor.xPct,
    anchor.yPct,
    dashOffset,
    meta.cameraScale,
    scale,
    translateX,
    translateY,
    viewportHeight,
    viewportWidth,
  ]);

  const cameraStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const animatedBandProps = useAnimatedProps(() => ({
    strokeDashoffset: Number(dashOffset.value),
  }));

  const handleViewportLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - viewportWidth) > 1) {
      setViewportWidth(w);
    }
  };

  const x1 = (band.x1Pct / 100) * CANVAS_WIDTH;
  const x2 = (band.x2Pct / 100) * CANVAS_WIDTH;
  const y = (band.yPct / 100) * CANVAS_HEIGHT;
  const cx = (x1 + x2) / 2;
  const sag = (band.sagPct / 100) * CANVAS_HEIGHT;

  const frontBandPath = `M ${x1.toFixed(1)} ${y.toFixed(1)} Q ${cx.toFixed(1)} ${(y + sag).toFixed(1)} ${x2.toFixed(1)} ${y.toFixed(1)}`;
  const rearBandPath = `M ${x1.toFixed(1)} ${y.toFixed(1)} Q ${cx.toFixed(1)} ${(y - sag * 0.7).toFixed(1)} ${x2.toFixed(1)} ${y.toFixed(1)}`;

  return (
    <View
      onLayout={handleViewportLayout}
      style={[
        styles.viewport,
        {
          height: viewportHeight,
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.borderSubtle,
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.canvas,
          { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
          cameraStyle,
        ]}
      >
        <Image
          source={figureSource}
          style={styles.figureImage}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={0}
        />

        <Svg
          width={CANVAS_WIDTH}
          height={CANVAS_HEIGHT}
          viewBox={`0 0 ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`}
          style={StyleSheet.absoluteFill}
        >
          <Path
            d={rearBandPath}
            fill="none"
            stroke={colors.primary}
            strokeWidth={1.5}
            strokeDasharray="3 4"
            strokeLinecap="round"
            opacity={0.28}
          />
          <AnimatedPath
            d={frontBandPath}
            fill="none"
            stroke={colors.primary}
            strokeWidth={2.5}
            strokeDasharray="6 4"
            strokeLinecap="round"
            animatedProps={animatedBandProps}
          />
          <Circle
            cx={x1}
            cy={y}
            r={3.5}
            fill={colors.surface}
            stroke={colors.primary}
            strokeWidth={2}
          />
          <Circle
            cx={x2}
            cy={y}
            r={3.5}
            fill={colors.surface}
            stroke={colors.primary}
            strokeWidth={2}
          />
        </Svg>
      </Animated.View>

      <View
        style={[
          styles.figureSwitch,
          {
            backgroundColor: colors.surface,
            borderColor: colors.borderSubtle,
          },
        ]}
      >
        {(["male", "female"] as const).map((f) => {
          const active = figure === f;
          return (
            <TouchableOpacity
              key={f}
              activeOpacity={0.8}
              onPress={() => onChangeFigure(f)}
              accessibilityRole="button"
              accessibilityLabel={`Show ${f} figure`}
              style={[
                styles.figureSwitchBtn,
                active && { backgroundColor: colors.primary },
              ]}
            >
              <AppText
                style={[
                  styles.figureSwitchText,
                  { color: active ? colors.onPrimary : colors.textSecondary },
                ]}
              >
                {f === "male" ? "Male" : "Female"}
              </AppText>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    width: "100%",
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  canvas: {
    position: "relative",
  },
  figureImage: {
    width: "100%",
    height: "100%",
  },
  figureSwitch: {
    position: "absolute",
    top: 10,
    right: 10,
    flexDirection: "row",
    borderRadius: 9,
    borderWidth: 1,
    padding: 2,
  },
  figureSwitchBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  figureSwitchText: {
    fontSize: 11,
    fontFamily: FONT_FAMILY.bold,
  },
});