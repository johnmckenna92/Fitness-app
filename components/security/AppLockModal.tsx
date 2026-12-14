import React from "react";
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../ctx/ThemeContext";

interface AppLockModalProps {
  visible: boolean;
  isAuthenticating: boolean;
  onUnlock: () => void;
  onSignOut: () => void;
}

export function AppLockModal({
  visible,
  isAuthenticating,
  onUnlock,
  onSignOut,
}: AppLockModalProps) {
  const { colors, isDark } = useTheme();

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <StatusBar style={isDark ? "light" : "dark"} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.cardBorder,
            },
          ]}
        >
          <View
            style={[
              styles.iconContainer,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.primary,
              },
            ]}
          >
            <Ionicons
              name="lock-closed-outline"
              size={48}
              color={colors.primaryText}
            />
          </View>

          <Text style={[styles.title, { color: colors.text }]}>App Locked</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            Verify your identity with biometrics or your device PIN to access
            your workouts and nutritional blueprints.
          </Text>

          <TouchableOpacity
            style={[
              styles.primaryButton,
              {
                backgroundColor: isDark ? colors.primary : colors.primaryDark,
              },
              isAuthenticating && styles.buttonDisabled,
            ]}
            onPress={onUnlock}
            disabled={isAuthenticating}
            activeOpacity={0.8}
          >
            {isAuthenticating ? (
              <ActivityIndicator
                size="small"
                color={isDark ? colors.background : colors.surface}
              />
            ) : (
              <>
                <Ionicons
                  name="scan"
                  size={20}
                  color={isDark ? colors.background : colors.surface}
                  style={{ marginRight: 8 }}
                />
                <Text
                  style={[
                    styles.primaryButtonText,
                    { color: isDark ? colors.background : colors.surface },
                  ]}
                >
                  Unlock Now
                </Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.secondaryButton,
              { borderColor: colors.borderSubtle },
            ]}
            onPress={onSignOut}
            activeOpacity={0.7}
          >
            <Text
              style={[
                styles.secondaryButtonText,
                { color: colors.destructive },
              ]}
            >
              Sign Out Instead
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: "center",
  },
  iconContainer: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 1.5,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 24,
  },
  title: {
    fontSize: 26,
    fontWeight: "800",
    marginBottom: 10,
    letterSpacing: -0.5,
    textAlign: "center",
  },
  subtitle: {
    fontSize: 15,
    textAlign: "center",
    lineHeight: 22,
    marginBottom: 32,
  },
  primaryButton: {
    flexDirection: "row",
    height: 52,
    borderRadius: 14,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: "700",
  },
  secondaryButton: {
    height: 48,
    width: "100%",
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
