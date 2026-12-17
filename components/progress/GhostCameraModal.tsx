import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { Camera, Eye, EyeOff, RefreshCw, X } from "lucide-react-native";
import React, { useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useTheme, withAlpha } from "../../ctx/ThemeContext";
import { ProgressPhotoAngle } from "../../types/database";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import { showAppAlert } from "../CustomAlert";
import { AppText } from "../ui/AppText";

interface GhostCameraModalProps {
  visible: boolean;
  angle: ProgressPhotoAngle;
  baselineUrl: string | null;
  latestUrl: string | null;
  onClose: () => void;
  onCapture: (uri: string) => void;
}

const ANGLE_LABELS: Record<ProgressPhotoAngle, string> = {
  front: "Front",
  side: "Side",
  back: "Back",
};

export function GhostCameraModal({
  visible,
  angle,
  baselineUrl,
  latestUrl,
  onClose,
  onCapture,
}: GhostCameraModalProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [facing, setFacing] = useState<"front" | "back">("back");
  const [showGhost, setShowGhost] = useState(true);
  const [ghostSource, setGhostSource] = useState<"latest" | "baseline">("latest");
  const [isCapturing, setIsCapturing] = useState(false);

  const activeGhostUrl =
    ghostSource === "baseline"
      ? baselineUrl ?? latestUrl
      : latestUrl ?? baselineUrl;

  const hasBothGuides = Boolean(baselineUrl && latestUrl && baselineUrl !== latestUrl);

  const handleClose = () => {
    setShowGhost(true);
    setGhostSource("latest");
    setIsCapturing(false);
    onClose();
  };

  const handleOpenSettings = async () => {
    setIsIntentionalBackground(true);
    try {
      await Linking.openSettings();
    } catch {
      setIsIntentionalBackground(false);
    }
  };

  const handleShutter = async () => {
    if (!cameraRef.current || isCapturing) return;
    setIsCapturing(true);
    try {
      const result = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });
      if (result?.uri) {
        onCapture(result.uri);
      } else {
        showAppAlert("Capture Failed", "Could not capture photo. Please try again.");
      }
    } catch {
      showAppAlert("Capture Failed", "Unable to take photo right now. Please try again.");
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={handleClose}
    >
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        {!visible ? null : !permission?.granted ? (
          <View style={[styles.permissionWrap, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24 }]}>
            <TouchableOpacity
              onPress={handleClose}
              style={[styles.closeBtn, { backgroundColor: colors.surfaceSubtle, borderColor: colors.borderSubtle, alignSelf: "flex-end" }]}
              accessibilityLabel="Close camera"
            >
              <X size={20} color={colors.text} />
            </TouchableOpacity>
            <View style={styles.permissionCenter}>
              <View style={[styles.permissionIcon, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
                <Camera size={28} color={colors.primaryText} />
              </View>
              <AppText style={[styles.permissionTitle, { color: colors.text }]}>
                Camera Access Required
              </AppText>
              <AppText style={[styles.permissionDesc, { color: colors.textSecondary }]}>
                Allow camera access to capture your {ANGLE_LABELS[angle].toLowerCase()} check-in photo with your alignment guide.
              </AppText>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void requestPermission()}
                style={[styles.permissionBtn, { backgroundColor: colors.primary }]}
              >
                <AppText style={[styles.permissionBtnText, { color: colors.onPrimary }]}>
                  Enable Camera
                </AppText>
              </TouchableOpacity>
              {permission && !permission.canAskAgain ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => void handleOpenSettings()}
                  style={[styles.settingsBtn, { borderColor: colors.borderSubtle, backgroundColor: colors.surfaceSubtle }]}
                >
                  <AppText style={[styles.settingsBtnText, { color: colors.text }]}>
                    Open Device Settings
                  </AppText>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.cameraStage}>
            <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing={facing} />
            {activeGhostUrl && showGhost ? (
              <View pointerEvents="none" style={styles.ghostLayer}>
                <Image source={{ uri: activeGhostUrl }} style={styles.ghostImage} contentFit="cover" transition={120} />
              </View>
            ) : null}

            <View style={[styles.topBar, { paddingTop: insets.top + 10, backgroundColor: withAlpha(colors.background, 0.72) }]}>
              <TouchableOpacity
                onPress={handleClose}
                style={[styles.iconCircle, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                accessibilityLabel="Close camera"
              >
                <X size={20} color={colors.text} />
              </TouchableOpacity>

              <View style={[styles.angleBadge, { backgroundColor: colors.surface, borderColor: colors.primaryBorder }]}>
                <AppText style={[styles.angleBadgeText, { color: colors.text }]}>
                  {ANGLE_LABELS[angle]} Angle
                </AppText>
              </View>

              <TouchableOpacity
                onPress={() => setFacing((prev) => (prev === "back" ? "front" : "back"))}
                style={[styles.iconCircle, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}
                accessibilityLabel="Flip camera"
              >
                <RefreshCw size={18} color={colors.text} />
              </TouchableOpacity>
            </View>

            <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom + 16, 24), backgroundColor: withAlpha(colors.background, 0.72) }]}>
              {activeGhostUrl ? (
                <View style={styles.ghostControlsRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => setShowGhost((prev) => !prev)}
                    style={[
                      styles.ghostToggleBtn,
                      {
                        backgroundColor: showGhost ? colors.primarySoft : colors.surface,
                        borderColor: showGhost ? colors.primary : colors.borderSubtle,
                      },
                    ]}
                  >
                    {showGhost ? <EyeOff size={15} color={colors.primaryText} /> : <Eye size={15} color={colors.text} />}
                    <AppText style={[styles.ghostToggleText, { color: showGhost ? colors.primaryText : colors.text }]}>
                      {showGhost ? "Hide Ghost" : "Show Ghost"}
                    </AppText>
                  </TouchableOpacity>

                  {hasBothGuides && showGhost ? (
                    <View style={[styles.guideSwitch, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
                      {(["baseline", "latest"] as const).map((mode) => {
                        const active = ghostSource === mode;
                        return (
                          <TouchableOpacity
                            key={mode}
                            activeOpacity={0.8}
                            onPress={() => setGhostSource(mode)}
                            style={[
                              styles.guideSwitchBtn,
                              { backgroundColor: active ? colors.primary : "transparent" },
                            ]}
                          >
                            <AppText
                              style={[
                                styles.guideSwitchText,
                                { color: active ? colors.onPrimary : colors.textSecondary },
                              ]}
                            >
                              {mode === "baseline" ? "Baseline" : "Latest"}
                            </AppText>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={[styles.ghostHintPill, { backgroundColor: colors.surface, borderColor: colors.borderSubtle }]}>
                  <AppText style={[styles.ghostHintText, { color: colors.textSecondary }]}>
                    First {ANGLE_LABELS[angle].toLowerCase()} photo — sets your future guide
                  </AppText>
                </View>
              )}

              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => void handleShutter()}
                disabled={isCapturing}
                accessibilityLabel="Take photo"
                style={[
                  styles.shutterOuter,
                  { borderColor: colors.primary, backgroundColor: colors.surface, opacity: isCapturing ? 0.6 : 1 },
                ]}
              >
                {isCapturing ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <View style={[styles.shutterInner, { backgroundColor: colors.primary }]} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  permissionWrap: { flex: 1, paddingHorizontal: 20 },
  closeBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  permissionCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 16 },
  permissionIcon: { width: 64, height: 64, borderRadius: 32, borderWidth: 1, alignItems: "center", justifyContent: "center", marginBottom: 4 },
  permissionTitle: { fontFamily: FONT_FAMILY.extrabold, fontSize: 18, textAlign: "center" },
  permissionDesc: { fontFamily: FONT_FAMILY.regular, fontSize: 14, textAlign: "center", lineHeight: 20 },
  permissionBtn: { marginTop: 8, minHeight: 48, paddingHorizontal: 24, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  permissionBtnText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 15 },
  settingsBtn: { minHeight: 44, paddingHorizontal: 20, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  settingsBtnText: { fontFamily: FONT_FAMILY.semibold, fontSize: 14 },
  cameraStage: { flex: 1, position: "relative" },
  ghostLayer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.28 },
  ghostImage: { width: "100%", height: "100%" },
  topBar: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12 },
  iconCircle: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  angleBadge: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  angleBadgeText: { fontFamily: FONT_FAMILY.extrabold, fontSize: 13 },
  bottomBar: { position: "absolute", bottom: 0, left: 0, right: 0, paddingTop: 14, paddingHorizontal: 20, alignItems: "center", gap: 14 },
  ghostControlsRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 8 },
  ghostToggleBtn: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  ghostToggleText: { fontFamily: FONT_FAMILY.bold, fontSize: 13 },
  guideSwitch: { flexDirection: "row", alignItems: "center", padding: 3, borderRadius: 999, borderWidth: 1, gap: 2 },
  guideSwitchBtn: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999 },
  guideSwitchText: { fontFamily: FONT_FAMILY.bold, fontSize: 12 },
  ghostHintPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  ghostHintText: { fontFamily: FONT_FAMILY.medium, fontSize: 12, textAlign: "center" },
  shutterOuter: { width: 74, height: 74, borderRadius: 37, borderWidth: 4, alignItems: "center", justifyContent: "center" },
  shutterInner: { width: 56, height: 56, borderRadius: 28 },
});

