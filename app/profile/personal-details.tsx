import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { AppText } from "../../components/ui/AppText";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { useEntitlements } from "../../hooks/useEntitlements";
import { validateImageSafety } from "../../lib/gemini";
import { uploadAvatar } from "../../lib/storage";
import { supabase } from "../../lib/supabase";
import { sanitiseUserFacingError } from "../../services/offlineSyncEngine";
import { prepareImageForUpload } from "../../utils/mediaUpload";
import { setProfileDirtyState } from "../../utils/profileDirtyState";
import { ActivityLevelSelector } from "../../components/ActivityLevelSelector";
import { BottomSheetModal } from "../../components/BottomSheetModal";
import { PersonalDetailsCard } from "../../components/profile/PersonalDetailsCard";
import { ScreenHeader } from "../../components/ui/ScreenHeader";
import { triggerSaveTick } from "../../components/ui/SaveTickOverlay";
import { setIsIntentionalBackground } from "../_layout";

export default function PersonalDetailsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { profile, session, refreshProfile, suppressLockForPicker, resolvedAvatarUrl, setResolvedAvatarUrl } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasFeature, isActiveTrainerLinked, hasProAccess } = useEntitlements();
  const subscriptionTier: "Pro" | "Free" = hasProAccess ? "Pro" : "Free";

  const [prevProfile, setPrevProfile] = useState(profile);
  const [fullName, setFullName] = useState(() => profile?.full_name || "");
  const [age, setAge] = useState(() => (profile?.age != null ? profile.age.toString() : ""));
  const [sex, setSex] = useState(() => profile?.sex || "");
  const [height, setHeight] = useState(() => (profile?.height != null ? profile.height.toString() : ""));
  const [weight, setWeight] = useState(() => (profile?.weight != null ? profile.weight.toString() : ""));
  const [activityLevel, setActivityLevel] = useState(() => profile?.activity_level || "sedentary");
  const [dynamicActivityEnabled, setDynamicActivityEnabled] = useState(() =>
    Boolean(profile?.dynamic_activity_enabled)
  );

  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const [avatarPickerVisible, setAvatarPickerVisible] = useState(false);
  const [activitySelectorVisible, setActivitySelectorVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [ageError, setAgeError] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const canUseDynamicActivity = hasFeature("dynamic_activity_level");
  const avatarUrl = resolvedAvatarUrl || profile?.avatar_url || null;

  const resetFormToProfile = useCallback(() => {
    if (!profile) return;
    setFullName(profile.full_name || "");
    setAge(profile.age != null ? profile.age.toString() : "");
    setSex(profile.sex || "");
    setHeight(profile.height != null ? profile.height.toString() : "");
    setWeight(profile.weight != null ? profile.weight.toString() : "");
    setActivityLevel(profile.activity_level || "sedentary");
    setDynamicActivityEnabled(Boolean(profile.dynamic_activity_enabled));
    setAgeError(null);
  }, [profile]);

  if (profile !== prevProfile) {
    setPrevProfile(profile);
    if (profile) {
      setFullName(profile.full_name || "");
      setAge(profile.age != null ? profile.age.toString() : "");
      setSex(profile.sex || "");
      setHeight(profile.height != null ? profile.height.toString() : "");
      setWeight(profile.weight != null ? profile.weight.toString() : "");
      setActivityLevel(profile.activity_level || "sedentary");
      setDynamicActivityEnabled(Boolean(profile.dynamic_activity_enabled));
    }
  }

  const hasUnsavedChanges = useMemo(() => {
    if (!profile) return false;
    return (
      fullName !== (profile.full_name || "") ||
      age !== (profile.age != null ? profile.age.toString() : "") ||
      sex !== (profile.sex || "") ||
      height !== (profile.height != null ? profile.height.toString() : "") ||
      weight !== (profile.weight != null ? profile.weight.toString() : "") ||
      activityLevel !== (profile.activity_level || "sedentary") ||
      dynamicActivityEnabled !== Boolean(profile.dynamic_activity_enabled)
    );
  }, [profile, fullName, age, sex, height, weight, activityLevel, dynamicActivityEnabled]);

  useEffect(() => {
    setProfileDirtyState(hasUnsavedChanges, resetFormToProfile);
    return () => setProfileDirtyState(false);
  }, [hasUnsavedChanges, resetFormToProfile]);

  useEffect(() => {
    const unsub = (navigation as any)?.addListener?.("beforeRemove", (e: any) => {
      if (!hasUnsavedChanges || isSaving) return;
      e.preventDefault();
      showAppAlert(
        "Discard unsaved changes?",
        "You have unsaved personal details. Are you sure you want to discard them?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard",
            style: "destructive",
            onPress: () => {
              resetFormToProfile();
              setProfileDirtyState(false);
              navigation.dispatch(e.data.action);
            },
          },
        ]
      );
    });
    return unsub;
  }, [navigation, hasUnsavedChanges, isSaving, resetFormToProfile]);

  const handleToggleDynamicActivity = (val: boolean) => {
    if (val && !canUseDynamicActivity) {
      if (!isActiveTrainerLinked) {
        router.push("/subscription" as any);
      }
      return;
    }
    setDynamicActivityEnabled(val);
  };

  const handleUpdateAvatar = async (source: "camera" | "library") => {
    const userId = session?.user?.id;
    if (!userId) return;
    setAvatarError(null);

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      let result: ImagePicker.ImagePickerResult;

      if (source === "camera") {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== "granted") {
          setAvatarError("Camera access is required.");
          return;
        }
        result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== "granted") {
          setAvatarError("Gallery access is required.");
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
      }

      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        setIsUpdatingAvatar(true);

        const prepared = await prepareImageForUpload(asset.uri, {
          maxWidth: 500,
          compress: 0.7,
          reportedSize: asset.fileSize,
        });

        const safetyCheck = await validateImageSafety(prepared.base64);
        if (!safetyCheck.isSafe) {
          setAvatarError(safetyCheck.reason || "Image could not be used.");
          return;
        }

        const publicUrl = await uploadAvatar(userId, prepared.base64, prepared.mimeType);
        if (publicUrl) {
          setResolvedAvatarUrl(publicUrl);
          await supabase.from("profiles").update({ avatar_url: publicUrl }).eq("id", userId);
          await refreshProfile();
          triggerSaveTick();
        }
      }
    } catch (err: any) {
      console.error("Avatar upload error:", err);
      setAvatarError(sanitiseUserFacingError(err, "Could not update avatar."));
    } finally {
      setIsUpdatingAvatar(false);
      setAvatarPickerVisible(false);
    }
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId) return;
    setSaveError(null);
    setAgeError(null);

    try {
      const parsedAge = age.trim() ? parseInt(age.trim(), 10) : null;
      if (parsedAge !== null && (!Number.isFinite(parsedAge) || parsedAge < 18 || parsedAge > 120)) {
        setAgeError("Please enter a valid age (18 or over).");
        return;
      }
      setIsSaving(true);
      const parsedHeight = height.trim() ? parseFloat(height.trim()) : null;
      const parsedWeight = weight.trim() ? parseFloat(weight.trim()) : null;

      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: fullName.trim() || null,
          age: parsedAge,
          sex: sex.trim() || null,
          height: parsedHeight,
          weight: parsedWeight,
          activity_level: activityLevel,
          dynamic_activity_enabled: canUseDynamicActivity ? dynamicActivityEnabled : false,
          updated_at: new Date().toISOString(),
        } as any)
        .eq("id", userId);

      if (error) throw error;

      setProfileDirtyState(false);
      await refreshProfile();
      triggerSaveTick();
    } catch (err: any) {
      console.error("Error saving personal details:", err);
      setSaveError(sanitiseUserFacingError(err, "Could not save details."));
    } finally {
      setIsSaving(false);
    }
  };


  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Personal Details"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/profile" as any))}
      />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <PersonalDetailsCard
          userId={profile?.id}
          rawAvatarPath={profile?.avatar_url}
          avatarUrl={avatarUrl}
          subscriptionTier={subscriptionTier}
          isActiveTrainerLinked={isActiveTrainerLinked}
          isUpdatingAvatar={isUpdatingAvatar}
          onEditAvatar={() => setAvatarPickerVisible(true)}
          fullName={fullName}
          onFullNameChange={setFullName}
          email={session?.user?.email || ""}
          age={age}
          onAgeChange={(val) => {
            setAge(val);
            setAgeError(null);
          }}
          ageError={ageError}
          sex={sex}
          onSexChange={setSex}
          height={height}
          onHeightChange={setHeight}
          weight={weight}
          onWeightChange={setWeight}
          activityLevel={activityLevel}
          onOpenActivitySelector={() => setActivitySelectorVisible(true)}
        />

        {avatarError ? (
          <AppText style={{ color: colors.destructive, fontSize: 12, fontWeight: "600", marginTop: -8 }}>
            {avatarError}
          </AppText>
        ) : null}

        {/* Dynamic Activity Level Card — hidden for trainer-linked clients without add-on */}
        {!(isActiveTrainerLinked && !canUseDynamicActivity) ? (
          <View
            style={[
              styles.dynamicCard,
              { backgroundColor: colors.card, borderColor: colors.cardBorder },
            ]}
          >
            <View style={styles.dynamicRow}>
              <View style={{ flex: 1, marginRight: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Ionicons name="pulse-outline" size={16} color={colors.primary} />
                  <AppText style={[styles.dynamicTitle, { color: colors.text }]}>
                    Dynamic Activity Level
                  </AppText>
                  {!canUseDynamicActivity && (
                    <View
                      style={[
                        styles.athleteBadge,
                        { backgroundColor: colors.primaryLight + "25" },
                      ]}
                    >
                      <AppText style={[styles.athleteBadgeText, { color: colors.primaryText }]}>
                        PRO
                      </AppText>
                    </View>
                  )}
                </View>
                <AppText style={[styles.dynamicSub, { color: colors.textSecondary }]}>
                  Scales your daily calorie and carb targets from your rolling 7-day activity without overwriting your baseline.
                </AppText>
              </View>
              <Switch
                value={canUseDynamicActivity && dynamicActivityEnabled}
                onValueChange={handleToggleDynamicActivity}
                trackColor={{
                  false: colors.surfaceSubtle,
                  true: colors.primary,
                }}
                thumbColor={
                  canUseDynamicActivity && dynamicActivityEnabled
                    ? isDark
                      ? colors.text
                      : colors.onPrimary
                    : colors.textMuted
                }
              />
            </View>
          </View>
        ) : null}

        <TouchableOpacity
          style={[
            styles.saveBtn,
            {
              backgroundColor: hasUnsavedChanges ? colors.primary : colors.surfaceSubtle,
              borderWidth: hasUnsavedChanges ? 0 : 1,
              borderColor: colors.borderSubtle,
            },
          ]}
          onPress={handleSave}
          disabled={!hasUnsavedChanges || isSaving}
          activeOpacity={0.8}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <View style={styles.btnRow}>
              <Ionicons
                name="checkmark-circle-outline"
                size={20}
                color={hasUnsavedChanges ? colors.onPrimary : colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <AppText style={[styles.saveBtnText, { color: hasUnsavedChanges ? colors.onPrimary : colors.textMuted }]}>
                {hasUnsavedChanges ? "Save Changes" : "Changes Saved"}
              </AppText>
            </View>
          )}
        </TouchableOpacity>
        {saveError ? (
          <AppText style={{ color: colors.destructive, fontSize: 12, fontWeight: "600", marginTop: -8 }}>
            {saveError}
          </AppText>
        ) : null}
      </ScrollView>

      <ActivityLevelSelector
        visible={activitySelectorVisible}
        onClose={() => setActivitySelectorVisible(false)}
        currentLevel={activityLevel}
        profile={profile}
        userId={session?.user?.id}
        autoSave={false}
        onSuccess={(newLevel) => {
          setActivityLevel(newLevel);
          setActivitySelectorVisible(false);
        }}
      />

      <BottomSheetModal visible={avatarPickerVisible} onClose={() => setAvatarPickerVisible(false)}>
        <View
          style={[
            styles.pickerSheet,
            {
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
              paddingBottom: Math.max(insets.bottom, 16) + 16,
            },
          ]}
        >
          <AppText style={[styles.pickerTitle, { color: colors.text }]}>Change Profile Picture</AppText>
          <TouchableOpacity style={styles.pickerOpt} onPress={() => handleUpdateAvatar("camera")}>
            <Ionicons name="camera-outline" size={22} color={colors.primary} />
            <AppText style={[styles.pickerOptText, { color: colors.text }]}>Take a Photo</AppText>
          </TouchableOpacity>
          <TouchableOpacity style={styles.pickerOpt} onPress={() => handleUpdateAvatar("library")}>
            <Ionicons name="image-outline" size={22} color={colors.primary} />
            <AppText style={[styles.pickerOptText, { color: colors.text }]}>Choose from Library</AppText>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.cancelBtn, { backgroundColor: colors.surfaceSubtle }]} onPress={() => setAvatarPickerVisible(false)}>
            <AppText style={[styles.cancelText, { color: colors.textSecondary }]}>Cancel</AppText>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 40, gap: 16 },
  saveBtn: { height: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", marginTop: 8 },
  btnRow: { flexDirection: "row", alignItems: "center" },
  saveBtnText: { fontSize: 16, fontWeight: "800" },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  pickerSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, padding: 20, paddingBottom: 36, gap: 12 },
  pickerTitle: { fontSize: 16, fontWeight: "800", textAlign: "center", marginBottom: 8 },
  pickerOpt: { flexDirection: "row", alignItems: "center", paddingVertical: 12, gap: 12 },
  pickerOptText: { fontSize: 15, fontWeight: "600" },
  cancelBtn: { marginTop: 8, paddingVertical: 12, borderRadius: 12, alignItems: "center" },
  cancelText: { fontSize: 14, fontWeight: "700" },
  dynamicCard: { borderRadius: 20, borderWidth: 1, padding: 16 },
  dynamicRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dynamicTitle: { fontSize: 15, fontWeight: "700" },
  dynamicSub: { fontSize: 12, marginTop: 4, lineHeight: 17 },
  athleteBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  athleteBadgeText: { fontSize: 9, fontWeight: "800", letterSpacing: 0.4 },
});

