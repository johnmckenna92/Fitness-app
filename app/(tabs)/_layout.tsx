import { Ionicons } from "@expo/vector-icons";
import type { BottomTabBarButtonProps } from "@react-navigation/bottom-tabs";
import * as Haptics from "expo-haptics";
import { Tabs, router } from "expo-router";
import { Pressable, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { getProfileDirtyState, resetProfileDirtyState } from "../../utils/profileDirtyState";

type CustomTabBarButtonProps = Omit<
  BottomTabBarButtonProps,
  "pressColor" | "pressOpacity" | "hoverEffect" | "href"
> & {
  pressColor?: unknown;
  pressOpacity?: unknown;
  hoverEffect?: unknown;
  href?: string;
};

function TabBarButton({
  ref: _ref,
  delayLongPress,
  href: _href,
  pressColor: _pressColor,
  pressOpacity: _pressOpacity,
  hoverEffect: _hoverEffect,
  style,
  onPress,
  children,
  ...rest
}: CustomTabBarButtonProps) {
  return (
    <Pressable
      {...rest}
      delayLongPress={delayLongPress ?? undefined}
      android_ripple={undefined}
      onPress={(e) => {
        void Haptics.selectionAsync().catch(() => {});
        onPress?.(e);
      }}
      style={({ pressed }) => [
        style,
        {
          flex: 1,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.72 : 1,
          transform: [{ scale: pressed ? 0.96 : 1 }],
        },
      ]}
    >
      {children}
    </Pressable>
  );
}

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const { role, signOut } = useAuth();

  // Mobile Dashboard Access Gate: strictly client-only (trainers use the web)
  if (role === "trainer") {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, justifyContent: "center", alignItems: "center", padding: 24 }}>
        <Text style={{ fontSize: 20, fontWeight: "bold", color: colors.text, textAlign: "center", marginBottom: 12 }}>
          Trainer Web Portal Access
        </Text>
        <Text style={{ fontSize: 14, color: colors.textSecondary, textAlign: "center", lineHeight: 20, marginBottom: 24 }}>
          Trainers must access the MacroStack Web Admin Dashboard to manage clients and configure home layouts. The mobile dashboard is reserved for client accounts.
        </Text>
        <TouchableOpacity
          onPress={() => signOut()}
          style={{ backgroundColor: colors.primary, paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 }}
        >
          <Text style={{ color: colors.onPrimary, fontWeight: "bold" }}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    );
  }


  return (
    <Tabs
      screenListeners={{
        tabPress: (e) => {
          const targetKey = e.target ?? "";
          if (getProfileDirtyState() && !targetKey.startsWith("profile")) {
            e.preventDefault();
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
                    const routeName = targetKey.split("-")[0];
                    if (routeName === "index") {
                      router.push("/(tabs)");
                    } else if (routeName) {
                      router.push(`/(tabs)/${routeName}` as any);
                    }
                  },
                },
              ]
            );
            return;
          }

          if (targetKey.startsWith("profile")) {
            if (getProfileDirtyState()) {
              e.preventDefault();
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
            } else {
              e.preventDefault();
              router.replace("/(tabs)/profile" as any);
            }
          }
        },
      }}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        tabBarButton: (props) => <TabBarButton {...props} />,
        tabBarStyle: {
          backgroundColor: colors.tabBar,
          borderTopColor: colors.tabBarBorder,
          borderTopWidth: 1,
          height: 64 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 8),
          paddingTop: 6,
        },
        tabBarItemStyle: {
          flex: 1,
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          paddingVertical: 2,
        },
        tabBarIconStyle: {
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 0,
        },
        tabBarLabelPosition: "below-icon",
        tabBarAllowFontScaling: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: "700",
          letterSpacing: 0.2,
          marginTop: 2,
          marginLeft: 0,
          textAlign: "center",
          alignSelf: "center",
        },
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
          title: "Log Food",
          tabBarStyle: { display: "none" },
          tabBarLabel: () => null,
          tabBarIcon: () => (
            <View
              style={{
                backgroundColor: colors.primary,
                width: 44,
                height: 44,
                borderRadius: 22,
                justifyContent: "center",
                alignItems: "center",
                borderWidth: 1,
                borderColor: colors.primaryBorder,
              }}
            >
              <Ionicons name="add" size={26} color={colors.onPrimary} />
            </View>
          ),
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
