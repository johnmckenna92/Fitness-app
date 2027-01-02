import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { Image } from "expo-image";
import * as Sharing from "expo-sharing";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Ruler } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PausedCoachingBanner } from "../components/coach/PausedCoachingBanner";
import { CoachHubTargetsSheet } from "../components/coach/CoachHubTargetsSheet";
import { showAppAlert } from "../components/CustomAlert";
import { ConsentDisclosureModal } from "../components/health/ConsentDisclosureModal";
import { validateHttpsCertUrl } from "../components/profile/CoachBioModal";
import { AppText } from "../components/ui/AppText";
import { OfflineNoticeBanner } from "../components/ui/OfflineNoticeBanner";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { triggerSaveTick } from "../components/ui/SaveTickOverlay";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { sanitiseUserFacingError } from "../services/offlineSyncEngine";
import { FONT_FAMILY } from "../constants/Typography";
import { getDailyTargets, useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useDailyBlueprint } from "../hooks/useDailyBlueprint";
import { useEntitlements } from "../hooks/useEntitlements";
import { buildAvatarCacheKey, getSecureAvatarUrl } from "../lib/storage";
import { supabase } from "../lib/supabase";
import {
  computeRequestCycleProgress,
  fetchActiveMeasurementRequests,
  fetchBodyMeasurements,
} from "../services/bodyMeasurementsService";
import {
  CoachContactDetails,
  fetchCoachDocuments,
  fetchMyCoachContactDetails,
  getSignedCoachDocumentUrl,
  markCoachDocumentsViewed,
} from "../services/coachHubService";
import { getOfflineReadCache } from "../services/offlineStore";
import { fetchPendingPhotoRequests } from "../services/progressPhotosService";
import { CoachDocument, CoachDocumentCategory } from "../types/database";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";
import { syncDailyActivitySummariesIfConsented } from "../utils/healthSync";
import { fetchLiveWearableData } from "../utils/wearableSync";

type HubTab = "info" | "documents";

const DAY_NAMES: Record<number, string> = {
  0: "Sun", 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat",
};

const CATEGORY_LABELS: Record<CoachDocumentCategory, string> = {
  training_plan: "Training Plan",
  nutrition_guide: "Nutrition Guide",
  check_in: "Check-In",
  protocol: "Guidance",
  general: "General",
};

const MIME_EXT_MAP: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const CIMSPA_URL_REGEX =
  /^https:\/\/(www\.|members\.|directory\.|register\.)?cimspa\.co\.uk(\/[^\s"'<>]*)?$/i;

function getUkDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value || "2026";
  const month = parts.find((p) => p.type === "month")?.value || "01";
  const day = parts.find((p) => p.type === "day")?.value || "01";
  return `${year}-${month}-${day}`;
}

function getUkWeekday(date: Date = new Date()): number {
  const short = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
  }).format(date);
  const map: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  return map[short] ?? date.getDay();
}

function formatCheckInCadence(days: number[]): string {
  const valid = Array.from(new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
  if (valid.length === 0) return "Check-ins: Weekly";
  const order = [1, 2, 3, 4, 5, 6, 0];
  valid.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (valid.length === 1) return `Check-ins: Every ${DAY_NAMES[valid[0]]}`;
  return `Check-ins: ${valid.map((d) => DAY_NAMES[d]).join(" & ")}`;
}

function getNextCheckInLabel(days: number[]): { label: string; isDueToday: boolean } {
  const valid = Array.from(new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
  if (valid.length === 0) return { label: "Weekly", isDueToday: false };
  const todayWd = getUkWeekday();
  if (valid.includes(todayWd)) return { label: "Today", isDueToday: true };
  for (let offset = 1; offset <= 7; offset++) {
    const wd = (todayWd + offset) % 7;
    if (valid.includes(wd)) return { label: DAY_NAMES[wd], isDueToday: false };
  }
  return { label: DAY_NAMES[valid[0]], isDueToday: false };
}

function resolveDocExtensionAndMime(doc: CoachDocument): { ext: string; mimeType: string } {
  const rawMime = typeof doc.mime_type === "string" ? doc.mime_type.trim().toLowerCase() : "";
  if (rawMime && MIME_EXT_MAP[rawMime]) return { ext: MIME_EXT_MAP[rawMime], mimeType: rawMime };
  const pathMatch = typeof doc.storage_path === "string"
    ? doc.storage_path.trim().toLowerCase().match(/\.([a-z0-9]{2,5})(?:$|\?)/)
    : null;
  const extFromPath = pathMatch?.[1];
  if (extFromPath === "jpg" || extFromPath === "jpeg") return { ext: "jpg", mimeType: "image/jpeg" };
  if (extFromPath === "png") return { ext: "png", mimeType: "image/png" };
  if (extFromPath === "webp") return { ext: "webp", mimeType: "image/webp" };
  return { ext: "pdf", mimeType: rawMime || "application/pdf" };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTabParam(raw?: string | string[]): HubTab {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return val === "documents" ? "documents" : "info";
}

export default function CoachHubScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const { profile, resolvedTrainerAvatarUrl, refreshProfile } = useAuth();
  const { colors } = useTheme();
  const { isOffline } = useNetworkStatus();
  const lastProfileRefreshRef = useRef<number>(0);
  const { isActiveTrainerLinked, hasFeature } = useEntitlements();
  const { isTrainingDay } = useDailyBlueprint();

  const rawTrainer = profile?.trainer;
  const trainer = Array.isArray(rawTrainer) ? rawTrainer[0] : rawTrainer;
  const trainerId = trainer?.id || profile?.trainer_id || null;
  const userId = profile?.id || null;

  const rawTabParam = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const [tabOverride, setTabOverride] = useState<{
    param: string | undefined;
    tab: HubTab;
  } | null>(null);
  const activeTab: HubTab =
    tabOverride && tabOverride.param === rawTabParam
      ? tabOverride.tab
      : parseTabParam(rawTabParam);
  const setActiveTab = (tab: HubTab) => {
    setTabOverride({ param: rawTabParam, tab });
  };

  const [fetchedAvatarUri, setFetchedAvatarUri] = useState<string | null>(
    trainer?.avatar_url || null
  );
  const avatarUri = resolvedTrainerAvatarUrl || fetchedAvatarUri;

  const [documents, setDocuments] = useState<CoachDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{ title: string; url: string } | null>(null);
  const [docCategoryFilter, setDocCategoryFilter] = useState<CoachDocumentCategory | "all">("all");

  const [contactDetails, setContactDetails] = useState<CoachContactDetails>({});
  const [hasHydrated, setHasHydrated] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [targetsSheetOpen, setTargetsSheetOpen] = useState(false);
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const [shareDisclosureOpen, setShareDisclosureOpen] = useState(false);
  const [healthConnected, setHealthConnected] = useState<boolean | null>(null);
  const [readiness, setReadiness] = useState({
    hasWeeklyWeighIn: false,
    loggedDaysCount: 0,
    pendingPhotoCount: 0,
    pendingMeasurementCount: 0,
    hasMeasurementRequests: false,
  });

  useEffect(() => {
    if (resolvedTrainerAvatarUrl) {
      return;
    }
    let mounted = true;
    async function loadAvatar() {
      if (trainer?.avatar_url) {
        try {
          const url = await getSecureAvatarUrl(trainer.avatar_url);
          if (mounted) setFetchedAvatarUri(url || trainer.avatar_url);
        } catch {
          if (mounted) setFetchedAvatarUri(trainer.avatar_url);
        }
      } else if (mounted) {
        setFetchedAvatarUri(null);
      }
    }
    void loadAvatar();
    return () => {
      mounted = false;
    };
  }, [trainer?.avatar_url, resolvedTrainerAvatarUrl]);

  const loadDocuments = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId || !trainerId) return;
    setLoadingDocs(true);
    setDocsError(null);
    try {
      const list = await fetchCoachDocuments(userId, trainerId);
      setDocuments(list);
    } catch (err: unknown) {
      setDocsError(
        sanitiseUserFacingError(err, "Could not load documents. Pull down to try again.")
      );
    } finally {
      setLoadingDocs(false);
    }
  }, [isActiveTrainerLinked, userId, trainerId]);

  const loadContactDetails = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId || !trainerId) return;
    try {
      const details = await fetchMyCoachContactDetails();
      setContactDetails(details);
    } catch {
      // Keep last known contact details on transient network failure
    }
  }, [isActiveTrainerLinked, userId, trainerId]);

  const loadReadiness = useCallback(async () => {
    if (!isActiveTrainerLinked || !userId) return;
    const sevenDaysAgo = new Date(Date.now() - 6 * 86400000);
    const startUkDate = getUkDateString(sevenDaysAgo);
    const startIso = `${startUkDate}T00:00:00.000Z`;

    let hasWeeklyWeighIn = false;
    let loggedDaysCount = 0;
    let pendingPhotoCount = 0;
    let pendingMeasurementCount = 0;
    let hasMeasurementRequests = false;

    try {
      const [weightsRes, logsRes, photoReqs, measReqs, measRows] = await Promise.all([
        (supabase as any)
          .from("weight_logs")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId)
          .gte("logged_at", startIso),
        supabase
          .from("daily_logs")
          .select("logged_at")
          .eq("user_id", userId)
          .gte("logged_at", startIso),
        fetchPendingPhotoRequests(userId).catch(() => []),
        fetchActiveMeasurementRequests(userId).catch(() => []),
        fetchBodyMeasurements(userId, 60).catch(() => []),
      ]);

      hasWeeklyWeighIn = (weightsRes.count ?? 0) > 0;
      const distinctDays = new Set<string>();
      for (const row of logsRes.data ?? []) {
        if (row?.logged_at) {
          distinctDays.add(getUkDateString(new Date(row.logged_at)));
        }
      }
      loggedDaysCount = distinctDays.size;
      pendingPhotoCount = photoReqs.length;
      const incompleteMeasReqs = measReqs.filter(
        (req) => !computeRequestCycleProgress(req, measRows).isCompleteForCycle
      );
      pendingMeasurementCount = incompleteMeasReqs.length;
      hasMeasurementRequests = measReqs.length > 0;
    } catch {
      const cachedWeights = await getOfflineReadCache<{ logged_at?: string }[]>(
        userId,
        "weight_logs_recent"
      ).catch(() => null);
      if (Array.isArray(cachedWeights)) {
        hasWeeklyWeighIn = cachedWeights.some(
          (w) => w?.logged_at && getUkDateString(new Date(w.logged_at)) >= startUkDate
        );
      }
    }

    setReadiness({
      hasWeeklyWeighIn,
      loggedDaysCount,
      pendingPhotoCount,
      pendingMeasurementCount,
      hasMeasurementRequests,
    });
  }, [isActiveTrainerLinked, userId]);

  useFocusEffect(
    useCallback(() => {
      if (!isActiveTrainerLinked || !userId || !trainerId) return;
      let active = true;
      const now = Date.now();
      if (now - lastProfileRefreshRef.current >= 15000) {
        lastProfileRefreshRef.current = now;
        void refreshProfile();
      }
      void Promise.all([
        loadDocuments(),
        loadContactDetails(),
        loadReadiness(),
        fetchLiveWearableData({ interactive: false })
          .then(async (res) => {
            if (!active) return;
            const connected = res.status === "synced";
            setHealthConnected(connected);
            const alreadyShared = Boolean((profile as any)?.share_activity_with_coach);
            if (connected && !alreadyShared) {
              const promptKey = `@coach_activity_share_prompted_${userId}`;
              const prompted = await AsyncStorage.getItem(promptKey).catch(() => null);
              if (!prompted && active) {
                await AsyncStorage.setItem(promptKey, "true").catch(() => {});
                setShareDisclosureOpen(true);
              }
            }
          })
          .catch(() => {}),
      ]).finally(() => {
        if (active) setHasHydrated(true);
      });
      return () => {
        active = false;
      };
    }, [isActiveTrainerLinked, userId, trainerId, profile, refreshProfile, loadDocuments, loadContactDetails, loadReadiness])
  );

  useFocusEffect(
    useCallback(() => {
      if (!isActiveTrainerLinked || !userId) return;
      if (activeTab === "documents") {
        void markCoachDocumentsViewed().catch(() => {});
      }
    }, [activeTab, isActiveTrainerLinked, userId])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadDocuments(), loadContactDetails(), loadReadiness()]);
    setRefreshing(false);
  };

const MAX_COACH_DOC_BYTES = 20 * 1024 * 1024;
const SAFE_PATH_SEGMENT_RE = /^[a-zA-Z0-9_-]+$/;

function decodeBase64Prefix(b64: string): number[] {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = b64.replace(/=+$/, "");
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = chars.indexOf(clean[i]);
    const c2 = chars.indexOf(clean[i + 1]);
    const c3 = i + 2 < clean.length ? chars.indexOf(clean[i + 2]) : -1;
    const c4 = i + 3 < clean.length ? chars.indexOf(clean[i + 3]) : -1;
    if (c1 < 0 || c2 < 0) break;
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) bytes.push(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) bytes.push(((c3 & 3) << 6) | c4);
  }
  return bytes;
}

function verifyMagicBytes(bytes: number[], ext: string): boolean {
  if (ext === "pdf") {
    return bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
  }
  if (ext === "jpg" || ext === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (ext === "png") {
    return bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (ext === "webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  return false;
}

  const handleOpenDocument = async (doc: CoachDocument) => {
    if (!isActiveTrainerLinked || !userId || !trainerId) return;
    if (doc.client_id !== userId || doc.trainer_id !== trainerId) {
      showAppAlert("Access Restricted", "This document is no longer available.");
      return;
    }

    setOpeningDocId(doc.id);
    try {
      const { ext, mimeType } = resolveDocExtensionAndMime(doc);
      const cacheRoot = FileSystem.cacheDirectory;
      if (!cacheRoot) {
        throw new Error("Local cache directory unavailable.");
      }

      const safeUserDir = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
      const safeDocId = doc.id.replace(/[^a-zA-Z0-9_-]/g, "_");
      const safeTitle = (doc.title || "document")
        .replace(/[^a-zA-Z0-9_-]/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 48) || "document";

      if (!SAFE_PATH_SEGMENT_RE.test(safeUserDir) || !SAFE_PATH_SEGMENT_RE.test(safeDocId) || !SAFE_PATH_SEGMENT_RE.test(safeTitle)) {
        throw new Error("Invalid local document identifier.");
      }

      const userDocsDir = `${cacheRoot}coach-docs/${safeUserDir}`;
      await FileSystem.makeDirectoryAsync(userDocsDir, { intermediates: true });

      const localUri = `${userDocsDir}/${safeDocId}_${safeTitle}.${ext}`;
      if (!localUri.startsWith(`${userDocsDir}/`) || localUri.includes("..")) {
        throw new Error("Invalid document cache path.");
      }

      let needsDownload = true;
      const existingInfo = await FileSystem.getInfoAsync(localUri);
      if (existingInfo.exists && typeof existingInfo.size === "number" && existingInfo.size > 0 && existingInfo.size <= MAX_COACH_DOC_BYTES) {
        needsDownload = false;
      } else if (existingInfo.exists) {
        await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
      }

      if (needsDownload) {
        const signedUrl = await getSignedCoachDocumentUrl(doc.storage_path);
        const downloadRes = await FileSystem.downloadAsync(signedUrl, localUri);
        if (downloadRes.status !== 200) {
          await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
          throw new Error("Document download failed.");
        }
      }

      const fileInfo = await FileSystem.getInfoAsync(localUri);
      const fileSize = fileInfo.exists && typeof fileInfo.size === "number" ? fileInfo.size : 0;
      if (!fileInfo.exists || fileSize <= 0 || fileSize > MAX_COACH_DOC_BYTES) {
        await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
        throw new Error("Document file is empty or exceeds the 20 MB limit.");
      }

      const headerB64 = await FileSystem.readAsStringAsync(localUri, {
        encoding: FileSystem.EncodingType.Base64,
        position: 0,
        length: 16,
      });
      const headerBytes = decodeBase64Prefix(headerB64);
      if (!verifyMagicBytes(headerBytes, ext)) {
        await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
        throw new Error("Document format could not be verified.");
      }

      if (mimeType.startsWith("image/")) {
        setImagePreview({ title: doc.title, url: localUri });
        return;
      }

      setIsIntentionalBackground(true);
      if (Platform.OS === "android" && mimeType === "application/pdf") {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const IntentLauncher = require("expo-intent-launcher");
          const startActivity = IntentLauncher?.startActivityAsync ?? IntentLauncher?.default?.startActivityAsync;
          if (typeof startActivity === "function") {
            const contentUri = await FileSystem.getContentUriAsync(localUri);
            await startActivity("android.intent.action.VIEW", {
              data: contentUri,
              flags: 1, // FLAG_GRANT_READ_URI_PERMISSION (read-only)
              type: "application/pdf",
            });
            return;
          }
        } catch {
          // Fall through cleanly to Sharing.shareAsync if no PDF viewer or module unavailable
        }
      }

      await Sharing.shareAsync(localUri, {
        UTI: mimeType === "application/pdf" ? "com.adobe.pdf" : undefined,
        mimeType,
        dialogTitle: doc.title,
      });
    } catch {
      showAppAlert("Could Not Open Document", "Unable to load this document right now.");
    } finally {
      setOpeningDocId(null);
    }
  };

  const handleOpenExternalUrl = async (url: string) => {
    try {
      setIsIntentionalBackground(true);
      await WebBrowser.openBrowserAsync(url);
    } catch {
      showAppAlert("Could Not Open Link", "Unable to open this link on your device.");
    }
  };

  const handleOpenSchemeUrl = async (url: string) => {
    try {
      setIsIntentionalBackground(true);
      await Linking.openURL(url);
    } catch {
      showAppAlert("Could Not Open App", "No compatible app is available to handle this action.");
    }
  };

  const coachName = trainer?.full_name?.trim() || "Your Coach";
  const coachFirstName = coachName.split(/\s+/)[0] || "Coach";

  const checkInDays = Array.isArray(trainer?.coach_check_in_days) ? trainer.coach_check_in_days : [];
  const credentials: string[] = Array.isArray(trainer?.credentials)
    ? trainer.credentials.filter((c: unknown): c is string => typeof c === "string" && c.trim().length > 0)
    : [];
  const certLinks: { label: string; url: string }[] = Array.isArray(trainer?.certification_links)
    ? trainer.certification_links
        .map((item: any) => ({
          label: item?.label?.trim() || item?.title?.trim() || "View Verification",
          url: validateHttpsCertUrl(item?.url),
        }))
        .filter((item: { label: string; url: string | null }): item is { label: string; url: string } => Boolean(item.url))
    : [];
  const rawCimspa = typeof trainer?.cimspa_directory_url === "string" ? trainer.cimspa_directory_url.trim() : "";
  const cimspaUrl = rawCimspa && CIMSPA_URL_REGEX.test(rawCimspa) ? rawCimspa : null;

  const contactTiles = useMemo(() => {
    const tiles: { key: string; label: string; sub: string; icon: keyof typeof Ionicons.glyphMap; onPress: () => void }[] = [];
    if (contactDetails.whatsapp) {
      const digits = contactDetails.whatsapp.replace(/\D/g, "");
      if (digits) {
        tiles.push({
          key: "whatsapp",
          label: "WhatsApp",
          sub: contactDetails.whatsapp,
          icon: "logo-whatsapp",
          onPress: () => void handleOpenExternalUrl(`https://wa.me/${digits}`),
        });
      }
    }
    if (contactDetails.phone) {
      tiles.push({
        key: "phone",
        label: "Call",
        sub: contactDetails.phone,
        icon: "call-outline",
        onPress: () => void handleOpenSchemeUrl(`tel:${contactDetails.phone}`),
      });
    }
    if (contactDetails.email) {
      tiles.push({
        key: "email",
        label: "Email",
        sub: contactDetails.email,
        icon: "mail-outline",
        onPress: () => void handleOpenSchemeUrl(`mailto:${contactDetails.email}`),
      });
    }
    if (contactDetails.website) {
      tiles.push({
        key: "website",
        label: "Booking",
        sub: contactDetails.website.replace(/^https?:\/\//i, ""),
        icon: "globe-outline",
        onPress: () => void handleOpenExternalUrl(contactDetails.website!),
      });
    }
    if (contactDetails.instagram) {
      const cleanHandle = contactDetails.instagram.replace(/^@+/, "");
      if (cleanHandle) {
        tiles.push({
          key: "instagram",
          label: "Instagram",
          sub: `@${cleanHandle}`,
          icon: "logo-instagram",
          onPress: () => void handleOpenExternalUrl(`https://instagram.com/${cleanHandle}`),
        });
      }
    }
    return tiles;
  }, [contactDetails]);

  const activeTools = useMemo(() => {
    const list: { key: string; title: string; summary: string; icon: keyof typeof Ionicons.glyphMap; route: string }[] = [];
    if (hasFeature("flex_stack_builder")) {
      list.push({
        key: "build_stack",
        title: "Build Your Stack",
        summary: "Fit My Limits, Weekly Flex Reserve & unlimited saved stacks",
        icon: "layers-outline",
        route: "/build-stack",
      });
    }
    if (hasFeature("smart_label_scanner")) {
      list.push({
        key: "scanner",
        title: "Smart Recipe Scanner",
        summary: "Turn nutrition labels and notes into private recipes",
        icon: "scan-outline",
        route: "/recipe/import-ocr",
      });
    }
    if (hasFeature("cooking_mode")) {
      list.push({
        key: "cooking_mode",
        title: "Cook Mode",
        summary: "Step-by-step hands-free cooking view on every recipe",
        icon: "flame-outline",
        route: "/(tabs)/recipes",
      });
    }
    if (hasFeature("adaptive_training_blueprint") || hasFeature("dynamic_activity_level")) {
      list.push({
        key: "adaptive_days",
        title: "Adaptive Training Days",
        summary: "Automatic training-day and 7-day step target scaling",
        icon: "flash-outline",
        route: "/daily-blueprint",
      });
    }
    return list;
  }, [hasFeature]);

  const unreadDocsCount = useMemo(
    () => documents.filter((d) => !d.viewed_by_client_at).length,
    [documents]
  );

  const docCategories = useMemo(() => {
    const cats = new Set<CoachDocumentCategory>();
    for (const d of documents) cats.add(d.category);
    return Array.from(cats);
  }, [documents]);

  const filteredDocuments = useMemo(
    () => (docCategoryFilter === "all" ? documents : documents.filter((d) => d.category === docCategoryFilter)),
    [documents, docCategoryFilter]
  );

  const trainingTargets = useMemo(() => getDailyTargets(profile, true), [profile]);
  const restTargets = useMemo(() => getDailyTargets(profile, false), [profile]);
  const coachingTitle = trainer?.coaching_title?.trim() || "Personal Trainer";
  const checkInCadenceLabel = formatCheckInCadence(checkInDays);
  const nextCheckIn = getNextCheckInLabel(checkInDays);

  const checklistItems = useMemo(() => {
    const items: { key: string; label: string; detail: string; done: boolean; route: string }[] = [
      {
        key: "weigh_in",
        label: "Weekly weigh-in",
        detail: readiness.hasWeeklyWeighIn ? "Logged in the last 7 days" : "Log a weigh-in",
        done: readiness.hasWeeklyWeighIn,
        route: "/weight",
      },
      {
        key: "food_logs",
        label: "Weekly food logs",
        detail: `${readiness.loggedDaysCount}/7 days logged`,
        done: readiness.loggedDaysCount >= 5,
        route: "/(tabs)/log-food",
      },
    ];
    if (readiness.pendingPhotoCount > 0) {
      items.push({
        key: "photos",
        label: "Progress photo check-in",
        detail: `${readiness.pendingPhotoCount} requested`,
        done: false,
        route: "/progress-photos",
      });
    }
    if (readiness.hasMeasurementRequests) {
      const done = readiness.pendingMeasurementCount === 0;
      items.push({
        key: "measurements",
        label: "Body measurements check-in",
        detail: done
          ? "Completed for this cycle"
          : `${readiness.pendingMeasurementCount} requested`,
        done,
        route: "/body-measurements",
      });
    }
    return items;
  }, [readiness]);

  const completedChecklistCount = checklistItems.filter((i) => i.done).length;
  const readinessPct = checklistItems.length > 0 ? completedChecklistCount / checklistItems.length : 1;
  const isReadyForReview = completedChecklistCount === checklistItems.length;

  if (!isActiveTrainerLinked || !trainerId) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHeader title="Coach Hub" />
        <View style={styles.emptyCenter}>
          <Ionicons name="person-outline" size={40} color={colors.textMuted} />
          <AppText style={[styles.emptyTitle, { color: colors.text }]}>
            No Active Coach Linked
          </AppText>
          <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
            Link with a personal trainer using an invite code to access their profile, contact details, and shared documents.
          </AppText>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.replace("/profile/link-coach" as any)}
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
          >
            <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              Link a Coach
            </AppText>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader title="Coach Hub" />

      {/* 1. Segmented Tabs: Coach | Documents (N) */}
      <View style={[styles.tabBarWrap, { borderBottomColor: colors.borderSubtle }]}>
        <View style={[styles.tabBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          {(
            [
              { key: "info", label: "Coach" },
              { key: "documents", label: `Documents (${documents.length})` },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.8}
                onPress={() => setActiveTab(tab.key)}
                style={[styles.tabItem, active && { backgroundColor: colors.primary }]}
              >
                <View style={styles.tabLabelRow}>
                  <AppText
                    numberOfLines={1}
                    style={[
                      styles.tabLabel,
                      { color: active ? colors.onPrimary : colors.textSecondary },
                    ]}
                  >
                    {tab.label}
                  </AppText>
                  {tab.key === "documents" && unreadDocsCount > 0 && (
                    <View
                      style={[
                        styles.unreadDot,
                        { backgroundColor: active ? colors.onPrimary : colors.primary },
                      ]}
                    />
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>



      {isOffline && (
        <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
          <OfflineNoticeBanner
            title="You're offline"
            message="Showing cached coach details and document list. Connect to download unopened files."
          />
        </View>
      )}
      {docsError && (
        <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
          <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle, padding: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <AppText style={{ flex: 1, fontSize: 12.5, color: colors.textSecondary }}>{docsError}</AppText>
            <TouchableOpacity onPress={() => void loadDocuments()} activeOpacity={0.8}>
              <AppText style={{ fontSize: 12.5, fontWeight: "700", color: colors.primaryText }}>Retry</AppText>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!hasHydrated ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : activeTab === "info" && (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          <PausedCoachingBanner />
          {/* 2. Compact Hero Card + 2-Per-Row Contact Grid */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.heroRow}>
              {avatarUri ? (
                <Image
                  source={{ uri: avatarUri, cacheKey: buildAvatarCacheKey(trainerId, trainer?.avatar_url) }}
                  style={styles.heroAvatar}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={0}
                />
              ) : (
                <View style={[styles.heroAvatar, styles.heroAvatarFallback, { backgroundColor: colors.primarySoft }]}>
                  <AppText style={[styles.heroInitial, { color: colors.primaryText }]}>
                    {coachFirstName.charAt(0).toUpperCase()}
                  </AppText>
                </View>
              )}
              <View style={styles.heroTextWrap}>
                <AppText style={[styles.heroName, { color: colors.text }]} numberOfLines={1}>
                  {coachName}
                </AppText>
                <AppText style={[styles.heroSubtitle, { color: colors.textSecondary }]} numberOfLines={1}>
                  {coachingTitle}
                </AppText>
                <AppText style={[styles.heroCadence, { color: colors.textMuted }]} numberOfLines={1}>
                  {checkInCadenceLabel}
                  {trainer?.coach_working_hours?.trim() ? ` · ${trainer.coach_working_hours.trim()}` : ""}
                </AppText>
              </View>
            </View>

            {contactTiles.length > 0 && (
              <View style={styles.contactGrid}>
                {contactTiles.map((tile, idx) => {
                  const isOddLast = contactTiles.length % 2 === 1 && idx === contactTiles.length - 1;
                  return (
                    <TouchableOpacity
                      key={tile.key}
                      activeOpacity={0.8}
                      onPress={tile.onPress}
                      style={[
                        styles.contactTile,
                        isOddLast && styles.contactTileFull,
                        { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle },
                      ]}
                    >
                      <Ionicons name={tile.icon} size={17} color={colors.primaryText} />
                      <View style={styles.contactTileText}>
                        <AppText style={[styles.contactTileLabel, { color: colors.text }]} numberOfLines={1}>
                          {tile.label}
                        </AppText>
                        <AppText style={[styles.contactTileSub, { color: colors.textMuted }]} numberOfLines={1}>
                          {tile.sub}
                        </AppText>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {contactDetails.note ? (
              <AppText style={[styles.contactNote, { color: colors.textSecondary }]}>
                {contactDetails.note}
              </AppText>
            ) : null}
          </View>

          {/* 3. Pinned Coach's Note Card (uniform 1px hairline border, zero accent stripe) */}
          {(trainer?.protocol_notes || profile?.pt_notes) ? (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <View style={styles.cardHeaderRow}>
                <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>COACH&apos;S NOTE</AppText>
                {trainer?.updated_at ? (
                  <AppText style={[styles.noteTimestamp, { color: colors.textMuted }]}>
                    Updated {new Date(trainer.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </AppText>
                ) : null}
              </View>
              {trainer?.protocol_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{trainer.protocol_notes}</AppText>
              ) : null}
              {profile?.pt_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{profile.pt_notes}</AppText>
              ) : null}
            </View>
          ) : null}

          {/* 4. Weekly Check-In Readiness Card */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <View style={styles.cardHeaderRow}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>WEEKLY CHECK-IN READINESS</AppText>
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor: isReadyForReview ? colors.primarySoft : colors.surfaceSubtle,
                    borderColor: isReadyForReview ? colors.primaryBorder : colors.borderSubtle,
                  },
                ]}
              >
                <AppText
                  style={[
                    styles.statusPillText,
                    { color: isReadyForReview ? colors.primaryText : colors.textSecondary },
                  ]}
                >
                  {isReadyForReview
                    ? "Ready for Review"
                    : nextCheckIn.isDueToday
                      ? "Check-In Open"
                      : `Due ${nextCheckIn.label}`}
                </AppText>
              </View>
            </View>

            <View style={[styles.progressTrack, { backgroundColor: colors.surfaceSubtle }]}>
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: colors.primary, width: `${Math.round(readinessPct * 100)}%` },
                ]}
              />
            </View>

            <View style={styles.checklistWrap}>
              {checklistItems.map((item, idx) => (
                <TouchableOpacity
                  key={item.key}
                  activeOpacity={0.75}
                  onPress={() => router.push(item.route as any)}
                  style={[
                    styles.checklistRow,
                    idx < checklistItems.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
                  ]}
                >
                  <Ionicons
                    name={item.done ? "checkmark-circle" : "ellipse-outline"}
                    size={18}
                    color={item.done ? colors.primary : colors.textMuted}
                  />
                  <View style={{ flex: 1 }}>
                    <AppText style={[styles.checklistLabel, { color: colors.text }]}>{item.label}</AppText>
                    <AppText style={[styles.checklistDetail, { color: colors.textMuted }]}>{item.detail}</AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {/* 7. Collapsed-by-Default About & Credentials Accordion */}
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => setAboutExpanded((prev) => !prev)}
              style={styles.accordionHeader}
            >
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>ABOUT &amp; CREDENTIALS</AppText>
              <Ionicons name={aboutExpanded ? "chevron-up" : "chevron-down"} size={18} color={colors.textMuted} />
            </TouchableOpacity>

            {aboutExpanded && (
              <View style={styles.accordionBody}>
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
                  {trainer?.trainer_bio?.trim() || "Your coach has not added a bio yet."}
                </AppText>

                {credentials.length > 0 && (
                  <View style={{ gap: 4, marginTop: 4 }}>
                    <AppText style={[styles.subLabel, { color: colors.textMuted }]}>QUALIFICATIONS</AppText>
                    {credentials.map((cred, idx) => (
                      <AppText key={idx} style={[styles.bodyText, { color: colors.text }]}>• {cred}</AppText>
                    ))}
                  </View>
                )}

                {cimspaUrl && (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => void handleOpenExternalUrl(cimspaUrl)}
                    style={[styles.certBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                  >
                    <Ionicons name="open-outline" size={15} color={colors.primaryText} />
                    <AppText style={[styles.certBtnText, { color: colors.primaryText }]}>
                      CIMSPA Practitioner Directory
                    </AppText>
                  </TouchableOpacity>
                )}

                {certLinks.map((link, idx) => (
                  <TouchableOpacity
                    key={`cert-${idx}`}
                    activeOpacity={0.8}
                    onPress={() => void handleOpenExternalUrl(link.url)}
                    style={[styles.certBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="open-outline" size={15} color={colors.primaryText} />
                    <AppText style={[styles.certBtnText, { color: colors.text }]}>{link.label}</AppText>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* 5. Grouped Your Coaching Card */}
          <View style={[styles.card, styles.groupedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, styles.groupedEyebrow, { color: colors.primaryText }]}>
              YOUR COACHING
            </AppText>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => router.navigate("/(tabs)/training" as any)}
              style={[styles.groupRow, { borderBottomColor: colors.borderSubtle }]}
            >
              <Ionicons name="barbell-outline" size={18} color={colors.primaryText} />
              <AppText style={[styles.groupRowText, { color: colors.text }]}>Your Training Programme</AppText>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => setTargetsSheetOpen(true)}
              style={[styles.groupRow, { borderBottomColor: colors.borderSubtle }]}
            >
              <Ionicons name="nutrition-outline" size={18} color={colors.primaryText} />
              <AppText style={[styles.groupRowText, { color: colors.text }]}>Coach-Set Targets</AppText>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => router.push("/progress-photos" as any)}
              style={[styles.groupRow, { borderBottomColor: colors.borderSubtle }]}
            >
              <Ionicons name="camera-outline" size={18} color={colors.primaryText} />
              <AppText style={[styles.groupRowText, { color: colors.text }]}>Progress Photos</AppText>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => router.push("/body-measurements" as any)}
              style={[styles.groupRow, { borderBottomColor: colors.borderSubtle }]}
            >
              <Ruler size={18} color={colors.primaryText} />
              <AppText style={[styles.groupRowText, { color: colors.text }]}>Body Measurements</AppText>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => {
                if ((profile as any)?.share_activity_with_coach) {
                  router.push("/health-sync" as any);
                } else if (healthConnected === false) {
                  router.push("/health-sync" as any);
                } else {
                  setShareDisclosureOpen(true);
                }
              }}
              style={styles.groupRowLast}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={colors.primaryText} />
              <AppText style={[styles.groupRowText, { color: colors.text }]}>Activity Sharing</AppText>
              <AppText
                style={{
                  fontFamily: FONT_FAMILY.bold,
                  fontSize: 12,
                  color: (profile as any)?.share_activity_with_coach ? colors.primaryText : colors.textMuted,
                }}
              >
                {(profile as any)?.share_activity_with_coach ? "On" : "Off"}
              </AppText>
              <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          {/* 6. Positive-Only Active Tools Card (hidden if 0 optional tools active) */}
          {activeTools.length > 0 && (
            <View style={[styles.card, styles.groupedCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <AppText style={[styles.eyebrow, styles.groupedEyebrow, { color: colors.primaryText }]}>
                ACTIVE TOOLS
              </AppText>
              {activeTools.map((tool, idx) => {
                const isLast = idx === activeTools.length - 1;
                return (
                  <TouchableOpacity
                    key={tool.key}
                    activeOpacity={0.75}
                    onPress={() => router.push(tool.route as any)}
                    style={[
                      isLast ? styles.toolRowLast : styles.toolRow,
                      !isLast && { borderBottomColor: colors.borderSubtle },
                    ]}
                  >
                    <Ionicons name={tool.icon} size={18} color={colors.primaryText} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <AppText style={[styles.groupRowText, { color: colors.text }]}>{tool.title}</AppText>
                      <AppText style={[styles.toolSummary, { color: colors.textSecondary }]} numberOfLines={2}>
                        {tool.summary}
                      </AppText>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textMuted} style={{ marginTop: 2 }} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() =>
              router.push({
                pathname: "/profile/my-coach",
                params: { returnTo: "/coach-hub" },
              } as any)
            }
            style={[styles.manageLinkBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
          >
            <AppText style={[styles.manageLinkText, { color: colors.textSecondary }]}>Manage Coach Link</AppText>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        </ScrollView>
      )}

      {hasHydrated && activeTab === "documents" && (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          {loadingDocs && documents.length === 0 ? (
            <View style={styles.centerState}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : documents.length === 0 ? (
            <View style={[styles.card, styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <Ionicons name="document-text-outline" size={34} color={colors.textMuted} />
              <AppText style={[styles.emptyTitle, { color: colors.text }]}>No Documents Yet</AppText>
              <AppText style={[styles.emptySub, { color: colors.textSecondary }]}>
                Plans, guides, and check-in files shared by {coachFirstName} will appear here.
              </AppText>
            </View>
          ) : (
            <>
              {docCategories.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}
                >
                  {(["all", ...docCategories] as const).map((cat) => {
                    const active = docCategoryFilter === cat;
                    return (
                      <TouchableOpacity
                        key={cat}
                        activeOpacity={0.8}
                        onPress={() => setDocCategoryFilter(cat)}
                        style={[
                          styles.filterChip,
                          {
                            backgroundColor: active ? colors.primary : colors.surfaceSubtle,
                            borderColor: active ? colors.primary : colors.borderSubtle,
                          },
                        ]}
                      >
                        <AppText
                          style={[
                            styles.filterChipText,
                            { color: active ? colors.onPrimary : colors.textSecondary },
                          ]}
                        >
                          {cat === "all" ? "All" : CATEGORY_LABELS[cat]}
                        </AppText>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}
              {filteredDocuments.map((doc) => {
              const isPdf = doc.mime_type === "application/pdf";
              const isOpening = openingDocId === doc.id;
              return (
                <TouchableOpacity
                  key={doc.id}
                  activeOpacity={0.8}
                  onPress={() => void handleOpenDocument(doc)}
                  disabled={isOpening}
                  style={[styles.docCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
                >
                  <View
                    style={[
                      styles.docIconWrap,
                      {
                        backgroundColor: colors.surfaceSubtle,
                        borderColor: colors.borderSubtle,
                        borderWidth: 1,
                      },
                    ]}
                  >
                    <Ionicons
                      name={isPdf ? "document-text-outline" : "image-outline"}
                      size={20}
                      color={colors.text}
                    />
                  </View>
                  <View style={styles.docMeta}>
                    <AppText style={[styles.docTitle, { color: colors.text }]} numberOfLines={2}>
                      {doc.title}
                    </AppText>
                    <AppText style={[styles.docSub, { color: colors.textSecondary }]} numberOfLines={1}>
                      {CATEGORY_LABELS[doc.category]} · {formatFileSize(doc.file_size_bytes)} ·{" "}
                      {new Date(doc.created_at).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </AppText>
                  </View>
                  {isOpening ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons name="open-outline" size={18} color={colors.textMuted} />
                  )}
                </TouchableOpacity>
              );
              })}
            </>
          )}
        </ScrollView>
      )}

      <CoachHubTargetsSheet
        visible={targetsSheetOpen}
        onClose={() => setTargetsSheetOpen(false)}
        trainingTargets={trainingTargets}
        restTargets={restTargets}
        isTrainingDayToday={isTrainingDay}
      />

      <ConsentDisclosureModal
        visible={shareDisclosureOpen}
        mode="coach_share"
        coachName={coachName}
        onCancel={() => setShareDisclosureOpen(false)}
        onConfirm={() => {
          setShareDisclosureOpen(false);
          if (!userId) return;
          void (async () => {
            const nowIso = new Date().toISOString();
            const { error } = await supabase
              .from("profiles")
              .update({
                share_activity_with_coach: true,
                share_activity_with_coach_consented_at: nowIso,
              } as any)
              .eq("id", userId);
            if (!error) {
              await syncDailyActivitySummariesIfConsented(userId, {
                ...(profile as any),
                share_activity_with_coach: true,
              });
              await refreshProfile();
              triggerSaveTick();
            }
          })();
        }}
      />

      <Modal
        visible={Boolean(imagePreview)}
        transparent
        animationType="fade"
        onRequestClose={() => setImagePreview(null)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { paddingTop: insets.top + 8, borderBottomColor: colors.borderSubtle }]}>
            <AppText style={[styles.modalTitle, { color: colors.text }]} numberOfLines={1}>
              {imagePreview?.title || "Document"}
            </AppText>
            <TouchableOpacity
              onPress={() => setImagePreview(null)}
              style={[styles.modalCloseBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
              accessibilityLabel="Close document preview"
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </TouchableOpacity>
          </View>
          {imagePreview?.url ? (
            <Image
              source={{ uri: imagePreview.url }}
              style={styles.modalImage}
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
  tabBarWrap: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1 },
  tabBar: { flexDirection: "row", borderRadius: 14, borderWidth: 1, padding: 4, gap: 4 },
  tabItem: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  tabLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  tabLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  scroll: { padding: 16, gap: 12 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 10 },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  heroAvatar: { width: 56, height: 56, borderRadius: 28 },
  heroAvatarFallback: { alignItems: "center", justifyContent: "center" },
  heroInitial: { fontFamily: FONT_FAMILY.extrabold, fontSize: 22 },
  heroTextWrap: { flex: 1, gap: 2 },
  heroName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 17 },
  heroSubtitle: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  heroCadence: { fontFamily: FONT_FAMILY.medium, fontSize: 12 },
  contactGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  contactTile: {
    width: "48.5%",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  contactTileFull: { width: "100%" },
  contactTileText: { flex: 1, gap: 1 },
  contactTileLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  contactTileSub: { fontFamily: FONT_FAMILY.regular, fontSize: 11 },
  contactNote: { fontFamily: FONT_FAMILY.regular, fontSize: 12, lineHeight: 17, marginTop: 2 },
  cardHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  noteTimestamp: { fontFamily: FONT_FAMILY.medium, fontSize: 11, fontVariant: ["tabular-nums"] },
  statusPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 },
  statusPillText: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  progressTrack: { height: 6, borderRadius: 999, overflow: "hidden" },
  progressFill: { height: "100%", borderRadius: 999 },
  checklistWrap: { marginTop: 2 },
  checklistRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  checklistLabel: { fontFamily: FONT_FAMILY.semibold, fontSize: 13.5 },
  checklistDetail: { fontFamily: FONT_FAMILY.regular, fontSize: 12, fontVariant: ["tabular-nums"] },
  groupedCard: { padding: 0, overflow: "hidden", gap: 0 },
  groupedEyebrow: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  groupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    minHeight: 48,
    borderBottomWidth: 1,
  },
  groupRowLast: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, minHeight: 48 },
  groupRowText: { flex: 1, fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  toolRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolRowLast: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  toolSummary: { fontFamily: FONT_FAMILY.regular, fontSize: 12.5, lineHeight: 17 },
  accordionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  accordionBody: { gap: 10, paddingTop: 4 },
  subLabel: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.7 },
  filterRow: { flexDirection: "row", gap: 8, paddingBottom: 4 },
  filterChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 7 },
  filterChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  bodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  dayRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  dayChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  certBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  certBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  manageLinkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, minHeight: 46, borderRadius: 14, borderWidth: 1, marginTop: 4 },
  manageLinkText: { fontFamily: FONT_FAMILY.semibold, fontSize: 13 },
  centerState: { paddingVertical: 48, alignItems: "center", justifyContent: "center" },
  emptyCenter: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28, gap: 10 },
  emptyCard: { alignItems: "center", paddingVertical: 28 },
  emptyTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 16, textAlign: "center" },
  emptySub: { fontFamily: FONT_FAMILY.regular, fontSize: 13, textAlign: "center", lineHeight: 19 },
  primaryBtn: { marginTop: 6, paddingHorizontal: 22, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  primaryBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 14 },
  docCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, borderWidth: 1, padding: 14 },
  docIconWrap: { width: 40, height: 40, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  docMeta: { flex: 1, gap: 2 },
  docTitle: { fontFamily: FONT_FAMILY.bold, fontSize: 14 },
  docSub: { fontFamily: FONT_FAMILY.regular, fontSize: 12 },
  contactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
  },
  contactTextWrap: { flex: 1, gap: 2 },
  contactLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 11 },
  contactValue: { fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  modalOverlay: { flex: 1 },
  modalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 12 },
  modalTitle: { flex: 1, fontFamily: FONT_FAMILY.bold, fontSize: 15 },
  modalCloseBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  modalImage: { flex: 1, width: "100%" },
});
