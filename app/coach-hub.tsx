import { Ionicons } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import { Image } from "expo-image";
import * as Sharing from "expo-sharing";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import React, { useCallback, useEffect, useState } from "react";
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
import { showAppAlert } from "../components/CustomAlert";
import { validateHttpsCertUrl } from "../components/profile/CoachBioModal";
import { AppText } from "../components/ui/AppText";
import { ScreenHeader } from "../components/ui/ScreenHeader";
import { FONT_FAMILY } from "../constants/Typography";
import { useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";
import { useEntitlements } from "../hooks/useEntitlements";
import { buildAvatarCacheKey, getSecureAvatarUrl } from "../lib/storage";
import {
  CoachContactDetails,
  fetchCoachDocuments,
  fetchMyCoachContactDetails,
  getSignedCoachDocumentUrl,
  markCoachDocumentsViewed,
} from "../services/coachHubService";
import {
  CoachDocument,
  CoachDocumentCategory,
} from "../types/database";
import { setIsIntentionalBackground } from "../utils/intentionalBackground";

type HubTab = "info" | "documents";

const DAY_LABELS: { day: number; label: string }[] = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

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

function resolveDocExtensionAndMime(doc: CoachDocument): { ext: string; mimeType: string } {
  const rawMime = typeof doc.mime_type === "string" ? doc.mime_type.trim().toLowerCase() : "";
  if (rawMime && MIME_EXT_MAP[rawMime]) {
    return { ext: MIME_EXT_MAP[rawMime], mimeType: rawMime };
  }
  const pathMatch = typeof doc.storage_path === "string"
    ? doc.storage_path.trim().toLowerCase().match(/\.([a-z0-9]{2,5})(?:$|\?)/)
    : null;
  const extFromPath = pathMatch?.[1];
  if (extFromPath === "jpg" || extFromPath === "jpeg") {
    return { ext: "jpg", mimeType: "image/jpeg" };
  }
  if (extFromPath === "png") {
    return { ext: "png", mimeType: "image/png" };
  }
  if (extFromPath === "webp") {
    return { ext: "webp", mimeType: "image/webp" };
  }
  return { ext: "pdf", mimeType: rawMime || "application/pdf" };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseTabParam(raw?: string | string[]): HubTab {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "documents") {
    return "documents";
  }
  return "info";
}

export default function CoachHubScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string | string[] }>();
  const { profile, resolvedTrainerAvatarUrl } = useAuth();
  const { colors } = useTheme();
  const { isActiveTrainerLinked } = useEntitlements();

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
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{ title: string; url: string } | null>(null);

  const [contactDetails, setContactDetails] = useState<CoachContactDetails>({});
  const [refreshing, setRefreshing] = useState(false);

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
    try {
      const list = await fetchCoachDocuments(userId, trainerId);
      setDocuments(list);
    } catch {
      showAppAlert("Could Not Load Documents", "Please pull down to try again.");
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

  useFocusEffect(
    useCallback(() => {
      if (!isActiveTrainerLinked || !userId || !trainerId) return;
      void loadDocuments();
      void loadContactDetails();
    }, [isActiveTrainerLinked, userId, trainerId, loadDocuments, loadContactDetails])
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
    await Promise.all([loadDocuments(), loadContactDetails()]);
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

  const checkInDays = Array.isArray(trainer?.coach_check_in_days)
    ? trainer.coach_check_in_days
    : [];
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

  const hasContactDetails = Boolean(
    contactDetails.email ||
      contactDetails.phone ||
      contactDetails.whatsapp ||
      contactDetails.website ||
      contactDetails.instagram ||
      contactDetails.note
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader title={`${coachName} · Your PT`} />

      {/* 2-Tab Segmented Bar */}
      <View style={[styles.tabBarWrap, { borderBottomColor: colors.borderSubtle }]}>
        <View style={[styles.tabBar, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
          {(
            [
              { key: "info", label: "Coach" },
              { key: "documents", label: "Documents" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                activeOpacity={0.8}
                onPress={() => setActiveTab(tab.key)}
                style={[
                  styles.tabItem,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <AppText
                  numberOfLines={1}
                  style={[
                    styles.tabLabel,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  {tab.label}
                </AppText>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>



      {activeTab === "info" && (
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
        >
          <View style={[styles.card, styles.heroCard, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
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
            <View style={[styles.verifiedPill, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
              <Ionicons name="shield-checkmark" size={12} color={colors.primaryText} />
              <AppText style={[styles.verifiedText, { color: colors.primaryText }]}>VERIFIED COACH</AppText>
            </View>
            <AppText style={[styles.heroName, { color: colors.text }]}>{coachName}</AppText>
            {trainer?.coach_working_hours?.trim() ? (
              <AppText style={[styles.workingHours, { color: colors.textSecondary }]}>
                Hours: {trainer.coach_working_hours.trim()}
              </AppText>
            ) : null}
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CHECK-IN DAYS</AppText>
            {checkInDays.length === 0 ? (
              <AppText style={[styles.bodyText, { color: colors.textMuted }]}>
                No fixed check-in days set yet.
              </AppText>
            ) : (
              <View style={styles.dayRow}>
                {DAY_LABELS.map(({ day, label }) => {
                  const active = checkInDays.includes(day);
                  return (
                    <View
                      key={day}
                      style={[
                        styles.dayChip,
                        {
                          backgroundColor: active ? colors.primarySoft : colors.surfaceSubtle,
                          borderColor: active ? colors.primary : colors.borderSubtle,
                        },
                      ]}
                    >
                      <AppText style={[styles.dayChipText, { color: active ? colors.primaryText : colors.textMuted }]}>
                        {label}
                      </AppText>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>COACH BIO</AppText>
            <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
              {trainer?.trainer_bio?.trim() || "Your coach has not added a bio yet."}
            </AppText>
          </View>

          {hasContactDetails && (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CONTACT COACH</AppText>
              <View style={{ gap: 8 }}>
                {contactDetails.email ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => void handleOpenSchemeUrl(`mailto:${contactDetails.email}`)}
                    style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="mail-outline" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>Email</AppText>
                      <AppText style={[styles.contactValue, { color: colors.text }]} numberOfLines={1}>
                        {contactDetails.email}
                      </AppText>
                    </View>
                    <Ionicons name="open-outline" size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {contactDetails.phone ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => void handleOpenSchemeUrl(`tel:${contactDetails.phone}`)}
                    style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="call-outline" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>Phone</AppText>
                      <AppText style={[styles.contactValue, { color: colors.text }]} numberOfLines={1}>
                        {contactDetails.phone}
                      </AppText>
                    </View>
                    <Ionicons name="open-outline" size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {contactDetails.whatsapp ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      const digits = contactDetails.whatsapp!.replace(/\D/g, "");
                      if (digits) {
                        void handleOpenExternalUrl(`https://wa.me/${digits}`);
                      }
                    }}
                    style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="logo-whatsapp" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>WhatsApp</AppText>
                      <AppText style={[styles.contactValue, { color: colors.text }]} numberOfLines={1}>
                        {contactDetails.whatsapp}
                      </AppText>
                    </View>
                    <Ionicons name="open-outline" size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {contactDetails.website ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => void handleOpenExternalUrl(contactDetails.website!)}
                    style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="globe-outline" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>Website / Booking</AppText>
                      <AppText style={[styles.contactValue, { color: colors.text }]} numberOfLines={1}>
                        {contactDetails.website}
                      </AppText>
                    </View>
                    <Ionicons name="open-outline" size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {contactDetails.instagram ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      const cleanHandle = contactDetails.instagram!.replace(/^@+/, "");
                      if (cleanHandle) {
                        void handleOpenExternalUrl(`https://instagram.com/${cleanHandle}`);
                      }
                    }}
                    style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}
                  >
                    <Ionicons name="logo-instagram" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>Instagram</AppText>
                      <AppText style={[styles.contactValue, { color: colors.text }]} numberOfLines={1}>
                        @{contactDetails.instagram.replace(/^@+/, "")}
                      </AppText>
                    </View>
                    <Ionicons name="open-outline" size={15} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}

                {contactDetails.note ? (
                  <View style={[styles.contactRow, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle }]}>
                    <Ionicons name="information-circle-outline" size={17} color={colors.primaryText} />
                    <View style={styles.contactTextWrap}>
                      <AppText style={[styles.contactLabel, { color: colors.textMuted }]}>Preferred Contact Note</AppText>
                      <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>
                        {contactDetails.note}
                      </AppText>
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
          )}

          {(trainer?.protocol_notes || profile?.pt_notes) ? (
            <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
              <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>COACH NOTES</AppText>
              {trainer?.protocol_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{trainer.protocol_notes}</AppText>
              ) : null}
              {profile?.pt_notes ? (
                <AppText style={[styles.bodyText, { color: colors.textSecondary }]}>{profile.pt_notes}</AppText>
              ) : null}
            </View>
          ) : null}

          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
            <AppText style={[styles.eyebrow, { color: colors.primaryText }]}>CREDENTIALS</AppText>
            {credentials.length === 0 && certLinks.length === 0 ? (
              <AppText style={[styles.bodyText, { color: colors.textMuted }]}>No certifications listed yet.</AppText>
            ) : (
              <View style={{ gap: 8 }}>
                {credentials.map((cred, idx) => (
                  <AppText key={idx} style={[styles.bodyText, { color: colors.text }]}>• {cred}</AppText>
                ))}
                {certLinks.map((link, idx) => (
                  <TouchableOpacity
                    key={`cert-${idx}`}
                    onPress={() => void Linking.openURL(link.url)}
                    style={[styles.certBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.primaryBorder }]}
                  >
                    <Ionicons name="open-outline" size={15} color={colors.primaryText} />
                    <AppText style={[styles.certBtnText, { color: colors.primaryText }]}>{link.label}</AppText>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.navigate("/(tabs)/training" as any)}
            style={[styles.manageLinkBtn, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="barbell-outline" size={17} color={colors.primaryText} />
              <AppText style={[styles.manageLinkText, { color: colors.text }]}>Your Training Programme</AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/progress-photos" as any)}
            style={[styles.manageLinkBtn, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="camera-outline" size={17} color={colors.primaryText} />
              <AppText style={[styles.manageLinkText, { color: colors.text }]}>Progress Photos</AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push("/body-measurements" as any)}
            style={[styles.manageLinkBtn, { backgroundColor: colors.card, borderColor: colors.primaryBorder }]}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Ionicons name="resize-outline" size={17} color={colors.primaryText} />
              <AppText style={[styles.manageLinkText, { color: colors.text }]}>Body Measurements</AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </TouchableOpacity>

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

      {activeTab === "documents" && (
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
            documents.map((doc) => {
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
            })
          )}
        </ScrollView>
      )}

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
  tabLabel: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  scroll: { padding: 16, gap: 14 },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 8 },
  heroCard: { alignItems: "center", paddingVertical: 20 },
  heroAvatar: { width: 72, height: 72, borderRadius: 36, marginBottom: 4 },
  heroAvatarFallback: { alignItems: "center", justifyContent: "center" },
  heroInitial: { fontFamily: FONT_FAMILY.extrabold, fontSize: 28 },
  verifiedPill: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  verifiedText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 10, letterSpacing: 0.6 },
  heroName: { fontFamily: FONT_FAMILY.extrabold, fontSize: 19, textAlign: "center" },
  workingHours: { fontFamily: FONT_FAMILY.medium, fontSize: 12, textAlign: "center" },
  eyebrow: { fontFamily: FONT_FAMILY.extrabold, fontSize: 11, letterSpacing: 0.7 },
  bodyText: { fontFamily: FONT_FAMILY.regular, fontSize: 14, lineHeight: 20 },
  dayRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  dayChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  dayChipText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  certBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  certBtnText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  manageLinkBtn: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, minHeight: 46, borderRadius: 14, borderWidth: 1 },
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
