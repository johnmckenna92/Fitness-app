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
        presentation: "card",
        animation: "slide_from_right",
        freezeOnBlur: true,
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
        name="macros-targets"
        options={{
          headerShown: true,
          title: "Macros & Goals",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="meal-slots"
        options={{
          headerShown: true,
          title: "Meal Slots & Training Schedule",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="dietary-allergens"
        options={{
          headerShown: true,
          title: "Dietary & Allergens",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="my-coach"
        options={{
          headerShown: true,
          title: "My Coach",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="link-coach"
        options={{
          headerShown: true,
          title: "Link a Coach",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="display-accessibility"
        options={{
          headerShown: true,
          title: "Display & Accessibility",
          headerBackTitle: "Profile",
        }}
      />
      <Stack.Screen
        name="notifications-reminders"
        options={{
          headerShown: true,
          title: "Notifications & Reminders",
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