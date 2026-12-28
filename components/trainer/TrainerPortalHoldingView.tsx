import * as WebBrowser from "expo-web-browser";
import React, { useState } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FONT_FAMILY } from "../../constants/Typography";
import { useAuth } from "../../ctx/AuthContext";
import { useTheme } from "../../ctx/ThemeContext";
import { setIsIntentionalBackground } from "../../utils/intentionalBackground";
import { AppText } from "../ui/AppText";
import { MacroStackLogo } from "../ui/MacroStackLogo";

const COACH_PORTAL_URL = "https://macrostack.co.uk/roster";

export function TrainerPortalHoldingView() {
  const { colors } = useTheme();
  const { signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const [openingPortal, setOpeningPortal] = useState(false);

  const handleOpenPortal = async () => {
    if (openingPortal) return;
    setOpeningPortal(true);
    try {
      setIsIntentionalBackground(true);
      await WebBrowser.openBrowserAsync(COACH_PORTAL_URL);
    } catch {
      // Non-fatal if browser intent cancelled
    } finally {
      setOpeningPortal(false);
    }
  };

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
        },
      ]}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.cardBorder },
        ]}
      >
        <View style={styles.logoWrap}>
          <MacroStackLogo variant="wordmark" size="md" />
        </View>

        <AppText style={[styles.title, { color: colors.text }]}>
          Use the Coach Web Portal
        </AppText>

        <AppText style={[styles.body, { color: colors.textSecondary }]}>
          Coach accounts are managed on the MacroStack Web Portal. Open your roster in your browser to manage clients, training programmes, and check-ins.
        </AppText>

        <TouchableOpacity
          activeOpacity={0.85}
          disabled={openingPortal}
          onPress={() => void handleOpenPortal()}
          style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
        >
          <AppText style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
            Open Coach Portal
          </AppText>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.78}
          onPress={() => void signOut()}
          style={[styles.secondaryBtn, { borderColor: colors.cardBorder }]}
        >
          <AppText style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>
            Sign Out
          </AppText>
        </TouchableOpacity>
      </View>
    </View>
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
    maxWidth: 400,
    borderRadius: 20,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
  },
  logoWrap: {
    marginBottom: 20,
  },
  title: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 20,
    textAlign: "center",
    marginBottom: 10,
  },
  body: {
    fontFamily: FONT_FAMILY.regular,
    fontSize: 14,
    textAlign: "center",
    lineHeight: 21,
    marginBottom: 24,
  },
  primaryBtn: {
    width: "100%",
    height: 48,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILY.bold,
    fontSize: 15,
  },
  secondaryBtn: {
    width: "100%",
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  secondaryBtnText: {
    fontFamily: FONT_FAMILY.semibold,
    fontSize: 14,
  },
});
