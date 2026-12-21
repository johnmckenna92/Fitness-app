import { Image } from "expo-image";
import { router } from "expo-router";
import { UserRound } from "lucide-react-native";
import React from "react";
import { StyleSheet, TouchableOpacity } from "react-native";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { buildAvatarCacheKey } from "../../lib/storage";

export function ProfileAvatarButton() {
  const { profile, resolvedAvatarUrl } = useAuth();
  const { colors } = useTheme();

  const avatarUri = resolvedAvatarUrl || profile?.avatar_url || null;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => router.push("/profile" as any)}
      accessibilityLabel="Profile and Settings"
      accessibilityRole="button"
      style={[
        styles.button,
        {
          backgroundColor: colors.surfaceSubtle,
          borderColor: colors.borderSubtle,
        },
      ]}
    >
      {avatarUri ? (
        <Image
          source={{
            uri: avatarUri,
            cacheKey: buildAvatarCacheKey(profile?.id, profile?.avatar_url),
          }}
          style={styles.avatarImage}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={0}
        />
      ) : (
        <UserRound size={18} color={colors.textSecondary} />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarImage: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
});
