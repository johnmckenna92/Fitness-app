import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import Toast from "react-native-toast-message";
import { useAuth } from "../../../ctx/AuthContext";
import { useTheme } from "../../../ctx/ThemeContext";
import { useEntitlements } from "../../../hooks/useEntitlements";
import { validateImageSafety } from "../../../lib/gemini";
import { getSecureAvatarUrl, uploadAvatar } from "../../../lib/storage";
import { supabase } from "../../../lib/supabase";
import { prepareImageForUpload } from "../../../utils/mediaUpload";
import { ActivityLevelSelector } from "../../../components/ActivityLevelSelector";
import { BottomSheetModal } from "../../../components/BottomSheetModal";
import { PersonalDetailsCard } from "../../../components/profile/PersonalDetailsCard";
import { triggerSaveTick } from "../../../components/ui/SaveTickOverlay";
import { setIsIntentionalBackground } from "../../_layout";

export default function PersonalDetailsScreen() {
  const router = useRouter();
  const { profile, session, refreshProfile, suppressLockForPicker, isPro } = useAuth();
  const { colors, isDark } = useTheme();
  const { hasFeature, isActiveTrainerLinked } = useEntitlements();

  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [height, setHeight] = useState("");
  const [weight, setWeight] = useState("");
  const [activityLevel, setActivityLevel] = useState("sedentary");
  const [dynamicActivityEnabled, setDynamicActivityEnabled] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const [avatarPickerVisible, setAvatarPickerVisible] = useState(false);
  const [activitySelectorVisible, setActivitySelectorVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const rawTier = (
    profile?.subscription_tier ||
    profile?.subscription_status ||
    ""
  ).toLowerCase();
  const subscriptionTier: "Athlete" | "Pro" | "Free" =
    rawTier === "athlete"
      ? "Athlete"
      : rawTier === "pro" || profile?.is_pro || isPro
        ? "Pro"
        : "Free";
  const canUseDynamicActivity = hasFeature("dynamic_activity_level");

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    if (profile) {
      if (profile.full_name) setFullName(profile.full_name);
      if (profile.age != null) setAge(profile.age.toString());
      if (profile.sex) setSex(profile.sex);
      if (profile.height != null) setHeight(profile.height.toString());
      if (profile.weight != null) setWeight(profile.weight.toString());
      if (profile.activity_level) setActivityLevel(profile.activity_level);
      if (typeof profile.dynamic_activity_enabled === "boolean") {
        setDynamicActivityEnabled(profile.dynamic_activity_enabled);
      }
      if (profile.avatar_url) {
        getSecureAvatarUrl(profile.avatar_url).then((url) => {
          setAvatarUrl(url || profile.avatar_url || null);
        });
      }
    }
  }, [profile]);

  const handleToggleDynamicActivity = (val: boolean) => {
    if (val && !canUseDynamicActivity) {
      if (!isActiveTrainerLinked) {
        router.push("/subscription" as any);
      } else {
        Toast.show({
          type: "info",
          text1: "Coach Add-On Required",
          text2: "Ask your coach to enable Dynamic Activity Level.",
        });
      }
      return;
    }
    setDynamicActivityEnabled(val);
  };

  const handleUpdateAvatar = async (source: "camera" | "library") => {
    const userId = session?.user?.id;
    if (!userId) return;

    try {
      suppressLockForPicker();
      setIsIntentionalBackground(true);
      let result: ImagePicker.ImagePickerResult;

      if (source === "camera") {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== "granted") {
          Toast.show({ type: "error", text1: "Permission Denied", text2: "Camera access is required." });
          return;
        }
        result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== "granted") {
          Toast.show({ type: "error", text1: "Permission Denied", text2: "Gallery access is required." });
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
          Toast.show({ type: "error", text1: "Image Rejected", text2: safetyCheck.reason });
          return;
        }

        const publicUrl = await uploadAvatar(userId, prepared.base64, prepared.mimeType);
        if (publicUrl) {
          setAvatarUrl(publicUrl);
          await supabase.from("profiles").update({ avatar_url: publicUrl }).eq("id", userId);
          await refreshProfile();
          triggerSaveTick();
        }
      }
    } catch (err: any) {
      console.error("Avatar upload error:", err);
      Toast.show({ type: "error", text1: "Upload Failed", text2: err?.message || "Could not update avatar." });
    } finally {
      setIsUpdatingAvatar(false);
      setAvatarPickerVisible(false);
    }
  };

  const handleSave = async () => {
    const userId = session?.user?.id;
    if (!userId) return;

    try {
      setIsSaving(true);
      const parsedAge = age.trim() ? parseInt(age.trim(), 10) : null;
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

      await refreshProfile();
      router.back();
      triggerSaveTick();
    } catch (err: any) {
      console.error("Error saving personal details:", err);
      Toast.show({ type: "error", text1: "Save Failed", text2: err?.message || "Could not save details." });
    } finally {
      setIsSaving(false);
    }
  };


  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <PersonalDetailsCard
          avatarUrl={avatarUrl}
          subscriptionTier={subscriptionTier}
          isUpdatingAvatar={isUpdatingAvatar}
          onEditAvatar={() => setAvatarPickerVisible(true)}
          fullName={fullName}
          onFullNameChange={setFullName}
          email={session?.user?.email || ""}
          age={age}
          onAgeChange={setAge}
          sex={sex}
          onSexChange={setSex}
          height={height}
          onHeightChange={setHeight}
          weight={weight}
          onWeightChange={setWeight}
          activityLevel={activityLevel}
          onOpenActivitySelector={() => setActivitySelectorVisible(true)}
        />

        {/* Dynamic Activity Level Card */}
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
                <Text style={[styles.dynamicTitle, { color: colors.text }]}>
                  Dynamic Activity Level
                </Text>
                {!canUseDynamicActivity && (
                  <View
                    style={[
                      styles.athleteBadge,
                      { backgroundColor: colors.primaryLight + "25" },
                    ]}
                  >
                    <Text style={[styles.athleteBadgeText, { color: colors.primaryText }]}>
                      {isActiveTrainerLinked ? "ADD-ON" : "ATHLETE"}
                    </Text>
                  </View>
                )}
              </View>
              <Text style={[styles.dynamicSub, { color: colors.textSecondary }]}>
                Scales your daily calorie and carb targets from your rolling 7-day activity without overwriting your baseline.
              </Text>
            </View>
            <Switch
              value={canUseDynamicActivity && dynamicActivityEnabled}
              onValueChange={handleToggleDynamicActivity}
              trackColor={{
                false: isDark ? "#262626" : "#cbd5e1",
                true: colors.primary,
              }}
              thumbColor={
                canUseDynamicActivity && dynamicActivityEnabled ? "#ffffff" : "#64748b"
              }
            />
          </View>
        </View>

        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: colors.primary }]}
          onPress={handleSave}
          disabled={isSaving}
          activeOpacity={0.8}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color="#0a0a0a" />
          ) : (
            <View style={styles.btnRow}>
              <Ionicons name="checkmark-circle-outline" size={20} color="#0a0a0a" style={{ marginRight: 8 }} />
              <Text style={styles.saveBtnText}>Save and Close</Text>
            </View>
          )}
        </TouchableOpacity>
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
        <View style={[styles.pickerSheet, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}>
          <Text style={[styles.pickerTitle, { color: colors.text }]}>Change Profile Picture</Text>
          <TouchableOpacity style={styles.pickerOpt} onPress={() => handleUpdateAvatar("camera")}>
            <Ionicons name="camera-outline" size={22} color={colors.primary} />
            <Text style={[styles.pickerOptText, { color: colors.text }]}>Take a Photo</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.pickerOpt} onPress={() => handleUpdateAvatar("library")}>
            <Ionicons name="image-outline" size={22} color={colors.primary} />
            <Text style={[styles.pickerOptText, { color: colors.text }]}>Choose from Library</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.cancelBtn, { backgroundColor: colors.surfaceSubtle }]} onPress={() => setAvatarPickerVisible(false)}>
            <Text style={[styles.cancelText, { color: colors.textSecondary }]}>Cancel</Text>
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
  saveBtnText: { color: "#0a0a0a", fontSize: 16, fontWeight: "800" },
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

