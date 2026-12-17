import AsyncStorage from "@react-native-async-storage/async-storage";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Calendar,
  Camera,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../components/CustomAlert";
import { QUICK_WEIGHT_UNIT_KEY } from "../components/home/QuickWeightLogSheet";
import { CrossfadeJourneyPlayer } from "../components/progress/CrossfadeJourneyPlayer";
import { GhostCameraModal } from "../components/progress/GhostCameraModal";
import { AppText } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme, withAlpha } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { getLocalDateString } from "../services/dailyLogsService";
import {
  deleteProgressPhoto,
  dismissPhotoRequest,
  fetchPendingPhotoRequests,
  fetchProgressPhotos,
  findExistingPhotoForDateAngle,
  findNearestWeightForDate,
  getSignedProgressPhotoUrls,
  replaceProgressPhoto,
  updatePhotoSharingSettings,
  uploadProgressPhoto,
} from "../services/progressPhotosService";
import {
  ProgressPhoto,
  ProgressPhotoAngle,
  ProgressPhotoRequest,
} from "../types/database";
import { kgToLbs, kgToStoneLbs, WeightUnit } from "../utils/conversions";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";

const ANGLES: { key: ProgressPhotoAngle; label: string }[] = [
  { key: "front", label: "Front" },
  { key: "side", label: "Side" },
  { key: "back", label: "Back" },
];

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return getLocalDateString();
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function formatUkDate(dateStr: string): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatWeightDisplay(kg: number | null | undefined, unit: WeightUnit): string | null {
  if (kg === null || kg === undefined || !(Number(kg) > 0)) return null;
  const num = Number(kg);
  if (unit === "lbs") return `${kgToLbs(num).toFixed(1)} lbs`;
  if (unit === "st") {
    const { stone, pounds } = kgToStoneLbs(num);
    return `${stone}st ${pounds}lbs`;
  }
  return `${num.toFixed(1)} kg`;
}


export default function ProgressPhotosScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ requestId?: string | string[] }>();
  const { profile, session } = useAuth();
  const { colors, isDark } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();
  const userId = session?.user?.id || profile?.id || null;

  const rawRequestId = Array.isArray(params.requestId)
    ? params.requestId[0]
    : params.requestId;

  const [photos, setPhotos] = useState<ProgressPhoto[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [pendingRequests, setPendingRequests] = useState<ProgressPhotoRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [checkInDate, setCheckInDate] = useState<string>(() => getLocalDateString());
  const [matchedWeightKg, setMatchedWeightKg] = useState<number | null>(null);
  const [weightUnit, setWeightUnit] = useState<WeightUnit>("kg");
  const [uploadingAngle, setUploadingAngle] = useState<ProgressPhotoAngle | null>(null);
  const [pendingReview, setPendingReview] = useState<{
    angle: ProgressPhotoAngle;
    uri: string;
    source: "camera" | "gallery";
  } | null>(null);
  const [sharingErrorById, setSharingErrorById] = useState<Record<string, string>>({});
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [cameraAngle, setCameraAngle] = useState<ProgressPhotoAngle | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<ProgressPhoto | null>(null);

  const todayStr = getLocalDateString();

  const loadData = useCallback(
    async (showSpinner = false) => {
      if (!userId) return;
      if (showSpinner) setIsLoading(true);
      try {
        const [photoRows, requests, savedUnit] = await Promise.all([
          fetchProgressPhotos(userId),
          fetchPendingPhotoRequests(userId),
          AsyncStorage.getItem(QUICK_WEIGHT_UNIT_KEY),
        ]);

        setPhotos(photoRows);
        setPendingRequests(requests);

        if (savedUnit === "kg" || savedUnit === "lbs" || savedUnit === "st") {
          setWeightUnit(savedUnit);
        }

        if (photoRows.length > 0) {
          const urls = await getSignedProgressPhotoUrls(
            photoRows.map((p) => p.storage_path),
            300
          );
          setSignedUrls(urls);
        } else {
          setSignedUrls({});
        }
      } catch (err) {
        console.warn("[ProgressPhotosScreen] Load failed:", err);
        showAppAlert("Could Not Load Photos", "Please pull down to try again.");
      } finally {
        setIsLoading(false);
      }
    },
    [userId]
  );

  useFocusEffect(
    useCallback(() => {
      void loadData(photos.length === 0);
    }, [loadData, photos.length])
  );

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void findNearestWeightForDate(userId, checkInDate)
      .then((kg) => {
        if (active) setMatchedWeightKg(kg);
      })
      .catch(() => {
        if (active) setMatchedWeightKg(null);
      });
    return () => {
      active = false;
    };
  }, [userId, checkInDate]);

  const activeRequest = useMemo(() => {
    if (pendingRequests.length === 0) return null;
    if (rawRequestId) {
      const matched = pendingRequests.find((r) => r.id === rawRequestId);
      if (matched) return matched;
    }
    return pendingRequests[0];
  }, [pendingRequests, rawRequestId]);

  const latestByAngle = useMemo(() => {
    const map: Partial<Record<ProgressPhotoAngle, ProgressPhoto>> = {};
    for (const p of photos) {
      if (!map[p.angle]) {
        map[p.angle] = p;
      }
    }
    return map;
  }, [photos]);

  const baselineByAngle = useMemo(() => {
    const map: Partial<Record<ProgressPhotoAngle, ProgressPhoto>> = {};
    for (let i = photos.length - 1; i >= 0; i -= 1) {
      const p = photos[i];
      if (!map[p.angle]) {
        map[p.angle] = p;
      }
    }
    return map;
  }, [photos]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, ProgressPhoto[]>();
    for (const photo of photos) {
      const existing = groups.get(photo.check_in_date) || [];
      existing.push(photo);
      groups.set(photo.check_in_date, existing);
    }
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [photos]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData(false);
    setRefreshing(false);
  };

  const commitUploadOrReplace = async (
    angle: ProgressPhotoAngle,
    uri: string,
    existing: ProgressPhoto | null
  ) => {
    if (!userId) return;
    setUploadError(null);
    setUploadingAngle(angle);
    try {
      if (existing) {
        await replaceProgressPhoto({
          userId,
          existingPhoto: existing,
          uri,
          weightKg: matchedWeightKg,
          requestId: activeRequest?.id ?? null,
        });
      } else {
        await uploadProgressPhoto({
          userId,
          uri,
          checkInDate,
          angle,
          weightKg: matchedWeightKg,
          sharedWithTrainer: false,
          testimonialConsent: false,
          requestId: activeRequest?.id ?? null,
        });
      }
      setPendingReview(null);
      await loadData(false);
      triggerSaveTick();
    } catch (err: any) {
      setUploadError(err?.message || "Could not save progress photo. Please try again.");
    } finally {
      setUploadingAngle(null);
    }
  };

  const handleSaveReviewedPhoto = async () => {
    if (!userId || !pendingReview || uploadingAngle) return;
    const { angle, uri } = pendingReview;
    setUploadError(null);
    try {
      const existing =
        photos.find((p) => p.check_in_date === checkInDate && p.angle === angle) ??
        (await findExistingPhotoForDateAngle(userId, checkInDate, angle));

      if (existing) {
        showAppAlert(
          "Replace Existing Photo?",
          `You already have a ${angle} check-in photo for ${formatUkDate(checkInDate)}. Replacing it resets sharing to Private — Just Me.`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Replace Photo",
              style: "destructive",
              onPress: () => {
                void commitUploadOrReplace(angle, uri, existing);
              },
            },
          ]
        );
        return;
      }

      await commitUploadOrReplace(angle, uri, null);
    } catch (err: any) {
      setUploadError(err?.message || "Could not check existing photos. Please try again.");
    }
  };

  const handlePickFromGallery = async (angle: ProgressPhotoAngle) => {
    setIsIntentionalBackground(true);
    setUploadError(null);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.9,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        setPendingReview({ angle, uri: res.assets[0].uri, source: "gallery" });
      }
    } catch {
      setUploadError("Could not open your photo library.");
    } finally {
      setIsIntentionalBackground(false);
    }
  };

  const handleUpdateSharing = async (
    photo: ProgressPhoto,
    nextSettings: { shared_with_trainer: boolean; testimonial_consent: boolean }
  ) => {
    if (!userId) return;
    const effectiveShared = Boolean(nextSettings.shared_with_trainer);
    const effectiveTestimonial = effectiveShared ? Boolean(nextSettings.testimonial_consent) : false;

    setSharingErrorById((prev) => {
      if (!prev[photo.id]) return prev;
      const copy = { ...prev };
      delete copy[photo.id];
      return copy;
    });

    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photo.id
          ? {
              ...p,
              shared_with_trainer: effectiveShared,
              testimonial_consent: effectiveTestimonial,
            }
          : p
      )
    );

    try {
      const updated = await updatePhotoSharingSettings(userId, photo.id, {
        shared_with_trainer: effectiveShared,
        testimonial_consent: effectiveTestimonial,
      });
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? updated : p)));
    } catch {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photo.id
            ? {
                ...p,
                shared_with_trainer: photo.shared_with_trainer,
                testimonial_consent: photo.testimonial_consent,
              }
            : p
        )
      );
      setSharingErrorById((prev) => ({
        ...prev,
        [photo.id]: "Could not update sharing preference. Please try again.",
      }));
    }
  };

  const handleConfirmDelete = (photo: ProgressPhoto) => {
    if (!userId) return;
    showAppAlert(
      "Delete Progress Photo",
      "Permanently delete this photo from your timeline and storage? This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteProgressPhoto(userId, photo);
              setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
              if (previewPhoto?.id === photo.id) setPreviewPhoto(null);
            } catch {
              showAppAlert("Delete Failed", "Could not delete this photo right now.");
            }
          },
        },
      ]
    );
  };

  const handleDismissRequest = async (req: ProgressPhotoRequest) => {
    if (!userId) return;
    try {
      await dismissPhotoRequest(userId, req.id);
      setPendingRequests((prev) => prev.filter((r) => r.id !== req.id));
    } catch {
      showAppAlert("Could Not Dismiss", "Please try again.");
    }
  };

  const matchedWeightLabel = formatWeightDisplay(matchedWeightKg, weightUnit);
  const latestGhostUrlForModal =
    cameraAngle && latestByAngle[cameraAngle]
      ? signedUrls[latestByAngle[cameraAngle]!.storage_path] ?? null
      : null;
  const baselineGhostUrlForModal =
    cameraAngle && baselineByAngle[cameraAngle]
      ? signedUrls[baselineByAngle[cameraAngle]!.storage_path] ?? null
      : null;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader title="Progress Photos" />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: Math.max(insets.bottom + 28, 36) },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {activeRequest ? (
          <View
            style={[
              styles.requestBanner,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primaryBorder,
              },
            ]}
          >
            <View style={styles.requestBannerTop}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                COACH CHECK-IN REQUEST
              </AppText>
              <TouchableOpacity
                onPress={() => void handleDismissRequest(activeRequest)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <AppText style={[styles.dismissText, { color: colors.textSecondary }]}>
                  Dismiss
                </AppText>
              </TouchableOpacity>
            </View>
            <AppText style={[styles.requestTitle, { color: colors.text }]}>
              {activeRequest.due_date
                ? `Requested for ${formatUkDate(activeRequest.due_date)}`
                : "Your coach requested a progress photo check-in"}
            </AppText>
            {activeRequest.note ? (
              <AppText style={[styles.requestNote, { color: colors.textSecondary }]}>
                {activeRequest.note}
              </AppText>
            ) : null}
          </View>
        ) : null}

        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
          ]}
        >
          <View style={styles.cardHeader}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
              NEW CHECK-IN
            </AppText>
            <AppText style={[styles.cardTitle, { color: colors.text }]}>
              Upload Progress Photos
            </AppText>
            <AppText style={[styles.cardSub, { color: colors.textSecondary }]}>
              Optional angles linked to your check-in date. Location &amp; camera metadata are stripped on-device before upload.
            </AppText>
          </View>

          <View
            style={[
              styles.dateRow,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <TouchableOpacity
              onPress={() => setCheckInDate((d) => shiftIsoDate(d, -1))}
              style={[styles.dateNavBtn, { borderColor: colors.borderSubtle }]}
              accessibilityLabel="Previous day"
            >
              <ChevronLeft size={16} color={colors.text} />
            </TouchableOpacity>

            <View style={styles.dateCenter}>
              <View style={styles.dateLabelRow}>
                <Calendar size={14} color={colors.primaryText} />
                <AppText style={[styles.dateText, { color: colors.text }]}>
                  {formatUkDate(checkInDate)}
                </AppText>
              </View>
              <AppText style={[styles.weightMatchText, { color: colors.textSecondary }]}>
                {matchedWeightLabel
                  ? `Linked weigh-in: ${matchedWeightLabel}`
                  : "No nearby weigh-in recorded"}
              </AppText>
            </View>

            <TouchableOpacity
              onPress={() =>
                setCheckInDate((d) => {
                  const next = shiftIsoDate(d, 1);
                  return next > todayStr ? d : next;
                })
              }
              disabled={checkInDate >= todayStr}
              style={[
                styles.dateNavBtn,
                {
                  borderColor: colors.borderSubtle,
                  opacity: checkInDate >= todayStr ? 0.4 : 1,
                },
              ]}
              accessibilityLabel="Next day"
            >
              <ChevronRight size={16} color={colors.text} />
            </TouchableOpacity>
          </View>


          <View style={styles.slotsList}>
            {ANGLES.map(({ key, label }) => {
              const isUploading = uploadingAngle === key;
              const hasGhost = Boolean(latestByAngle[key]);
              return (
                <View
                  key={key}
                  style={[
                    styles.slotRow,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.slotInfo}>
                    <AppText style={[styles.slotLabel, { color: colors.text }]}>
                      {label}
                    </AppText>
                    <AppText style={[styles.slotHint, { color: colors.textMuted }]}>
                      {hasGhost ? "Ghost guide ready" : "Optional angle"}
                    </AppText>
                  </View>

                  <View style={styles.slotActions}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      disabled={Boolean(uploadingAngle)}
                      onPress={() => setCameraAngle(key)}
                      style={[
                        styles.slotBtn,
                        {
                          backgroundColor: colors.primary,
                          opacity: uploadingAngle && !isUploading ? 0.5 : 1,
                        },
                      ]}
                    >
                      {isUploading ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                      ) : (
                        <>
                          <Camera size={14} color={colors.onPrimary} />
                          <AppText style={[styles.slotBtnText, { color: colors.onPrimary }]}>
                            Camera
                          </AppText>
                        </>
                      )}
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      disabled={Boolean(uploadingAngle)}
                      onPress={() => void handlePickFromGallery(key)}
                      style={[
                        styles.slotBtn,
                        {
                          backgroundColor: colors.card,
                          borderWidth: 1,
                          borderColor: colors.borderSubtle,
                          opacity: uploadingAngle ? 0.5 : 1,
                        },
                      ]}
                    >
                      <ImageIcon size={14} color={colors.text} />
                      <AppText style={[styles.slotBtnText, { color: colors.text }]}>
                        Gallery
                      </AppText>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>

          <View
            style={[
              styles.consentBox,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <View style={styles.consentTextWrap}>
              <View style={styles.consentTitleRow}>
                <Lock size={15} color={colors.textMuted} />
                <AppText style={[styles.consentTitle, { color: colors.text }]}>
                  Private — Just Me (Default)
                </AppText>
              </View>
              <AppText style={[styles.consentDesc, { color: colors.textSecondary }]}>
                {isActiveTrainerLinked
                  ? "New photos stay private by default. You can choose which check-in photos to share with your coach in the timeline below."
                  : "Your check-in photos stay strictly private to your account."}
              </AppText>
            </View>
          </View>
          {uploadError ? (
            <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
              {uploadError}
            </AppText>
          ) : null}
        </View>

        <CrossfadeJourneyPlayer
          photos={photos}
          signedUrls={signedUrls}
          weightUnit={weightUnit}
        />

        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <View style={styles.cardHeader}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CHECK-IN HISTORY</AppText>
            <AppText style={[styles.cardTitle, { color: colors.text }]}>Photo Timeline</AppText>
          </View>

          {isLoading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : groupedByDate.length === 0 ? (
            <View style={[styles.emptyTimeline, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
              <Camera size={28} color={colors.textMuted} />
              <AppText style={[styles.emptyTitle, { color: colors.text }]}>No Progress Photos Yet</AppText>
              <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
                Capture your first Front, Side, or Back photo above to start your private timeline.
              </AppText>
            </View>
          ) : (
            <View style={styles.timelineGroups}>
              {groupedByDate.map(([dateStr, items]) => {
                const groupWeight = items.find((i) => i.weight_kg !== null)?.weight_kg;
                const groupWeightText = formatWeightDisplay(groupWeight, weightUnit);
                return (
                  <View
                    key={dateStr}
                    style={[styles.groupCard, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <View style={styles.groupHeader}>
                      <AppText style={[styles.groupDate, { color: colors.text }]}>{formatUkDate(dateStr)}</AppText>
                      {groupWeightText ? (
                        <AppText style={[styles.groupWeight, { color: colors.primaryText }]}>{groupWeightText}</AppText>
                      ) : null}
                    </View>

                    <View style={styles.photoGrid}>
                      {items.map((photo) => {
                        const url = signedUrls[photo.storage_path];
                        return (
                          <View
                            key={photo.id}
                            style={[styles.photoTile, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                          >
                            <TouchableOpacity
                              activeOpacity={0.85}
                              onPress={() => setPreviewPhoto(photo)}
                              style={styles.thumbWrap}
                            >
                              {url ? (
                                <Image source={{ uri: url }} style={styles.thumbImg} contentFit="cover" transition={120} />
                              ) : (
                                <View style={styles.thumbPlaceholder}>
                                  <ActivityIndicator size="small" color={colors.primary} />
                                </View>
                              )}
                              <View style={[styles.angleChip, { backgroundColor: withAlpha(colors.background, 0.82) }]}>
                                <AppText style={[styles.angleChipText, { color: colors.text }]}>
                                  {photo.angle.toUpperCase()}
                                </AppText>
                              </View>
                            </TouchableOpacity>

                            <View style={styles.tileFooter}>
                              <View style={styles.tileActions}>
                                <View
                                  style={[
                                    styles.consentPill,
                                    {
                                      backgroundColor:
                                        isActiveTrainerLinked && photo.shared_with_trainer
                                          ? colors.primarySoft
                                          : colors.surfaceSubtle,
                                      borderColor:
                                        isActiveTrainerLinked && photo.shared_with_trainer
                                          ? colors.primaryBorder
                                          : colors.borderSubtle,
                                    },
                                  ]}
                                >
                                  {isActiveTrainerLinked && photo.shared_with_trainer ? (
                                    <ShieldCheck size={12} color={colors.primaryText} />
                                  ) : (
                                    <Lock size={12} color={colors.textMuted} />
                                  )}
                                  <AppText
                                    numberOfLines={1}
                                    style={[
                                      styles.consentPillText,
                                      {
                                        color:
                                          isActiveTrainerLinked && photo.shared_with_trainer
                                            ? colors.primaryText
                                            : colors.textSecondary,
                                      },
                                    ]}
                                  >
                                    {isActiveTrainerLinked && photo.shared_with_trainer
                                      ? "Shared with Coach"
                                      : "Private — Just Me"}
                                  </AppText>
                                </View>

                                <TouchableOpacity
                                  activeOpacity={0.8}
                                  onPress={() => handleConfirmDelete(photo)}
                                  style={[
                                    styles.deleteBtn,
                                    {
                                      backgroundColor: colors.destructiveBg,
                                      borderColor: colors.borderSubtle,
                                    },
                                  ]}
                                  accessibilityLabel="Delete photo"
                                >
                                  <Trash2 size={14} color={colors.destructive} />
                                </TouchableOpacity>
                              </View>
                              {isActiveTrainerLinked ? (
                                <View
                                  style={[
                                    styles.sharingPanel,
                                    {
                                      backgroundColor: colors.surfaceSubtle,
                                      borderColor: colors.borderSubtle,
                                    },
                                  ]}
                                >
                                  <View style={styles.switchRow}>
                                    <View style={styles.switchCopy}>
                                      <AppText style={[styles.switchLabel, { color: colors.text }]}>
                                        Share with Coach
                                      </AppText>
                                      <AppText style={[styles.switchHint, { color: colors.textSecondary }]}>
                                        View-only in your coach&apos;s portal
                                      </AppText>
                                    </View>
                                    <Switch
                                      value={photo.shared_with_trainer}
                                      onValueChange={(val) =>
                                        void handleUpdateSharing(photo, {
                                          shared_with_trainer: val,
                                          testimonial_consent: val ? photo.testimonial_consent : false,
                                        })
                                      }
                                      trackColor={{ false: colors.border, true: colors.primary }}
                                      thumbColor={
                                        photo.shared_with_trainer
                                          ? colors.onPrimary
                                          : isDark
                                            ? colors.text
                                            : colors.surface
                                      }
                                    />
                                  </View>

                                  {photo.shared_with_trainer ? (
                                    <View
                                      style={[
                                        styles.switchRow,
                                        styles.secondarySwitchRow,
                                        { borderTopColor: colors.borderSubtle },
                                      ]}
                                    >
                                      <View style={styles.switchCopy}>
                                        <AppText style={[styles.switchLabel, { color: colors.text }]}>
                                          Testimonial Export
                                        </AppText>
                                        <AppText style={[styles.switchHint, { color: colors.textSecondary }]}>
                                          Optional: allow coach to export for testimonials
                                        </AppText>
                                      </View>
                                      <Switch
                                        value={photo.testimonial_consent}
                                        onValueChange={(val) =>
                                          void handleUpdateSharing(photo, {
                                            shared_with_trainer: true,
                                            testimonial_consent: val,
                                          })
                                        }
                                        trackColor={{ false: colors.border, true: colors.primary }}
                                        thumbColor={
                                          photo.testimonial_consent
                                            ? colors.onPrimary
                                            : isDark
                                              ? colors.text
                                              : colors.surface
                                        }
                                      />
                                    </View>
                                  ) : null}

                                  {sharingErrorById[photo.id] ? (
                                    <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
                                      {sharingErrorById[photo.id]}
                                    </AppText>
                                  ) : null}
                                </View>
                              ) : null}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      <GhostCameraModal
        visible={Boolean(cameraAngle)}
        angle={cameraAngle ?? "front"}
        baselineUrl={baselineGhostUrlForModal}
        latestUrl={latestGhostUrlForModal}
        onClose={() => setCameraAngle(null)}
        onCapture={(uri) => {
          const targetAngle = cameraAngle ?? "front";
          setCameraAngle(null);
          setUploadError(null);
          setPendingReview({ angle: targetAngle, uri, source: "camera" });
        }}
      />

      <Modal
        visible={Boolean(pendingReview)}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (!uploadingAngle) {
            setPendingReview(null);
            setUploadError(null);
          }
        }}
      >
        <View style={[styles.previewOverlay, { backgroundColor: colors.background }]}>
          <View
            style={[
              styles.previewHeader,
              { paddingTop: insets.top + 8, borderBottomColor: colors.borderSubtle },
            ]}
          >
            <View style={{ flex: 1 }}>
              <AppText style={[styles.previewTitle, { color: colors.text }]} numberOfLines={1}>
                {pendingReview
                  ? `Review ${pendingReview.angle.toUpperCase()} · ${formatUkDate(checkInDate)}`
                  : "Review Photo"}
              </AppText>
              <AppText style={[styles.reviewSub, { color: colors.textSecondary }]}>
                Saved as Private — Just Me by default
              </AppText>
            </View>
            <TouchableOpacity
              disabled={Boolean(uploadingAngle)}
              onPress={() => {
                setPendingReview(null);
                setUploadError(null);
              }}
              style={[
                styles.previewCloseBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
              accessibilityLabel="Discard photo"
            >
              <X size={20} color={colors.text} />
            </TouchableOpacity>
          </View>

          {pendingReview ? (
            <Image
              source={{ uri: pendingReview.uri }}
              style={styles.previewImage}
              contentFit="contain"
              transition={120}
            />
          ) : null}

          <View
            style={[
              styles.reviewFooter,
              {
                paddingBottom: Math.max(insets.bottom + 16, 24),
                borderTopColor: colors.borderSubtle,
                backgroundColor: colors.surface,
              },
            ]}
          >
            {uploadError ? (
              <AppText style={[styles.inlineErrorText, { color: colors.destructive }]}>
                {uploadError}
              </AppText>
            ) : null}
            <View style={styles.reviewActionsRow}>
              <TouchableOpacity
                activeOpacity={0.8}
                disabled={Boolean(uploadingAngle)}
                onPress={() => {
                  if (!pendingReview) return;
                  const target = pendingReview;
                  setPendingReview(null);
                  setUploadError(null);
                  if (target.source === "camera") {
                    setCameraAngle(target.angle);
                  } else {
                    void handlePickFromGallery(target.angle);
                  }
                }}
                style={[
                  styles.reviewBtn,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                    borderWidth: 1,
                    opacity: uploadingAngle ? 0.5 : 1,
                  },
                ]}
              >
                <AppText style={[styles.reviewBtnText, { color: colors.text }]}>
                  Retake
                </AppText>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.85}
                disabled={Boolean(uploadingAngle)}
                onPress={() => void handleSaveReviewedPhoto()}
                style={[
                  styles.reviewBtn,
                  {
                    backgroundColor: colors.primary,
                    opacity: uploadingAngle ? 0.7 : 1,
                  },
                ]}
              >
                {uploadingAngle ? (
                  <ActivityIndicator size="small" color={colors.onPrimary} />
                ) : (
                  <AppText style={[styles.reviewBtnText, { color: colors.onPrimary }]}>
                    Save Check-In
                  </AppText>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(previewPhoto)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewPhoto(null)}
      >
        <View style={[styles.previewOverlay, { backgroundColor: colors.background }]}>
          <View
            style={[
              styles.previewHeader,
              { paddingTop: insets.top + 8, borderBottomColor: colors.borderSubtle },
            ]}
          >
            <View style={{ flex: 1 }}>
              <AppText style={[styles.previewTitle, { color: colors.text }]} numberOfLines={1}>
                {previewPhoto
                  ? `${previewPhoto.angle.toUpperCase()} · ${formatUkDate(previewPhoto.check_in_date)}`
                  : "Photo"}
              </AppText>
            </View>
            <TouchableOpacity
              onPress={() => setPreviewPhoto(null)}
              style={[
                styles.previewCloseBtn,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
              ]}
              accessibilityLabel="Close photo preview"
            >
              <X size={20} color={colors.text} />
            </TouchableOpacity>
          </View>
          {previewPhoto && signedUrls[previewPhoto.storage_path] ? (
            <Image
              source={{ uri: signedUrls[previewPhoto.storage_path] }}
              style={styles.previewImage}
              contentFit="contain"
              transition={150}
            />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 16, gap: 16 },
  requestBanner: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  requestBannerTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dismissText: { fontFamily: FONT_FAMILY.semibold, fontSize: 12 },
  requestTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  requestNote: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  card: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 14 },
  cardHeader: { gap: 4 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.7 },
  cardTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  cardSub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, lineHeight: 18 },
  dateRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, padding: 8, gap: 8 },
  dateNavBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  dateCenter: { flex: 1, alignItems: "center", gap: 2 },
  dateLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dateText: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  weightMatchText: { fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  slotsList: { gap: 10 },
  slotRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, padding: 12, gap: 10 },
  slotInfo: { flex: 1, minWidth: 110, gap: 2 },
  slotLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  slotHint: { fontFamily: FONT_FAMILY.regular, fontSize: 11 },
  slotActions: { flexDirection: "row", alignItems: "center", gap: 8 },
  slotBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 36, paddingHorizontal: 11, borderRadius: 10 },
  slotBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  consentBox: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 14, borderWidth: 1, padding: 12, gap: 12 },
  consentTextWrap: { flex: 1, gap: 4 },
  consentTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  consentTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 13, flex: 1 },
  consentDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17 },
  centerBox: { paddingVertical: 32, alignItems: "center" },
  emptyTimeline: { borderRadius: 14, borderWidth: 1, padding: 24, alignItems: "center", gap: 6 },
  emptyTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  timelineGroups: { gap: 12 },
  groupCard: { borderRadius: 16, borderWidth: 1, padding: 12, gap: 10 },
  groupHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 },
  groupDate: { fontFamily: FONT_FAMILY.bold, fontSize: 13, fontVariant: ["tabular-nums"] },
  groupWeight: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13, fontVariant: ["tabular-nums"] },
  photoGrid: { gap: 10 },
  photoTile: { borderRadius: 14, borderWidth: 1, overflow: "hidden" },
  thumbWrap: { width: "100%", aspectRatio: 4 / 3, position: "relative" },
  thumbImg: { width: "100%", height: "100%" },
  thumbPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  angleChip: { position: "absolute", top: 8, left: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  angleChipText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  tileFooter: { padding: 10, gap: 8 },
  tileActions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  consentPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, minHeight: 32, borderRadius: 10, borderWidth: 1, flexShrink: 1 },
  consentPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  sharingPanel: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8, gap: 8 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  secondarySwitchRow: { borderTopWidth: 1, paddingTop: 8 },
  switchCopy: { flex: 1, gap: 2 },
  switchLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  switchHint: { fontFamily: FONT_FAMILY.regular, fontSize: 11, lineHeight: 15 },
  inlineErrorText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, lineHeight: 16 },
  deleteBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  previewOverlay: { flex: 1 },
  previewHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 12 },
  previewTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  reviewSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12, marginTop: 2 },
  previewCloseBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  previewImage: { flex: 1, width: "100%" },
  reviewFooter: { paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, gap: 10 },
  reviewActionsRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  reviewBtn: { flex: 1, minHeight: 46, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  reviewBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
});

