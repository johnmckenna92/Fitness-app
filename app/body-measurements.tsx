import AsyncStorage from "@react-native-async-storage/async-storage";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Play,
  Ruler,
  Trash2,
  X,
} from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../components/CustomAlert";
import { BodyMeasurementGuideStage } from "../components/measurements/BodyMeasurementGuideStage";
import { AppText } from "../components/ui/AppText";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { PendingSyncPill } from "../components/ui/PendingSyncPill";
import { OfflineNoticeBanner } from "../components/ui/OfflineNoticeBanner";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { sanitiseUserFacingError } from "../services/offlineSyncEngine";
import {
  BODY_MAP_FIGURE_PREFIX,
  BodyMapFigure,
  CADENCE_LABELS,
  GUIDED_WALKTHROUGH_ORDER,
  MEASUREMENT_SITES,
  MEASUREMENT_SITE_MAP,
  MEASUREMENT_UNIT_PREFIX,
  MeasurementUnit,
  cmToInches,
  formatMeasurementDelta,
  formatMeasurementValue,
  inchesToCm,
} from "../constants/bodyMeasurements";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import {
  computeRequestCycleProgress,
  deleteBodyMeasurement,
  dismissMeasurementRequest,
  fetchActiveMeasurementRequests,
  fetchBodyMeasurements,
  getUkTodayDateString,
  upsertBodyMeasurement,
} from "../services/bodyMeasurementsService";
import {
  BodyMeasurement,
  CoachMeasurementRequest,
  MeasurementSite,
} from "../types/database";

function formatUkShortDate(dateStr: string): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatUkCompactDate(dateStr: string): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export default function BodyMeasurementsScreen() {
  const insets = useSafeAreaInsets();
  const { requestId } = useLocalSearchParams<{ requestId?: string }>();
  const { profile, session } = useAuth();
  const { colors } = useTheme();
  const { isOffline } = useNetworkStatus();
  const userId = session?.user?.id || profile?.id || "";

  const defaultFigureFromProfile: BodyMapFigure =
    typeof profile?.sex === "string" && profile.sex.trim().toLowerCase() === "female"
      ? "female"
      : "male";

  const [figure, setFigure] = useState<BodyMapFigure>(defaultFigureFromProfile);
  const [unit, setUnit] = useState<MeasurementUnit>("cm");
  const [measurements, setMeasurements] = useState<BodyMeasurement[]>([]);
  const [requests, setRequests] = useState<CoachMeasurementRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [guidedQueue, setGuidedQueue] = useState<MeasurementSite[] | null>(null);
  const [guidedIndex, setGuidedIndex] = useState(0);
  const [guidedMode, setGuidedMode] = useState<"walkthrough" | "single">("walkthrough");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const keyboardOpen = keyboardHeight > 0;

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const guidedScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [valueInput, setValueInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [otherSitesExpanded, setOtherSitesExpanded] = useState(false);

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      setKeyboardHeight(e.endCoordinates?.height || 260);
      setTimeout(() => {
        guidedScrollRef.current?.scrollToEnd({ animated: true });
      }, 60);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const loadAll = useCallback(async () => {
    if (!userId) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const [rows, activeReqs, savedUnit, systemUnit, savedFigure] = await Promise.all([
        fetchBodyMeasurements(userId, 240),
        fetchActiveMeasurementRequests(userId).catch(() => [] as CoachMeasurementRequest[]),
        AsyncStorage.getItem(`${MEASUREMENT_UNIT_PREFIX}${userId}`).catch(() => null),
        AsyncStorage.getItem("@user_units_system").catch(() => null),
        AsyncStorage.getItem(`${BODY_MAP_FIGURE_PREFIX}${userId}`).catch(() => null),
      ]);

      setMeasurements(rows);
      setRequests(activeReqs);

      if (savedFigure === "male" || savedFigure === "female") {
        setFigure(savedFigure);
      } else {
        setFigure(defaultFigureFromProfile);
      }

      if (savedUnit === "cm" || savedUnit === "in") {
        setUnit(savedUnit);
      } else if (systemUnit === "imperial") {
        setUnit("in");
      } else {
        setUnit("cm");
      }
    } catch (err: unknown) {
      setLoadError(
        sanitiseUserFacingError(err, "Could not load body measurements right now. Please try again.")
      );
    } finally {
      setIsLoading(false);
    }
  }, [userId, defaultFigureFromProfile]);

  useFocusEffect(
    useCallback(() => {
      void loadAll();
    }, [loadAll])
  );
  const todayUk = useMemo(() => getUkTodayDateString(), []);

  const primaryRequest = useMemo(() => {
    if (requests.length === 0) return null;
    if (typeof requestId === "string" && requestId.trim()) {
      const matched = requests.find((r) => r.id === requestId.trim());
      if (matched) return matched;
    }
    return requests[0];
  }, [requests, requestId]);

  const requestProgress = useMemo(() => {
    if (!primaryRequest) return null;
    return computeRequestCycleProgress(primaryRequest, measurements, todayUk);
  }, [primaryRequest, measurements, todayUk]);

  const requestedSites = useMemo(() => {
    if (!primaryRequest) return [] as MeasurementSite[];
    const reqSet = new Set<MeasurementSite>(primaryRequest.sites);
    const ordered = GUIDED_WALKTHROUGH_ORDER.filter((s) => reqSet.has(s));
    for (const s of primaryRequest.sites) {
      if (!ordered.includes(s)) ordered.push(s);
    }
    return ordered;
  }, [primaryRequest]);

  const loggedInCycleSites = useMemo(() => {
    if (!requestProgress) return [] as MeasurementSite[];
    return requestProgress.loggedSites;
  }, [requestProgress]);

  const latestBySite = useMemo(() => {
    const map: Partial<Record<MeasurementSite, BodyMeasurement>> = {};
    for (const m of measurements) {
      if (!map[m.site]) {
        map[m.site] = m;
      }
    }
    return map;
  }, [measurements]);

  const progressSummary = useMemo(() => {
    const trackedCount = Object.keys(latestBySite).length;
    const waistReadings = measurements.filter((m) => m.site === "waist");
    const primarySite: MeasurementSite =
      waistReadings.length > 0 ? "waist" : measurements[0]?.site || "waist";
    const siteReadings =
      primarySite === "waist"
        ? waistReadings
        : measurements.filter((m) => m.site === primarySite);
    const latest = siteReadings[0] || null;
    const deltaCm =
      siteReadings.length >= 2
        ? Number(siteReadings[0].value_cm) - Number(siteReadings[1].value_cm)
        : null;
    const siteLabel = MEASUREMENT_SITE_MAP[primarySite]?.shortLabel || "Waist";
    return { trackedCount, latest, deltaCm, siteLabel };
  }, [latestBySite, measurements]);

  const activeSite: MeasurementSite | null = useMemo(() => {
    if (!guidedQueue || guidedQueue.length === 0) return null;
    return guidedQueue[guidedIndex] ?? null;
  }, [guidedQueue, guidedIndex]);

  const siteHistory = useMemo(() => {
    if (!activeSite) return [] as BodyMeasurement[];
    return measurements.filter((m) => m.site === activeSite).slice(0, 12);
  }, [measurements, activeSite]);

  const siteDeltaCm = useMemo(() => {
    if (siteHistory.length < 2) return null;
    return Number(siteHistory[0].value_cm) - Number(siteHistory[1].value_cm);
  }, [siteHistory]);

  const handleToggleUnit = async (nextUnit: MeasurementUnit) => {
    if (nextUnit === unit) return;
    setUnit(nextUnit);
    if (userId) {
      await AsyncStorage.setItem(`${MEASUREMENT_UNIT_PREFIX}${userId}`, nextUnit).catch(() => {});
    }
    if (activeSite) {
      const num = parseFloat(valueInput);
      if (Number.isFinite(num) && num > 0) {
        const converted = nextUnit === "in" ? cmToInches(num) : inchesToCm(num);
        setValueInput(converted.toFixed(1));
      }
    }
  };

  const latestAndDeltaBySite = useMemo(() => {
    const grouped: Partial<Record<MeasurementSite, BodyMeasurement[]>> = {};
    for (const m of measurements) {
      if (!grouped[m.site]) grouped[m.site] = [];
      grouped[m.site]!.push(m);
    }
    const result: Partial<Record<MeasurementSite, { latest: BodyMeasurement; deltaCm: number | null }>> = {};
    for (const [site, list] of Object.entries(grouped) as [MeasurementSite, BodyMeasurement[]][]) {
      if (list.length === 0) continue;
      const deltaCm =
        list.length >= 2 ? Number(list[0].value_cm) - Number(list[1].value_cm) : null;
      result[site] = { latest: list[0], deltaCm };
    }
    return result;
  }, [measurements]);

  const requestedSet = useMemo(() => new Set<MeasurementSite>(requestedSites), [requestedSites]);
  const loggedCycleSet = useMemo(() => new Set<MeasurementSite>(loggedInCycleSites), [loggedInCycleSites]);

  const dueRequestedSites = useMemo(() => {
    if (requestedSites.length === 0) return [] as MeasurementSite[];
    const dueSet = new Set(requestedSites.filter((s) => !loggedCycleSet.has(s)));
    return GUIDED_WALKTHROUGH_ORDER.filter((s) => dueSet.has(s));
  }, [requestedSites, loggedCycleSet]);

  const handleToggleFigure = async (nextFigure: BodyMapFigure) => {
    if (nextFigure === figure) return;
    setFigure(nextFigure);
    if (userId) {
      await AsyncStorage.setItem(`${BODY_MAP_FIGURE_PREFIX}${userId}`, nextFigure).catch(() => {});
    }
  };

  const populateSiteInputs = useCallback(
    (site: MeasurementSite, activeUnit: MeasurementUnit = unit) => {
      setEntryError(null);
      const latest = latestBySite[site];
      if (latest) {
        const displayVal =
          activeUnit === "in" ? cmToInches(Number(latest.value_cm)) : Number(latest.value_cm);
        setValueInput(displayVal.toFixed(1));
      } else {
        setValueInput("");
      }
      setNoteInput("");
      setNoteExpanded(false);
    },
    [latestBySite, unit]
  );

  const handleCloseGuided = () => {
    Keyboard.dismiss();
    setGuidedQueue(null);
    setGuidedIndex(0);
    setEntryError(null);
  };

  const handleStartWalkthrough = () => {
    const queue =
      primaryRequest && requestedSites.length > 0
        ? dueRequestedSites.length > 0
          ? dueRequestedSites
          : requestedSites
        : GUIDED_WALKTHROUGH_ORDER;
    setGuidedMode("walkthrough");
    setGuidedQueue(queue);
    setGuidedIndex(0);
    populateSiteInputs(queue[0]);
  };

  const handleOpenSingleZone = (site: MeasurementSite) => {
    setGuidedMode("single");
    setGuidedQueue([site]);
    setGuidedIndex(0);
    populateSiteInputs(site);
  };

  const handleStepToIndex = (nextIdx: number) => {
    if (!guidedQueue || nextIdx < 0 || nextIdx >= guidedQueue.length) return;
    setGuidedIndex(nextIdx);
    populateSiteInputs(guidedQueue[nextIdx]);
  };

  const handleSaveGuided = async (advanceAfterSave: boolean) => {
    if (!activeSite || isSaving) return;
    setEntryError(null);

    const parsed = parseFloat(valueInput.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEntryError("Please enter a valid measurement.");
      return;
    }

    const valueCm = unit === "in" ? inchesToCm(parsed) : parsed;
    if (valueCm < 10 || valueCm > 300) {
      setEntryError(
        unit === "in"
          ? "Measurement must be between 4.0 and 118.0 in."
          : "Measurement must be between 10.0 and 300.0 cm."
      );
      return;
    }

    const isLastStep = Boolean(guidedQueue && guidedIndex >= guidedQueue.length - 1);
    const nextSite =
      advanceAfterSave && guidedQueue && !isLastStep ? guidedQueue[guidedIndex + 1] : null;

    setIsSaving(true);
    try {
      await upsertBodyMeasurement({
        site: activeSite,
        valueCm,
        measuredDate: todayUk,
        note: noteInput.trim() || null,
        requestId: primaryRequest?.id ?? null,
        userId,
      });
      await loadAll();
      triggerSaveTick();
      if (nextSite && guidedQueue) {
        setGuidedIndex((prev) => prev + 1);
        populateSiteInputs(nextSite);
      } else if (guidedMode === "walkthrough" && isLastStep) {
        handleCloseGuided();
      } else {
        Keyboard.dismiss();
      }
    } catch (err: unknown) {
      setEntryError(
        sanitiseUserFacingError(err, "Could not save measurement. Please try again.")
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteEntry = (entry: BodyMeasurement) => {
    if (!userId) return;
    showAppAlert(
      "Delete measurement?",
      `Remove ${formatMeasurementValue(entry.value_cm, unit)} logged on ${formatUkShortDate(
        entry.measured_date
      )}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await deleteBodyMeasurement(entry.id, userId);
              await loadAll();
              triggerSaveTick();
            } catch (err: unknown) {
              setEntryError(
                sanitiseUserFacingError(err, "Could not delete this measurement. Please try again.")
              );
            }
          },
        },
      ]
    );
  };

  const handleDismissRequest = () => {
    if (!primaryRequest) return;
    showAppAlert(
      "Dismiss coach check-in?",
      "This removes the reminder banner from your measurements screen. You can still log any site anytime.",
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Dismiss",
          style: "destructive",
          onPress: async () => {
            try {
              await dismissMeasurementRequest(primaryRequest.id);
              await loadAll();
            } catch (err: unknown) {
              setLoadError(
                sanitiseUserFacingError(err, "Could not dismiss this request right now.")
              );
            }
          },
        },
      ]
    );
  };

  const activeMeta = activeSite ? MEASUREMENT_SITE_MAP[activeSite] : null;
  const activeLatest = activeSite ? latestBySite[activeSite] : undefined;
  const isGuidedOpen = Boolean(guidedQueue && activeSite && activeMeta);

  useEffect(() => {
    if (isGuidedOpen) {
      guidedScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [isGuidedOpen]);
  const isLastGuidedStep = Boolean(guidedQueue && guidedIndex >= guidedQueue.length - 1);
  const nextSingleSite = useMemo(() => {
    if (guidedMode !== "single" || !activeSite) return null;
    if (primaryRequest && requestedSites.length > 0) {
      const due = dueRequestedSites.find((s) => s !== activeSite);
      if (due) return due;
      const reqIdx = requestedSites.indexOf(activeSite);
      return reqIdx >= 0 && reqIdx < requestedSites.length - 1
        ? requestedSites[reqIdx + 1]
        : null;
    }
    const idx = GUIDED_WALKTHROUGH_ORDER.indexOf(activeSite);
    return idx >= 0 && idx < GUIDED_WALKTHROUGH_ORDER.length - 1
      ? GUIDED_WALKTHROUGH_ORDER[idx + 1]
      : null;
  }, [guidedMode, activeSite, primaryRequest, requestedSites, dueRequestedSites]);

  const guidedCtaLabel =
    primaryRequest && requestedSites.length > 0
      ? dueRequestedSites.length > 0
        ? `Start ${CADENCE_LABELS[primaryRequest.cadence]} Check-In (${dueRequestedSites.length} due)`
        : `Review ${CADENCE_LABELS[primaryRequest.cadence]} Check-In (${requestedSites.length} sites)`
      : "Start Guided Check-In";

  const unrequestedSiteCount = useMemo(
    () => MEASUREMENT_SITES.filter((s) => !requestedSet.has(s.site)).length,
    [requestedSet]
  );

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScreenHeader
        title={isGuidedOpen && activeMeta ? activeMeta.label : "Body Measurements"}
        onBack={() => {
          if (isGuidedOpen) {
            handleCloseGuided();
            return;
          }
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace("/(tabs)" as any);
          }
        }}
        rightElement={
          <View style={[styles.unitSwitch, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
            {(["cm", "in"] as const).map((u) => {
              const active = unit === u;
              return (
                <TouchableOpacity
                  key={u}
                  activeOpacity={0.8}
                  onPress={() => void handleToggleUnit(u)}
                  style={[styles.unitBtn, active && { backgroundColor: colors.primary }]}
                >
                  <AppText style={[styles.unitBtnText, { color: active ? colors.onPrimary : colors.textSecondary }]}>
                    {u}
                  </AppText>
                </TouchableOpacity>
              );
            })}
          </View>
        }
      />

      {isGuidedOpen && activeSite && activeMeta ? (
        <ScrollView
          ref={guidedScrollRef}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scroll,
            { paddingBottom: Math.max(insets.bottom, 16) + 24 + (Platform.OS === "android" ? keyboardHeight : 0) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <BodyMeasurementGuideStage
            figure={figure}
            activeSite={activeSite}
            onChangeFigure={(next) => void handleToggleFigure(next)}
            compact={keyboardOpen}
          />
          <PendingSyncPill userId={userId} />

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, gap: 12 }]}>
            <View style={styles.guidedStepHeader}>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                  {guidedMode === "walkthrough" && guidedQueue
                    ? `${guidedIndex + 1} OF ${guidedQueue.length} · ${activeMeta.label.toUpperCase()}`
                    : "LOG MEASUREMENT"}
                </AppText>
                <AppText style={[styles.sheetTitle, { color: colors.text }]}>
                  {activeMeta.label}
                </AppText>
              </View>
              {activeLatest && (
                <View style={[styles.guidedStepBadge, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                  <AppText style={[styles.zoneMeta, { color: colors.textSecondary }]}>
                    Last: {formatMeasurementValue(activeLatest.value_cm, unit)}
                  </AppText>
                </View>
              )}
            </View>

            <AppText style={[styles.cueText, { color: colors.textSecondary }]}>
              {activeMeta.cue}
            </AppText>

            <View>
              <AppText style={[styles.inputLabel, { color: colors.textSecondary }]}>
                Today&apos;s reading ({unit})
              </AppText>
              <TextInput
                value={valueInput}
                onChangeText={(t) => {
                  setEntryError(null);
                  setValueInput(t);
                }}
                onFocus={() => {
                  setTimeout(() => guidedScrollRef.current?.scrollToEnd({ animated: true }), 100);
                }}
                keyboardType="decimal-pad"
                maxLength={6}
                placeholder={`e.g. ${unit === "in" ? activeMeta.exampleIn : activeMeta.exampleCm}`}
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.guidedInput,
                  {
                    color: colors.text,
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              />
            </View>

            {noteExpanded ? (
              <TextInput
                value={noteInput}
                onChangeText={setNoteInput}
                maxLength={280}
                placeholder="Optional note (e.g. morning fasted)"
                placeholderTextColor={colors.textMuted}
                onFocus={() => {
                  setTimeout(() => guidedScrollRef.current?.scrollToEnd({ animated: true }), 100);
                }}
                style={[
                  styles.noteInput,
                  {
                    color: colors.text,
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              />
            ) : (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => {
                  setNoteExpanded(true);
                  setTimeout(() => guidedScrollRef.current?.scrollToEnd({ animated: true }), 80);
                }}
                style={styles.addNoteToggle}
              >
                <AppText style={[styles.addNoteToggleText, { color: colors.primaryText }]}>
                  Add note
                </AppText>
              </TouchableOpacity>
            )}

            {entryError && (
              <View style={[styles.errorBox, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}>
                <AppText style={[styles.errorText, { color: colors.destructive }]}>{entryError}</AppText>
              </View>
            )}
            {guidedMode === "walkthrough" && guidedQueue ? (
              <View style={styles.guidedFooterRow}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isSaving || guidedIndex === 0}
                  onPress={() => handleStepToIndex(guidedIndex - 1)}
                  style={[
                    styles.guidedSecBtn,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderSubtle,
                      opacity: guidedIndex === 0 ? 0.4 : 1,
                    },
                  ]}
                >
                  <ChevronLeft size={16} color={colors.text} />
                  <AppText style={[styles.guidedSecBtnText, { color: colors.text }]}>Previous</AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={isSaving}
                  onPress={() => {
                    if (isLastGuidedStep) {
                      handleCloseGuided();
                    } else {
                      handleStepToIndex(guidedIndex + 1);
                    }
                  }}
                  style={[
                    styles.guidedSecBtn,
                    {
                      backgroundColor: colors.surfaceSubtle,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <AppText style={[styles.guidedSecBtnText, { color: colors.textSecondary }]}>Skip</AppText>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={isSaving}
                  onPress={() => void handleSaveGuided(true)}
                  style={[
                    styles.guidedPrimBtn,
                    { backgroundColor: colors.primary, opacity: isSaving ? 0.6 : 1 },
                  ]}
                >
                  {isSaving ? (
                    <ActivityIndicator color={colors.onPrimary} size="small" />
                  ) : (
                    <>
                      <AppText style={[styles.guidedPrimBtnText, { color: colors.onPrimary }]}>
                        {isLastGuidedStep ? "Save & Finish" : "Save & Next"}
                      </AppText>
                      {!isLastGuidedStep && <ChevronRight size={16} color={colors.onPrimary} />}
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ gap: 12 }}>
                <View style={styles.guidedFooterRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    disabled={isSaving}
                    onPress={handleCloseGuided}
                    style={[
                      styles.guidedSecBtn,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <AppText style={[styles.guidedSecBtnText, { color: colors.text }]}>Done</AppText>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.85}
                    disabled={isSaving}
                    onPress={() => void handleSaveGuided(false)}
                    style={[
                      styles.guidedPrimBtn,
                      { backgroundColor: colors.primary, opacity: isSaving ? 0.6 : 1 },
                    ]}
                  >
                    {isSaving ? (
                      <ActivityIndicator color={colors.onPrimary} size="small" />
                    ) : (
                      <AppText style={[styles.guidedPrimBtnText, { color: colors.onPrimary }]}>
                        Save
                      </AppText>
                    )}
                  </TouchableOpacity>
                </View>

                {nextSingleSite && (
                  <TouchableOpacity
                    activeOpacity={0.85}
                    disabled={isSaving}
                    onPress={() => handleOpenSingleZone(nextSingleSite)}
                    style={[
                      styles.nextDueBtn,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <AppText style={[styles.nextDueBtnText, { color: colors.textSecondary }]}>
                      Next Site: {MEASUREMENT_SITE_MAP[nextSingleSite]?.label || nextSingleSite}
                    </AppText>
                  </TouchableOpacity>
                )}

                {siteHistory.length > 0 && (
                  <View style={styles.historyWrap}>
                    <AppText style={[styles.summaryLabel, { color: colors.textMuted }]}>
                      RECENT ENTRIES{siteDeltaCm !== null ? ` · ${formatMeasurementDelta(siteDeltaCm, unit)}` : ""}
                    </AppText>
                    {siteHistory.slice(0, 6).map((item) => (
                      <View
                        key={item.id}
                        style={[styles.historyRow, { borderTopColor: colors.borderSubtle }]}
                      >
                        <View style={{ flex: 1 }}>
                          <AppText style={[styles.historyVal, { color: colors.text }]}>
                            {formatMeasurementValue(item.value_cm, unit)}
                          </AppText>
                          <AppText style={[styles.historyDate, { color: colors.textSecondary }]}>
                            {formatUkShortDate(item.measured_date)}
                            {item.note ? ` · ${item.note}` : ""}
                          </AppText>
                        </View>
                        <TouchableOpacity
                          onPress={() => handleDeleteEntry(item)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          accessibilityLabel="Delete measurement"
                        >
                          <Trash2 size={15} color={colors.destructive} />
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          {isOffline && (
            <OfflineNoticeBanner
              title="You're offline"
              message={
                measurements.length > 0
                  ? "Showing saved measurements. New entries will sync automatically when you're back online."
                  : "You can still log measurements offline. They'll sync automatically when you reconnect."
              }
            />
          )}
          <PendingSyncPill userId={userId} />
          <View style={[styles.summaryBar, { backgroundColor: colors.card, borderColor: requestProgress ? colors.primaryBorder : colors.cardBorder }]}>
            <View style={styles.summaryBarTop}>
              <View style={styles.summaryBarLeft}>
                {requestProgress ? (
                  <CheckCircle2 size={15} color={colors.primaryText} />
                ) : (
                  <Ruler size={15} color={colors.primaryText} />
                )}
                <AppText style={[styles.summaryBarText, { color: colors.text }]} numberOfLines={1}>
                  {requestProgress
                    ? requestProgress.isCompleteForCycle &&
                      (requestProgress.request.cadence === "weekly" ||
                        requestProgress.request.cadence === "fortnightly" ||
                        requestProgress.request.cadence === "monthly")
                      ? `${CADENCE_LABELS[requestProgress.request.cadence]} check-in complete`
                      : `${requestProgress.completedCount}/${requestProgress.totalCount} ${CADENCE_LABELS[requestProgress.request.cadence].toLowerCase()} check-in logged`
                    : `${progressSummary.trackedCount}/11 sites tracked`}
                  {progressSummary.latest &&
                  !(
                    requestProgress?.isCompleteForCycle &&
                    (requestProgress.request.cadence === "weekly" ||
                      requestProgress.request.cadence === "fortnightly" ||
                      requestProgress.request.cadence === "monthly")
                  )
                    ? ` · ${progressSummary.siteLabel} ${formatMeasurementValue(progressSummary.latest.value_cm, unit)}`
                    : ""}
                </AppText>
              </View>
              {requestProgress && (
                <TouchableOpacity
                  onPress={handleDismissRequest}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Dismiss check-in request"
                >
                  <X size={15} color={colors.textSecondary} />
                </TouchableOpacity>
              )}
            </View>
            {requestProgress?.request.note ? (
              <AppText style={[styles.requestNote, { color: colors.textSecondary }]} numberOfLines={2}>
                {requestProgress.request.note}
              </AppText>
            ) : null}
          </View>
          {loadError && (
            <View style={[styles.errorBox, { backgroundColor: colors.destructiveBg, borderColor: colors.destructive }]}>
              <AppText style={[styles.errorText, { color: colors.destructive }]}>{loadError}</AppText>
            </View>
          )}

          {!isLoading && (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handleStartWalkthrough}
              style={[styles.guidedCtaBtn, { backgroundColor: colors.primary }]}
            >
              <Play size={16} color={colors.onPrimary} fill={colors.onPrimary} />
              <AppText style={[styles.guidedCtaText, { color: colors.onPrimary }]}>
                {guidedCtaLabel}
              </AppText>
            </TouchableOpacity>
          )}

          {isLoading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
          <View style={{ gap: 12 }}>
            {requestedSites.length > 0 && (
              <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.primaryBorder, gap: 6 }]}>
                <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>
                  COACH REQUESTED ({loggedInCycleSites.length}/{requestedSites.length})
                </AppText>
                {requestedSites.map((site, idx) => {
                  const meta = MEASUREMENT_SITE_MAP[site];
                  if (!meta) return null;
                  const done = loggedCycleSet.has(site);
                  const entry = latestAndDeltaBySite[site];
                  const loggedToday = entry?.latest.measured_date === todayUk;
                  return (
                    <TouchableOpacity
                      key={`req-row-${site}`}
                      activeOpacity={0.8}
                      onPress={() => handleOpenSingleZone(site)}
                      style={[
                        styles.zoneRow,
                        idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                      ]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <AppText style={[styles.zoneTitle, { color: colors.text }]}>{meta.label}</AppText>
                          {loggedToday ? (
                            <View
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor: colors.primarySoft,
                                  borderColor: colors.primaryBorder,
                                },
                              ]}
                            >
                              <View style={[styles.todayCheckCircle, { backgroundColor: colors.primary }]}>
                                <Check size={9} color={colors.onPrimary} strokeWidth={3} />
                              </View>
                              <AppText style={[styles.statusPillText, { color: colors.primaryText }]}>
                                Today
                              </AppText>
                            </View>
                          ) : done && entry ? (
                            <View
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor: colors.surfaceSubtle,
                                  borderColor: colors.borderSubtle,
                                },
                              ]}
                            >
                              <AppText style={[styles.statusPillText, { color: colors.textMuted }]}>
                                {formatUkCompactDate(entry.latest.measured_date)}
                              </AppText>
                            </View>
                          ) : (
                            <View
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor: colors.surfaceSubtle,
                                  borderColor: colors.warning,
                                },
                              ]}
                            >
                              <AppText style={[styles.statusPillText, { color: colors.warning }]}>
                                Due
                              </AppText>
                            </View>
                          )}
                        </View>
                        <AppText style={[styles.zoneMeta, { color: colors.textSecondary }]}>
                          {entry
                            ? `${formatMeasurementValue(entry.latest.value_cm, unit)}${
                                entry.deltaCm !== null ? ` · ${formatMeasurementDelta(entry.deltaCm, unit)}` : ""
                              }`
                            : "Not logged yet"}
                        </AppText>
                      </View>
                      <View style={[styles.logPillBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                        <AppText style={[styles.logPillText, { color: colors.primaryText }]}>Log</AppText>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {requestedSites.length > 0 && unrequestedSiteCount > 0 && (
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => setOtherSitesExpanded((prev) => !prev)}
                style={[
                  styles.otherSitesToggle,
                  { backgroundColor: colors.card, borderColor: colors.cardBorder },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText style={[styles.zoneTitle, { color: colors.text }]}>
                    Other Sites (Optional)
                  </AppText>
                  <AppText style={[styles.zoneMeta, { color: colors.textSecondary }]}>
                    {unrequestedSiteCount} additional {unrequestedSiteCount === 1 ? "site" : "sites"}
                  </AppText>
                </View>
                {otherSitesExpanded ? (
                  <ChevronUp size={18} color={colors.textSecondary} />
                ) : (
                  <ChevronDown size={18} color={colors.textSecondary} />
                )}
              </TouchableOpacity>
            )}

            {(requestedSites.length === 0 || otherSitesExpanded) && (
              [
                { key: "upper", title: "UPPER BODY" },
                { key: "core", title: "CORE" },
                { key: "lower", title: "LOWER BODY" },
              ] as const
            ).map((grp) => {
              const sites = MEASUREMENT_SITES.filter(
                (s) => s.group === grp.key && !requestedSet.has(s.site)
              );
              if (sites.length === 0) return null;
              return (
                <View key={grp.key} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder, gap: 4 }]}>
                  <AppText style={[styles.eyebrow, { color: colors.textMuted, marginBottom: 4 }]}>
                    {grp.title}
                  </AppText>
                  {sites.map((meta, idx) => {
                    const entry = latestAndDeltaBySite[meta.site];
                    const loggedToday = entry?.latest.measured_date === todayUk;
                    return (
                      <TouchableOpacity
                        key={`list-${meta.site}`}
                        activeOpacity={0.8}
                        onPress={() => handleOpenSingleZone(meta.site)}
                        style={[
                          styles.zoneRow,
                          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSubtle },
                        ]}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                            <AppText style={[styles.zoneTitle, { color: colors.text }]}>{meta.label}</AppText>
                            {entry && (
                              loggedToday ? (
                                <View
                                  style={[
                                    styles.statusPill,
                                    {
                                      backgroundColor: colors.primarySoft,
                                      borderColor: colors.primaryBorder,
                                    },
                                  ]}
                                >
                                  <View style={[styles.todayCheckCircle, { backgroundColor: colors.primary }]}>
                                    <Check size={9} color={colors.onPrimary} strokeWidth={3} />
                                  </View>
                                  <AppText style={[styles.statusPillText, { color: colors.primaryText }]}>
                                    Today
                                  </AppText>
                                </View>
                              ) : (
                                <View
                                  style={[
                                    styles.statusPill,
                                    {
                                      backgroundColor: colors.surfaceSubtle,
                                      borderColor: colors.borderSubtle,
                                    },
                                  ]}
                                >
                                  <AppText style={[styles.statusPillText, { color: colors.textMuted }]}>
                                    {formatUkCompactDate(entry.latest.measured_date)}
                                  </AppText>
                                </View>
                              )
                            )}
                          </View>
                          <AppText style={[styles.zoneMeta, { color: colors.textSecondary }]}>
                            {entry
                              ? `${formatMeasurementValue(entry.latest.value_cm, unit)}${
                                  entry.deltaCm !== null ? ` · ${formatMeasurementDelta(entry.deltaCm, unit)}` : ""
                                }`
                              : "Not logged yet"}
                          </AppText>
                        </View>
                        <View style={[styles.logPillBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                          <AppText style={[styles.logPillText, { color: colors.text }]}>Log</AppText>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              );
            })}
          </View>
          )}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}


const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { padding: 16, gap: 14 },
  guidedCtaBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  guidedCtaText: {
    fontSize: 14.5,
    fontFamily: FONT_FAMILY.bold,
  },
  guidedStepHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  guidedStepBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  guidedInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 20,
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
  },
  guidedFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 2,
  },
  guidedSecBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
  },
  guidedSecBtnText: {
    fontSize: 13.5,
    fontFamily: FONT_FAMILY.semibold,
  },
  guidedPrimBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    borderRadius: 12,
    height: 46,
    paddingHorizontal: 14,
  },
  guidedPrimBtnText: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
  },
  summaryBar: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 5,
  },
  summaryBarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  summaryBarLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  summaryBarText: {
    flex: 1,
    fontSize: 13,
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
  },
  unitSwitch: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 2,
  },
  unitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  unitBtnText: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.bold,
  },
  errorBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.medium,
  },
  requestBanner: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  requestBannerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  requestBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  requestTitle: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
  },
  requestMeta: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.medium,
  },
  requestNote: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.regular,
    lineHeight: 17,
  },
  card: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 16,
    gap: 14,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  eyebrow: {
    fontSize: 11,
    fontFamily: FONT_FAMILY.bold,
    letterSpacing: 0.9,
  },
  viewToggle: {
    flexDirection: "row",
    borderRadius: 10,
    borderWidth: 1,
    padding: 2,
  },
  viewToggleBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  viewToggleText: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.semibold,
  },
  loadingWrap: {
    paddingVertical: 64,
    alignItems: "center",
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 14,
    gap: 12,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  sheetTitle: {
    fontSize: 20,
    fontFamily: FONT_FAMILY.bold,
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cueText: {
    fontSize: 13,
    fontFamily: FONT_FAMILY.regular,
    lineHeight: 19,
  },
  summaryStrip: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  summaryLabel: {
    fontSize: 10,
    fontFamily: FONT_FAMILY.bold,
    letterSpacing: 0.8,
  },
  summaryVal: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
  },
  inputLabel: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.semibold,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 16,
    fontFamily: FONT_FAMILY.semibold,
    fontVariant: ["tabular-nums"],
  },
  saveBtn: {
    borderRadius: 12,
    paddingHorizontal: 20,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: FONT_FAMILY.regular,
  },
  historyWrap: {
    gap: 6,
    marginTop: 4,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 9,
    borderTopWidth: 1,
    gap: 10,
  },
  historyVal: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
    fontVariant: ["tabular-nums"],
  },
  historyDate: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.regular,
    marginTop: 1,
  },
  zoneRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 11,
    gap: 10,
  },
  zoneTitle: {
    fontSize: 14,
    fontFamily: FONT_FAMILY.bold,
  },
  zoneMeta: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.medium,
    fontVariant: ["tabular-nums"],
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  todayCheckCircle: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  addNoteToggle: {
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  addNoteToggleText: {
    fontSize: 12.5,
    fontFamily: FONT_FAMILY.bold,
  },
  statusPillText: {
    fontSize: 10,
    fontFamily: FONT_FAMILY.bold,
  },
  nextDueBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  nextDueBtnText: {
    fontSize: 13,
    fontFamily: FONT_FAMILY.bold,
  },
  logPillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  logPillText: {
    fontSize: 12,
    fontFamily: FONT_FAMILY.bold,
  },
  inlineMapEntry: {
    borderTopWidth: 1,
    paddingTop: 12,
    gap: 10,
  },
  otherSitesToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 10,
  },
});


