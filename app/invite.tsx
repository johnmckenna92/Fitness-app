import { Redirect, useLocalSearchParams } from "expo-router";
import React from "react";
import { ActivityIndicator, View } from "react-native";
import { normaliseCoachInviteSuffix } from "../components/profile/CoachInviteCodeInput";
import { isActiveTrainerLinkedProfile, useAuth } from "../ctx/AuthContext";
import { useTheme } from "../ctx/ThemeContext";

export default function InviteDeepLinkRoute() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const { session, profile, role, isLoading } = useAuth();
  const { colors } = useTheme();

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const cleanSuffix = normaliseCoachInviteSuffix(typeof code === "string" ? code : "");

  if (!session) {
    return (
      <Redirect
        href={{
          pathname: "/(auth)/signup",
          params: cleanSuffix ? { coach_id: cleanSuffix } : {},
        } as any}
      />
    );
  }

  const resolvedRole = role ?? profile?.role ?? "client";
  if (resolvedRole === "trainer") {
    return <Redirect href={"/(trainer-tabs)" as any} />;
  }

  if (isActiveTrainerLinkedProfile(profile)) {
    return <Redirect href={"/profile/my-coach" as any} />;
  }

  return (
    <Redirect
      href={{
        pathname: "/profile/link-coach",
        params: cleanSuffix ? { code: cleanSuffix } : {},
      } as any}
    />
  );
}
