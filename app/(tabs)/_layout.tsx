import { Ionicons } from "@expo/vector-icons";
import { Tabs, router } from "expo-router";
import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showAppAlert } from "../../components/CustomAlert";
import { ActiveWorkoutBar } from "../../components/training/ActiveWorkoutBar";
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

  return true;
}

type ExpoTabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>
>[0];

const VISIBLE_TAB_ROUTES = new Set(["index", "recipes", "log-food", "shopping-list", "training"]);

function CustomTabBar({ state, descriptors, emitter, navigateToTab }: ExpoTabBarProps) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const bottomPad = Math.max(insets.bottom, 8);
  const visibleRoutes = state.routes.filter((route) => {
    if (!VISIBLE_TAB_ROUTES.has(route.name)) return false;
    const opts = descriptors[route.key]?.options as { hidden?: boolean; href?: unknown } | undefined;
    if (opts?.hidden || opts?.href === null) return false;
    return true;
  });
  const focusedRouteKey = state.routes[state.index]?.key;

  const createPressHandlers = (
    routeKey: string,
    routeName: string,
    isFocused: boolean,
    isCenterAdd: boolean
  ) => ({
    onPress: () => {
      triggerHaptic(isCenterAdd ? "light" : "selection");
      if (!handleTabNavigationWithDirtyGuard(routeName, isFocused)) {
        return;
      }
      const event = emitter.emit({
        type: "tabPress",
        target: routeKey,
        canPreventDefault: true,
      });
      if (!isFocused && !event.defaultPrevented) {
        navigateToTab(routeKey);
      }
    },
    onLongPress: () => {
      emitter.emit({
        type: "tabLongPress",
        target: routeKey,
      });
    },
  });

  const centerRoute = visibleRoutes.find((route) => route.name === "log-food");
  const isCenterFocused = centerRoute ? focusedRouteKey === centerRoute.key : false;
  const centerOptions = centerRoute ? descriptors[centerRoute.key]?.options : undefined;
  const centerHandlers = centerRoute
    ? createPressHandlers(centerRoute.key, centerRoute.name, isCenterFocused, true)
    : undefined;

  return (
    <View style={{ backgroundColor: "transparent" }} pointerEvents="box-none">
      <ActiveWorkoutBar />
      <View style={styles.tabBarOuter} pointerEvents="box-none">
      <View
        style={[
          styles.tabBar,
          {
            backgroundColor: colors.tabBar,
            borderTopColor: colors.tabBarBorder,
            paddingBottom: bottomPad,
            height: 60 + bottomPad,
          },
        ]}
      >
        {visibleRoutes.map((route) => {
          if (route.name === "log-food") {
            return <View key={route.key} style={styles.tabSlot} pointerEvents="none" />;
          }

          const { options } = descriptors[route.key];
          const isFocused = focusedRouteKey === route.key;
          const { onPress, onLongPress } = createPressHandlers(
            route.key,
            route.name,
            isFocused,
            false
          );
          const tintColor = isFocused ? colors.primary : colors.textMuted;
          const label = typeof options.title === "string" ? options.title : route.name;

          return (
            <TouchableOpacity
              key={route.key}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
              onPress={onPress}
              onLongPress={onLongPress}
              style={styles.tabSlot}
            >
              <View style={styles.iconWrap}>
                {options.tabBarIcon?.({
                  focused: isFocused,
                  color: tintColor,
                  size: 22,
                })}
              </View>
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[styles.tabLabel, { color: tintColor }]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {centerRoute && centerHandlers ? (
        <TouchableOpacity
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityState={isCenterFocused ? { selected: true } : {}}
          accessibilityLabel={centerOptions?.tabBarAccessibilityLabel ?? "Add Food"}
          onPress={centerHandlers.onPress}
          onLongPress={centerHandlers.onLongPress}
          hitSlop={{ top: 8, bottom: 6, left: 8, right: 8 }}
          style={[
            styles.centerCutoutRing,
            {
              backgroundColor: colors.tabBar,
              borderColor: isCenterFocused ? colors.primary : colors.tabBarBorder,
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
        </TouchableOpacity>
      ) : null}
      </View>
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
          Trainers must access the MacroStack Web Admin Dashboard to manage clients and programmes. The mobile dashboard is reserved for client accounts.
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
      backBehavior="history"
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
        name="training"
        options={{
          title: "Training",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? "barbell" : "barbell-outline"}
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
  tabBarOuter: {
    width: "100%",
    paddingTop: 22,
    marginTop: -22,
    backgroundColor: "transparent",
  },
  tabBar: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    paddingTop: 6,
  },
  tabSlot: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
    paddingHorizontal: 4,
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
    position: "absolute",
    top: 0,
    alignSelf: "center",
    zIndex: 10,
    width: 66,
    height: 66,
    borderRadius: 33,
    padding: 5,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  centerActionCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
});
