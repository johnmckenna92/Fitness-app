import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "../../ctx/ThemeContext";

export const unstable_settings = {
  initialRouteName: "index",
};

export default function ProfileLayout() {
  const { colors } = useTheme();

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        presentation: "card",
        animation: "slide_from_right",
        freezeOnBlur: true,
        contentStyle: {
          backgroundColor: colors.background,
        },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false, title: "Profile" }} />
      <Stack.Screen name="personal-details" options={{ headerShown: false }} />
      <Stack.Screen name="macros-targets" options={{ headerShown: false }} />
      <Stack.Screen name="meal-slots" options={{ headerShown: false }} />
      <Stack.Screen name="my-coach" options={{ headerShown: false }} />
      <Stack.Screen name="link-coach" options={{ headerShown: false }} />
      <Stack.Screen name="display-accessibility" options={{ headerShown: false }} />
      <Stack.Screen name="notifications-reminders" options={{ headerShown: false }} />
      <Stack.Screen name="account-security" options={{ headerShown: false }} />
      <Stack.Screen name="help-support" options={{ headerShown: false }} />
      <Stack.Screen name="features-guide" options={{ headerShown: false }} />
      <Stack.Screen name="credits" options={{ headerShown: false }} />
    </Stack>
  );
}