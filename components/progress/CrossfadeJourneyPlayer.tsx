import { Image } from "expo-image";
import { Pause, Play } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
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
  const [layerBaseIndex, setLayerBaseIndex] = useState(0);
  const [displayIndex, setDisplayIndex] = useState(0);
  const [isAtEnd, setIsAtEnd] = useState(false);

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

  const safeLayerBase = frames.length > 1 ? Math.min(layerBaseIndex, frames.length - 2) : 0;
  const safeDisplayIndex = frames.length > 0 ? Math.min(displayIndex, frames.length - 1) : 0;
  const maxPos = Math.max(1, frames.length - 1);
  const nextIndex = frames.length > 1 ? Math.min(safeLayerBase + 1, frames.length - 1) : safeLayerBase;

  const timelinePos = useSharedValue(0);
  const scrubTrackWidth = useSharedValue(240);

  const handleSelectAngle = useCallback(
    (nextAngle: ProgressPhotoAngle) => {
      setSelectedAngle(nextAngle);
      setIsPlaying(false);
      setIsAtEnd(false);
      setLayerBaseIndex(0);
      setDisplayIndex(0);
      cancelAnimation(timelinePos);
      timelinePos.set(0);
    },
    [timelinePos]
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

  const syncIndicesFromPos = useCallback(
    (pos: number) => {
      if (frames.length < 2) return;
      const clampedPos = Math.max(0, Math.min(maxPos, pos));
      const baseIdx = Math.max(0, Math.min(frames.length - 2, Math.floor(clampedPos)));
      const atEnd = clampedPos >= maxPos - 0.001;
      const dispIdx = atEnd
        ? frames.length - 1
        : Math.max(0, Math.min(frames.length - 1, Math.floor(clampedPos)));
      setLayerBaseIndex(baseIdx);
      setDisplayIndex(dispIdx);
      setIsAtEnd(atEnd);
    },
    [frames.length, maxPos]
  );

  useAnimatedReaction(
    () => {
      if (frames.length < 2) return { baseIdx: 0, dispIdx: 0, atEnd: false };
      const pos = timelinePos.value;
      const atEnd = pos >= maxPos - 0.001;
      const baseIdx = Math.max(0, Math.min(frames.length - 2, Math.floor(pos)));
      const dispIdx = atEnd
        ? frames.length - 1
        : Math.max(0, Math.min(frames.length - 1, Math.floor(pos)));
      return { baseIdx, dispIdx, atEnd };
    },
    (next, prev) => {
      if (
        !prev ||
        next.baseIdx !== prev.baseIdx ||
        next.dispIdx !== prev.dispIdx ||
        next.atEnd !== prev.atEnd
      ) {
        runOnJS(setLayerBaseIndex)(next.baseIdx);
        runOnJS(setDisplayIndex)(next.dispIdx);
        runOnJS(setIsAtEnd)(next.atEnd);
      }
    },
    [frames.length, maxPos]
  );

  const handlePlaybackComplete = useCallback(() => {
    if (frames.length < 2) return;
    setLayerBaseIndex(Math.max(0, frames.length - 2));
    setDisplayIndex(frames.length - 1);
    setIsAtEnd(true);
    setIsPlaying(false);
  }, [frames.length]);

  const startPlaybackFrom = useCallback(
    (fromPos: number) => {
      if (frames.length < 2) return;
      const clampedFrom = Math.max(0, Math.min(maxPos, fromPos));
      const remaining = Math.max(0.01, maxPos - clampedFrom);
      const durationMs = Math.max(120, Math.round(remaining * (1200 / speed)));
      timelinePos.set(
        withTiming(
          maxPos,
          { duration: durationMs, easing: Easing.linear },
          (finished) => {
            if (finished) {
              runOnJS(handlePlaybackComplete)();
            }
          }
        )
      );
    },
    [frames.length, maxPos, speed, timelinePos, handlePlaybackComplete]
  );

  useEffect(() => {
    if (!isPlaying || frames.length < 2) {
      cancelAnimation(timelinePos);
      return;
    }

    const startPos = timelinePos.value >= maxPos - 0.01 ? 0 : timelinePos.value;
    if (startPos === 0) {
      timelinePos.set(0);
    }
    startPlaybackFrom(startPos);

    return () => {
      cancelAnimation(timelinePos);
    };
  }, [isPlaying, speed, frames.length, maxPos, timelinePos, startPlaybackFrom]);

  const handleTogglePlay = useCallback(() => {
    if (frames.length < 2) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (timelinePos.value >= maxPos - 0.01 || isAtEnd) {
      cancelAnimation(timelinePos);
      timelinePos.set(0);
      setLayerBaseIndex(0);
      setDisplayIndex(0);
      setIsAtEnd(false);
    }
    setIsPlaying(true);
  }, [frames.length, isPlaying, isAtEnd, maxPos, timelinePos]);

  const topLayerStyle = useAnimatedStyle(() => {
    if (frames.length < 2) return { opacity: 0 };
    const base = Math.max(0, Math.min(frames.length - 2, Math.floor(timelinePos.value)));
    const frac = Math.max(0, Math.min(1, timelinePos.value - base));
    return { opacity: frac };
  });

  const fillStyle = useAnimatedStyle(() => {
    const ratio = maxPos > 0 ? Math.max(0, Math.min(1, timelinePos.value / maxPos)) : 0;
    return {
      width: `${ratio * 100}%`,
    };
  });

  const thumbStyle = useAnimatedStyle(() => {
    const ratio = maxPos > 0 ? Math.max(0, Math.min(1, timelinePos.value / maxPos)) : 0;
    return {
      transform: [
        {
          translateX: Math.max(
            0,
            Math.min(scrubTrackWidth.value - 18, ratio * (scrubTrackWidth.value - 18))
          ),
        },
      ],
    };
  });

  const handleScrubStop = useCallback(
    (ratio: number) => {
      if (frames.length < 2) return;
      setIsPlaying(false);
      const clamped = Math.max(0, Math.min(1, ratio));
      syncIndicesFromPos(clamped * maxPos);
    },
    [frames.length, maxPos, syncIndicesFromPos]
  );

  const scrubGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .onBegin((e) => {
        cancelAnimation(timelinePos);
        const w = scrubTrackWidth.value || 1;
        const r = Math.max(0, Math.min(1, e.x / w));
        timelinePos.set(r * maxPos);
        runOnJS(handleScrubStop)(r);
      })
      .onUpdate((e) => {
        const w = scrubTrackWidth.value || 1;
        const r = Math.max(0, Math.min(1, e.x / w));
        timelinePos.set(r * maxPos);
      })
      .onEnd((e) => {
        const w = scrubTrackWidth.value || 1;
        const r = Math.max(0, Math.min(1, e.x / w));
        timelinePos.set(r * maxPos);
        runOnJS(handleScrubStop)(r);
      });

    const tap = Gesture.Tap().onEnd((e) => {
      cancelAnimation(timelinePos);
      const w = scrubTrackWidth.value || 1;
      const r = Math.max(0, Math.min(1, e.x / w));
      timelinePos.set(r * maxPos);
      runOnJS(handleScrubStop)(r);
    });

    return Gesture.Race(pan, tap);
  }, [handleScrubStop, maxPos, scrubTrackWidth, timelinePos]);

  const baseFrame = frames[safeLayerBase];
  const nextFrame = frames[nextIndex];
  const displayFrame = frames[safeDisplayIndex];
  const currentWeightText = formatDisplayWeight(displayFrame?.weight_kg, weightUnit);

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
              source={{ uri: signedUrls[baseFrame.storage_path] }}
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
                {formatShortUkDate(displayFrame.check_in_date)}
              </AppText>
              <View style={styles.overlayRight}>
                {currentWeightText ? (
                  <AppText style={[styles.overlayWeight, { color: colors.primaryText }]}>
                    {currentWeightText}
                  </AppText>
                ) : null}
                <AppText style={[styles.overlayCounter, { color: colors.textSecondary }]}>
                  {safeDisplayIndex + 1}/{frames.length}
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
              onPress={handleTogglePlay}
              style={[styles.playBtn, { backgroundColor: colors.primary }]}
            >
              {isPlaying ? (
                <Pause size={16} color={colors.onPrimary} />
              ) : (
                <Play size={16} color={colors.onPrimary} />
              )}
              <AppText style={[styles.playBtnText, { color: colors.onPrimary }]}>
                {isPlaying ? "Pause" : isAtEnd ? "Replay" : "Play"}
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
