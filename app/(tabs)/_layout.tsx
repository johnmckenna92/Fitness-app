import { Ionicons } from "@expo/vector-icons";
import { Tabs, router } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { AppText } from "../../components/ui/AppText";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { triggerHaptic } from "../../utils/haptics";
import { getProfileDirtyState, resetProfileDirtyState } from "../../utils/profileDirtyState";

function handleTabNavigationWithDirtyGuard(routeName: string, isFocused: boolean): boolean {
  if (getProfileDirtyState() && routeName !== "profile") {
    showAppAlert(
      "Discard unsaved changes?",
      "You have unsaved changes on your profile. Are you sure you want to discard them?",
      [
        { text: "Keep Editing", style: "cancel" },
        {
          text: "Discard & Leave",
          style: "destructive",
          onPress: () => {
            resetProfileDirtyState();
            if (routeName === "index") {
              router.push("/(tabs)");
            } else {
              router.push(`/(tabs)/${routeName}` as any);
            }
          },
        },
      ]
    );
    return false;
  }

  if (routeName === "profile") {
    if (getProfileDirtyState()) {
      showAppAlert(
        "Discard unsaved changes?",
        "You have unsaved changes on your profile. Are you sure you want to discard them?",
        [
          { text: "Keep Editing", style: "cancel" },
          {
            text: "Discard & Leave",
            style: "destructive",
            onPress: () => {
              resetProfileDirtyState();
              router.replace("/(tabs)/profile" as any);
            },
          },
        ]
      );
      return false;
    }
    if (!isFocused) {
      router.replace("/(tabs)/profile" as any);
      return false;
    }
  }

  return true;
}

type ExpoTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>
>[0];

function CustomTabBar({ state, descriptors, emitter, navigateToTab }: ExpoTabBarProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const bottomPad = Math.max(insets.bottom, 8);

  return (
    <View
      style={[
        styles.tabBar,
        {
          backgroundColor: colors.tabBar,
          borderTopColor: colors.tabBarBorder,
          paddingBottom: bottomPad,
          height: 58 + bottomPad,
        },
      ]}
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const isFocused = state.index === index;
        const isCenterAdd = route.name === "log-food";

        const onPress = () => {
          triggerHaptic(isCenterAdd ? "light" : "selection");
          if (!handleTabNavigationWithDirtyGuard(route.name, isFocused)) {
            return;
          }
          const event = emitter.emit({
            type: "tabPress",
            target: route.key,
            canPreventDefault: true,
          });
          if (!isFocused && !event.defaultPrevented) {
            navigateToTab(route.key);
          }
        };

        const onLongPress = () => {
          emitter.emit({
            type: "tabLongPress",
            target: route.key,
          });
        };

        if (isCenterAdd) {
          return (
            <View key={route.key} style={styles.tabSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={isFocused ? { selected: true } : {}}
                accessibilityLabel={options.tabBarAccessibilityLabel ?? "Add Food"}
                onPress={onPress}
                onLongPress={onLongPress}
                hitSlop={{ top: 8, bottom: 4, left: 8, right: 8 }}
                style={({ pressed }) => [
                  styles.centerCutoutRing,
                  {
                    backgroundColor: colors.surface,
                    borderColor: isFocused ? colors.primaryBorder : "transparent",
                    borderWidth: isFocused ? 1.5 : 0,
                    transform: [{ scale: pressed ? 0.93 : 1 }],
                  },
                ]}
              >
                <View
                  style={[
                    styles.centerActionCircle,
                    {
                      backgroundColor: colors.primary,
                    },
                  ]}
                >
                  <Ionicons name="add" size={28} color={colors.onPrimary} />
                </View>
              </Pressable>
            </View>
          );
        }

        const tintColor = isFocused ? colors.primary : colors.textMuted;
        const label = typeof options.title === "string" ? options.title : route.name;

        return (
          <Pressable
            key={route.key}
            accessibilityRole="button"
            accessibilityState={isFocused ? { selected: true } : {}}
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            onPress={onPress}
            onLongPress={onLongPress}
            style={({ pressed }) => [
              styles.tabSlot,
              {
                opacity: pressed ? 0.72 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <View style={styles.iconWrap}>
              {options.tabBarIcon?.({
                focused: isFocused,
                color: tintColor,
                size: 22,
              })}
            </View>
            <AppText
              allowFontScaling={false}
              numberOfLines={1}
              style={[styles.tabLabel, { color: tintColor }]}
            >
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function TabLayout() {
  const { colors } = useTheme();
  const { role, signOut } = useAuth();

  // Mobile Dashboard Access Gate: strictly client-only (trainers use the web)
  if (role === "trainer") {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.background,
          justifyContent: "center",
          alignItems: "center",
          padding: 24,
        }}
      >
        <AppText
          style={{
            fontSize: 20,
            fontFamily: FONT_FAMILY.bold,
            color: colors.text,
            textAlign: "center",
            marginBottom: 12,
          }}
        >
          Trainer Web Portal Access
        </AppText>
        <AppText
          style={{
            fontSize: 14,
            color: colors.textSecondary,
            textAlign: "center",
            lineHeight: 20,
            marginBottom: 24,
          }}
        >
          Trainers must access the MacroStack Web Admin Dashboard to manage clients and customise home layouts. The mobile dashboard is reserved for client accounts.
        </AppText>
        <TouchableOpacity
          onPress={() => signOut()}
          style={{
            backgroundColor: colors.primary,
            paddingVertical: 12,
            paddingHorizontal: 24,
            borderRadius: 12,
          }}
        >
          <AppText style={{ color: colors.onPrimary, fontFamily: FONT_FAMILY.bold }}>
            Sign Out
          </AppText>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <Tabs
      tabBar={(props) => <CustomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Dashboard",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? "home" : "home-outline"}
              size={22}
              color={color as string}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="recipes"
        options={{
          title: "Recipes",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? "restaurant" : "restaurant-outline"}
              size={22}
              color={color as string}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="log-food"
        options={{
          title: "Add Food",
        }}
      />
      <Tabs.Screen
        name="shopping-list"
        options={{
          title: "Planner",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? "calendar" : "calendar-outline"}
              size={22}
              color={color as string}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          popToTopOnBlur: true,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? "person" : "person-outline"}
              size={22}
              color={color as string}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    paddingTop: 6,
    overflow: "visible",
  },
  tabSlot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrap: {
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  tabLabel: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 10,
    letterSpacing: 0.2,
    marginTop: 2,
    textAlign: "center",
  },
  centerCutoutRing: {
    marginTop: -22,
    width: 62,
    height: 62,
    borderRadius: 31,
    padding: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  centerActionCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
  },
});
