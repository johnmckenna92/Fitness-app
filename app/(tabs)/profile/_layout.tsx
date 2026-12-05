import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "../../../ctx/ThemeContext";

export const unstable_settings = {
  initialRouteName: "index",
};

export default function ProfileLayout() {
  const { colors } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerStyle: {
          backgroundColor: colors.background,
        },
        headerTintColor: colors.text,
        headerTitleStyle: {
          fontWeight: "800",
          fontSize: 18,
        },
        headerShadowVisible: false,
        contentStyle: {
          backgroundColor: colors.background,
        },
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          headerShown: false,
          title: "Profile",
        }}
      />
      <Stack.Screen
        name="personal-details"
        options={{
          headerShown: true,
          title: "Personal Details",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="nutritional-targets"
        options={{
          headerShown: true,
          title: "Nutritional Targets",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="app-settings"
        options={{
          headerShown: true,
          title: "App Settings & Permissions",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="account-security"
        options={{
          headerShown: true,
          title: "Account & Security",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="help-support"
        options={{
          headerShown: true,
          title: "Help & Support",
          headerBackTitle: "Profile",
        }}
      />
    </Stack>
  );
}