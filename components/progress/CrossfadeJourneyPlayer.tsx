import { Image } from "expo-image";
import { Pause, Play } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme, withAlpha } from "../../ctx/ThemeContext";
import { ProgressPhoto, ProgressPhotoAngle } from "../../types/database";
import { kgToLbs, kgToStoneLbs, WeightUnit } from "../../utils/conversions";
import { AppText } from "../ui/AppText";

interface CrossfadeJourneyPlayerProps {
  photos: ProgressPhoto[];
  signedUrls: Record<string, string>;
  weightUnit: WeightUnit;
}

type PlaybackSpeed = 0.5 | 1 | 2;

const ANGLES: { key: ProgressPhotoAngle; label: string }[] = [
  { key: "front", label: "Front" },
  { key: "side", label: "Side" },
  { key: "back", label: "Back" },
];

const SPEEDS: PlaybackSpeed[] = [0.5, 1, 2];

function formatDisplayWeight(kg: number | null | undefined, unit: WeightUnit): string | null {
  if (kg === null || kg === undefined || !(Number(kg) > 0)) return null;
  const num = Number(kg);
  if (unit === "lbs") return `${kgToLbs(num).toFixed(1)} lbs`;
  if (unit === "st") {
    const { stone, pounds } = kgToStoneLbs(num);
    return `${stone}st ${pounds}lbs`;
  }
  return `${num.toFixed(1)} kg`;
}

function formatShortUkDate(dateStr: string): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function CrossfadeJourneyPlayer({
  photos,
  signedUrls,
  weightUnit,
}: CrossfadeJourneyPlayerProps) {
  const { colors } = useTheme();
  const [selectedAngle, setSelectedAngle] = useState<ProgressPhotoAngle>("front");
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [currentIndex, setCurrentIndex] = useState(0);

  const frames = useMemo(() => {
    return photos
      .filter((p) => p.angle === selectedAngle && Boolean(signedUrls[p.storage_path]))
      .sort((a, b) => {
        if (a.check_in_date !== b.check_in_date) {
          return a.check_in_date.localeCompare(b.check_in_date);
        }
        return a.created_at.localeCompare(b.created_at);
      });
  }, [photos, selectedAngle, signedUrls]);

  const safeIndex = frames.length > 0 ? Math.min(currentIndex, frames.length - 1) : 0;
  const nextIndex = frames.length > 1 ? (safeIndex + 1) % frames.length : safeIndex;

  const fadeProgress = useSharedValue(0);
  const scrubTrackWidth = useSharedValue(240);
  const scrubRatio = useSharedValue(0);

  const handleSelectAngle = useCallback(
    (nextAngle: ProgressPhotoAngle) => {
      setSelectedAngle(nextAngle);
      setIsPlaying(false);
      setCurrentIndex(0);
      cancelAnimation(fadeProgress);
      fadeProgress.set(0);
      scrubRatio.set(0);
    },
    [fadeProgress, scrubRatio]
  );

  useEffect(() => {
    if (frames.length < 2) return;
    const urls = frames
      .map((f) => signedUrls[f.storage_path])
      .filter((u): u is string => Boolean(u));
    if (urls.length > 0) {
      void Image.prefetch(urls).catch(() => {});
    }
  }, [frames, signedUrls]);

  const advanceFrame = useCallback(() => {
    if (frames.length < 2) return;
    setCurrentIndex((prev) => {
      const next = (prev + 1) % frames.length;
      scrubRatio.set(frames.length > 1 ? next / (frames.length - 1) : 0);
      return next;
    });
    fadeProgress.set(0);
  }, [frames.length, fadeProgress, scrubRatio]);

  useEffect(() => {
    if (!isPlaying || frames.length < 2) {
      cancelAnimation(fadeProgress);
      fadeProgress.set(0);
      return;
    }

    const durationMs = Math.round(1200 / speed);
    fadeProgress.set(0);
    fadeProgress.set(
      withTiming(1, { duration: durationMs }, (finished) => {
        if (finished) {
          runOnJS(advanceFrame)();
        }
      })
    );

    return () => {
      cancelAnimation(fadeProgress);
    };
  }, [isPlaying, safeIndex, speed, frames.length, fadeProgress, advanceFrame]);

  const topLayerStyle = useAnimatedStyle(() => ({
    opacity: fadeProgress.value,
  }));

  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.max(0, Math.min(1, scrubRatio.value)) * 100}%`,
  }));

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: Math.max(
          0,
          Math.min(scrubTrackWidth.value - 18, scrubRatio.value * (scrubTrackWidth.value - 18))
        ),
      },
    ],
  }));

  const handleScrubToRatio = useCallback(
    (ratio: number) => {
      if (frames.length < 2) return;
      setIsPlaying(false);
      const clamped = Math.max(0, Math.min(1, ratio));
      const idx = Math.round(clamped * (frames.length - 1));
      setCurrentIndex(idx);
      fadeProgress.set(0);
    },
    [frames.length, fadeProgress]
  );

  const scrubGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .onBegin((e) => {
        const w = scrubTrackWidth.value || 1;
        const r = Math.max(0, Math.min(1, e.x / w));
        scrubRatio.set(r);
        runOnJS(handleScrubToRatio)(r);
      })
      .onUpdate((e) => {
        const w = scrubTrackWidth.value || 1;
        const r = Math.max(0, Math.min(1, e.x / w));
        scrubRatio.set(r);
        runOnJS(handleScrubToRatio)(r);
      });

    const tap = Gesture.Tap().onEnd((e) => {
      const w = scrubTrackWidth.value || 1;
      const r = Math.max(0, Math.min(1, e.x / w));
      scrubRatio.set(r);
      runOnJS(handleScrubToRatio)(r);
    });

    return Gesture.Race(pan, tap);
  }, [handleScrubToRatio, scrubRatio, scrubTrackWidth]);

  const currentFrame = frames[safeIndex];
  const nextFrame = frames[nextIndex];
  const currentWeightText = formatDisplayWeight(currentFrame?.weight_kg, weightUnit);

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
            JOURNEY PLAYER
          </AppText>
          <AppText style={[styles.title, { color: colors.text }]}>
            Crossfade Timeline
          </AppText>
        </View>
      </View>

      <View style={[styles.segmentBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
        {ANGLES.map((item) => {
          const active = selectedAngle === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              activeOpacity={0.8}
              onPress={() => handleSelectAngle(item.key)}
              style={[styles.segmentItem, active && { backgroundColor: colors.primary }]}
            >
              <AppText
                numberOfLines={1}
                style={[
                  styles.segmentText,
                  { color: active ? colors.onPrimary : colors.textSecondary },
                ]}
              >
                {item.label}
              </AppText>
            </TouchableOpacity>
          );
        })}
      </View>

      {frames.length < 2 ? (
        <View style={[styles.emptyBox, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>
            {frames.length === 1 ? "One photo logged so far" : `No ${selectedAngle} photos yet`}
          </AppText>
          <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
            Upload at least two {selectedAngle} check-in photos to play your smooth crossfade timeline.
          </AppText>
        </View>
      ) : (
        <View style={styles.playerWrap}>
          <View style={[styles.stage, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            <Image
              source={{ uri: signedUrls[currentFrame.storage_path] }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              transition={0}
            />
            {nextFrame ? (
              <Animated.View style={[StyleSheet.absoluteFill, topLayerStyle]}>
                <Image
                  source={{ uri: signedUrls[nextFrame.storage_path] }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  transition={0}
                />
              </Animated.View>
            ) : null}

            <View style={[styles.overlayBar, { backgroundColor: withAlpha(colors.background, 0.82) }]}>
              <AppText style={[styles.overlayDate, { color: colors.text }]}>
                {formatShortUkDate(currentFrame.check_in_date)}
              </AppText>
              <View style={styles.overlayRight}>
                {currentWeightText ? (
                  <AppText style={[styles.overlayWeight, { color: colors.primaryText }]}>
                    {currentWeightText}
                  </AppText>
                ) : null}
                <AppText style={[styles.overlayCounter, { color: colors.textSecondary }]}>
                  {safeIndex + 1}/{frames.length}
                </AppText>
              </View>
            </View>
          </View>

          <GestureDetector gesture={scrubGesture}>
            <View
              style={styles.scrubHitArea}
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (w > 20) scrubTrackWidth.set(w);
              }}
            >
              <View style={[styles.scrubTrack, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                <Animated.View style={[styles.scrubFill, { backgroundColor: colors.primary }, fillStyle]} />
              </View>
              <Animated.View
                style={[
                  styles.scrubThumb,
                  { backgroundColor: colors.primary, borderColor: colors.surface },
                  thumbStyle,
                ]}
              />
            </View>
          </GestureDetector>

          <View style={styles.controlsRow}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setIsPlaying((prev) => !prev)}
              style={[styles.playBtn, { backgroundColor: colors.primary }]}
            >
              {isPlaying ? (
                <Pause size={16} color={colors.onPrimary} />
              ) : (
                <Play size={16} color={colors.onPrimary} />
              )}
              <AppText style={[styles.playBtnText, { color: colors.onPrimary }]}>
                {isPlaying ? "Pause" : "Play"}
              </AppText>
            </TouchableOpacity>

            <View style={[styles.speedBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              {SPEEDS.map((s) => {
                const active = speed === s;
                return (
                  <TouchableOpacity
                    key={s}
                    activeOpacity={0.8}
                    onPress={() => setSpeed(s)}
                    style={[styles.speedBtn, active && { backgroundColor: colors.primary }]}
                  >
                    <AppText
                      style={[
                        styles.speedText,
                        { color: active ? colors.onPrimary : colors.textSecondary },
                      ]}
                    >
                      {s}x
                    </AppText>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 12 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.7 },
  title: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17, marginTop: 2 },
  segmentBar: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 3, gap: 4 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  segmentText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  emptyBox: { borderRadius: 14, borderWidth: 1, padding: 18, alignItems: "center", gap: 4 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  playerWrap: { gap: 12 },
  stage: {
    width: "100%",
    aspectRatio: 3 / 4,
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  overlayBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  overlayDate: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  overlayRight: { flexDirection: "row", alignItems: "center", gap: 10 },
  overlayWeight: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  overlayCounter: { fontFamily: FONT_FAMILY.semibold, fontSize: 12, fontVariant: ["tabular-nums"] },
  scrubHitArea: { height: 28, justifyContent: "center", position: "relative" },
  scrubTrack: { height: 6, borderRadius: 3, borderWidth: 1, overflow: "hidden" },
  scrubFill: { height: "100%", borderRadius: 3 },
  scrubThumb: {
    position: "absolute",
    left: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
  },
  controlsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  playBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  playBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  speedBar: { flexDirection: "row", borderRadius: 12, borderWidth: 1, padding: 3, gap: 2 },
  speedBtn: { paddingHorizontal: 10, minHeight: 34, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  speedText: { fontFamily: FONT_FAMILY.bold, fontSize: 12, fontVariant: ["tabular-nums"] },
});
